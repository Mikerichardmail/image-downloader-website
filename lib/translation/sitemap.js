import fs from 'fs';
import path from 'path';
import { sha256 } from './cache.js';
import { LanguageRegistry } from './language-registry.js';
import {
  discoverSourceRoutes,
  extractCanonicalUrl,
  getPublishedRoutesInventory,
  PRODUCTION_DOMAIN,
  toAbsoluteUrl
} from './route-inventory.js';

export const DEFAULT_MAX_URLS_PER_SITEMAP = 50000;

export function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getFileHashAndMtimeDate(absPath) {
  const content = fs.readFileSync(absPath, 'utf8');
  const stat = fs.statSync(absPath);
  return {
    hash: sha256(content),
    mtimeDate: stat.mtime.toISOString().split('T')[0]
  };
}

function loadSitemapState(statePath) {
  if (!fs.existsSync(statePath)) return { urls: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return parsed && parsed.urls ? parsed : { urls: {} };
  } catch {
    return { urls: {} };
  }
}

function buildUrlSetXml(entries) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
  ];

  for (const entry of entries) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    if (entry.lastmod) {
      lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    }
    for (const alt of entry.alternates) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" />`
      );
    }
    lines.push('  </url>');
  }

  lines.push('</urlset>');
  return lines.join('\n') + '\n';
}

function buildSitemapIndexXml(childFilenames, domain, lastmod) {
  const base = domain.replace(/\/+$/, '');
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
  ];
  for (const file of childFilenames) {
    lines.push('  <sitemap>');
    lines.push(`    <loc>${escapeXml(`${base}/${file}`)}</loc>`);
    if (lastmod) {
      lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    }
    lines.push('  </sitemap>');
  }
  lines.push('</sitemapindex>');
  return lines.join('\n') + '\n';
}

/**
 * Generate multilingual XML sitemap(s) from canonical route inventory + published translations.
 * Preserves accurate `lastmod` per URL hash across builds.
 */
export function generateMultilingualSitemap({
  rootDir = process.cwd(),
  outputDir = path.join(rootDir, 'dist'),
  domain = PRODUCTION_DOMAIN,
  maxUrlsPerSitemap = DEFAULT_MAX_URLS_PER_SITEMAP,
  persistState = true
} = {}) {
  const registry = LanguageRegistry.load(rootDir);
  const { sourceRoutes, routeMap } = getPublishedRoutesInventory(rootDir, registry);
  const statePath = path.join(rootDir, 'translations', 'sitemap-state.json');
  const state = loadSitemapState(statePath);
  const today = new Date().toISOString().split('T')[0];

  const entries = [];
  const nextUrlsState = { ...state.urls };

  for (const src of sourceRoutes) {
    if (!src.indexable) continue;
    const item = routeMap.get(src.routePath);
    if (!item || item.alternates.length === 0) continue;

    // Emit reciprocal hreflang + x-default only when multiple languages are published
    const reciprocalAlternates =
      item.alternates.length > 1
        ? [
            ...item.alternates.map((a) => ({
              hreflang: a.lang,
              href: a.url
            })),
            {
              hreflang: 'x-default',
              href: src.absoluteUrl
            }
          ]
        : [];

    for (const alt of item.alternates) {
      const absFile = path.join(rootDir, alt.sourceFile);
      if (!fs.existsSync(absFile)) continue;

      const { hash, mtimeDate } = getFileHashAndMtimeDate(absFile);
      const prev = state.urls[alt.url];
      let lastmod;
      if (prev && prev.hash === hash && prev.lastmod) {
        lastmod = prev.lastmod;
      } else if (prev && prev.hash !== hash) {
        lastmod = today;
      } else {
        lastmod = alt.record?.lastmod || mtimeDate || today;
      }

      nextUrlsState[alt.url] = { hash, lastmod };

      entries.push({
        loc: alt.url,
        lastmod,
        alternates: reciprocalAlternates
      });
    }
  }

  if (persistState) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify({ urls: nextUrlsState }, null, 2) + '\n', 'utf8');
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const writtenFiles = [];

  if (entries.length <= maxUrlsPerSitemap) {
    const xml = buildUrlSetXml(entries);
    const dest = path.join(outputDir, 'sitemap.xml');
    fs.writeFileSync(dest, xml, 'utf8');
    writtenFiles.push(dest);
    return { xml, entries, indexXml: null, writtenFiles };
  }

  // Split into multiple sitemaps + sitemap index
  const childNames = [];
  for (let i = 0; i < entries.length; i += maxUrlsPerSitemap) {
    const chunk = entries.slice(i, i + maxUrlsPerSitemap);
    const idx = childNames.length + 1;
    const filename = `sitemap-${idx}.xml`;
    childNames.push(filename);
    const childPath = path.join(outputDir, filename);
    fs.writeFileSync(childPath, buildUrlSetXml(chunk), 'utf8');
    writtenFiles.push(childPath);
  }

  const indexXml = buildSitemapIndexXml(childNames, domain, today);
  const indexPath = path.join(outputDir, 'sitemap.xml');
  fs.writeFileSync(indexPath, indexXml, 'utf8');
  writtenFiles.push(indexPath);

  return { xml: indexXml, entries, indexXml, writtenFiles };
}

