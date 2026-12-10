import fs from 'fs';
import path from 'path';

export const PRODUCTION_DOMAIN = 'https://imagedownloader.org';

const ROOT_ROUTE_FILES = [
  'index.html',
  'chrome-extension.html',
  'firefox-extension.html',
  'edge-extension.html',
  'brave-extension.html',
  'opera-extension.html',
  'pricing.html',
  'about.html',
  'contact.html',
  'privacy-policy.html',
  'terms-of-service.html',
  'bulk-image-downloader.html',
  '404.html',
  'install.html',
  'uninstall.html',
  'image-downloader.html',
  'image-downloader-online.html',
  'mobile-app.html'
];

export function hasNoindexMeta(html) {
  const robotsMatches = html.match(/<meta\s+[^>]*name=["']robots["'][^>]*>/gi) || [];
  return robotsMatches.some((tag) => /noindex/i.test(tag));
}

export function extractCanonicalUrl(html) {
  const match = html.match(/<link\s+[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i)
    || html.match(/<link\s+[^>]*href=["']([^"']+)["'][^>]*rel=["']canonical["'][^>]*>/i);
  return match ? match[1].trim() : null;
}

/**
 * Convert a source HTML relative file path to its canonical URL path.
 */
export function sourceFileToRoutePath(relFile) {
  const normalized = relFile.replace(/\\/g, '/');
  if (normalized === 'index.html') return '/';
  if (normalized === 'blog/index.html') return '/blog';
  return '/' + normalized.replace(/\.html$/, '');
}

/**
 * Convert a canonical English route path to a unique filesystem key for records.
 * e.g. "/" -> "index", "/contact" -> "contact", "/blog/foo" -> "blog/foo"
 */
export function routePathToKey(routePath) {
  if (routePath === '/' || routePath === '') return 'index';
  return routePath.replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Compute localized URL path given English routePath and target language code.
 */
export function getLocalizedRoutePath(routePath, langCode, isSource = false) {
  if (isSource || langCode === 'en') {
    return routePath;
  }
  if (routePath === '/') {
    return `/${langCode}/`;
  }
  return `/${langCode}${routePath}`;
}

/**
 * Compute localized output HTML file relative to project root.
 */
export function getLocalizedFilePath(sourceRelFile, langCode) {
  const normalized = sourceRelFile.replace(/\\/g, '/');
  return `${langCode}/${normalized}`;
}

/**
 * Compute absolute HTTPS canonical URL for a routePath.
 */
export function toAbsoluteUrl(routePath, domain = PRODUCTION_DOMAIN) {
  const base = domain.replace(/\/+$/, '');
  if (!routePath || routePath === '/') return `${base}/`;
  return `${base}${routePath.startsWith('/') ? routePath : '/' + routePath}`;
}

/**
 * Discover all canonical source English routes directly from the project files.
 */
export function discoverSourceRoutes(rootDir = process.cwd()) {
  const routes = [];

  for (const file of ROOT_ROUTE_FILES) {
    const absPath = path.join(rootDir, file);
    if (!fs.existsSync(absPath)) continue;
    const html = fs.readFileSync(absPath, 'utf8');
    const routePath = sourceFileToRoutePath(file);
    const noindex = hasNoindexMeta(html) || file === '404.html';
    routes.push({
      key: routePathToKey(routePath),
      sourceFile: file,
      absPath,
      routePath,
      absoluteUrl: toAbsoluteUrl(routePath),
      indexable: !noindex,
      isBlog: false,
      priority: routePath === '/' ? '1.0' : ['/image-downloader', '/chrome-extension', '/firefox-extension', '/bulk-image-downloader'].includes(routePath) ? '0.9' : '0.7',
      changefreq: routePath === '/' ? 'daily' : ['/image-downloader', '/chrome-extension', '/firefox-extension', '/bulk-image-downloader'].includes(routePath) ? 'weekly' : 'monthly'
    });
  }

  const blogDir = path.join(rootDir, 'blog');
  if (fs.existsSync(blogDir)) {
    const blogFiles = fs.readdirSync(blogDir).filter((f) => f.endsWith('.html')).sort();
    for (const file of blogFiles) {
      const relFile = `blog/${file}`;
      const absPath = path.join(blogDir, file);
      const html = fs.readFileSync(absPath, 'utf8');
      const routePath = sourceFileToRoutePath(relFile);
      const noindex = hasNoindexMeta(html);
      routes.push({
        key: routePathToKey(routePath),
        sourceFile: relFile,
        absPath,
        routePath,
        absoluteUrl: toAbsoluteUrl(routePath),
        indexable: !noindex,
        isBlog: true,
        priority: routePath === '/blog' ? '0.7' : '0.8',
        changefreq: 'monthly'
      });
    }
  }

  return routes;
}

/**
 * Load all translation page records for a given language.
 */
export function loadLanguagePageRecords(rootDir, langCode) {
  const dir = path.join(rootDir, 'translations', 'pages', langCode);
  const records = new Map();
  if (!fs.existsSync(dir)) return records;

  function walk(currentDir) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        const record = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (record.routePath) {
          records.set(record.routePath, record);
        }
      }
    }
  }

  walk(dir);
  return records;
}

/**
 * Return published, indexable, existing localized records across all enabled languages.
 */
export function getPublishedRoutesInventory(rootDir = process.cwd(), registry) {
  const sourceRoutes = discoverSourceRoutes(rootDir);
  const enabledTargets = registry.getEnabledTargets();
  const recordsByLang = new Map();

  for (const lang of enabledTargets) {
    recordsByLang.set(lang.code, loadLanguagePageRecords(rootDir, lang.code));
  }

  const routeMap = new Map();

  for (const src of sourceRoutes) {
    const alternates = [];
    if (src.indexable) {
      alternates.push({
        lang: registry.getSource().hreflang,
        code: registry.getSource().code,
        routePath: src.routePath,
        url: src.absoluteUrl,
        sourceFile: src.sourceFile
      });

      for (const lang of enabledTargets) {
        const rec = recordsByLang.get(lang.code)?.get(src.routePath);
        const outFile = path.join(rootDir, getLocalizedFilePath(src.sourceFile, lang.code));
        if (
          rec &&
          rec.published === true &&
          rec.status !== 'failed' &&
          rec.status !== 'draft' &&
          fs.existsSync(outFile)
        ) {
          const locPath = getLocalizedRoutePath(src.routePath, lang.code);
          alternates.push({
            lang: lang.hreflang,
            code: lang.code,
            routePath: locPath,
            url: toAbsoluteUrl(locPath),
            sourceFile: getLocalizedFilePath(src.sourceFile, lang.code),
            record: rec
          });
        }
      }
    }

    routeMap.set(src.routePath, {
      source: src,
      alternates
    });
  }

  return {
    sourceRoutes,
    recordsByLang,
    routeMap
  };
}