/**
 * Validate sitemap XML structure, namespaces, HTTPS URLs, exclusions, and reciprocal hreflang symmetry.
 */
export function validateSitemapXml(xml, { expectedDomain = PRODUCTION_DOMAIN, forbiddenSubstrings = ['/404', '/install', '/uninstall'] } = {}) {
  const errors = [];

  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')) {
    errors.push('Missing XML declaration');
  }

  const isIndex = xml.includes('<sitemapindex');
  if (!isIndex) {
    if (!xml.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')) {
      errors.push('Missing sitemap 0.9 XML namespace');
    }
    if (!xml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"')) {
      errors.push('Missing xhtml namespace for hreflang alternates');
    }
  }

  const urlBlocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const locs = new Set();
  const alternatesByLoc = new Map();

  for (const block of urlBlocks) {
    const locMatch = block.match(/<loc>(.*?)<\/loc>/);
    if (!locMatch) {
      errors.push('Found <url> block without <loc>');
      continue;
    }
    const loc = locMatch[1];
    if (!loc.startsWith(expectedDomain)) {
      errors.push(`URL does not match production domain (${expectedDomain}): ${loc}`);
    }
    if (!loc.startsWith('https://')) {
      errors.push(`Non-HTTPS URL in sitemap: ${loc}`);
    }
    for (const forbidden of forbiddenSubstrings) {
      if (loc.endsWith(forbidden)) {
        errors.push(`Forbidden non-indexable URL in sitemap: ${loc}`);
      }
    }
    if (locs.has(loc)) {
      errors.push(`Duplicate <loc> entry in sitemap: ${loc}`);
    }
    locs.add(loc);

    const links = [...block.matchAll(/<xhtml:link\s+rel="alternate"\s+hreflang="([^"]+)"\s+href="([^"]+)"\s*\/>/g)].map(
      (m) => ({ hreflang: m[1], href: m[2] })
    );
    alternatesByLoc.set(loc, links);
  }

  // Verify reciprocal hreflang links across all entries
  for (const [loc, links] of alternatesByLoc.entries()) {
    for (const link of links) {
      if (link.hreflang === 'x-default') continue;
      if (!locs.has(link.href)) {
        errors.push(`Alternate href "${link.href}" referenced by "${loc}" is missing its own <url> entry`);
        continue;
      }
      const targetLinks = alternatesByLoc.get(link.href) || [];
      const pointsBack = targetLinks.some((tl) => tl.href === loc);
      if (!pointsBack) {
        errors.push(`Hreflang not reciprocal: "${loc}" links to "${link.href}", but "${link.href}" does not link back`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    urlCount: locs.size,
    errors
  };
}

/**
 * Verify every indexable source HTML page declares a <link rel="canonical">
 * matching the URL emitted in the sitemap.
 */
export function validateSourceCanonicals(rootDir = process.cwd(), domain = PRODUCTION_DOMAIN) {
  const sourceRoutes = discoverSourceRoutes(rootDir);
  const errors = [];
  let checkedCount = 0;

  for (const src of sourceRoutes) {
    if (!src.indexable) continue;
    checkedCount++;
    const html = fs.readFileSync(src.absPath, 'utf8');
    const canonical = extractCanonicalUrl(html);
    const expected = toAbsoluteUrl(src.routePath, domain);
    if (!canonical) {
      errors.push(`${src.sourceFile}: missing <link rel="canonical"> (expected "${expected}")`);
    } else if (canonical !== expected) {
      errors.push(`${src.sourceFile}: canonical "${canonical}" does not match sitemap URL "${expected}"`);
    }
  }

  return {
    valid: errors.length === 0,
    checkedCount,
    errors
  };
}
