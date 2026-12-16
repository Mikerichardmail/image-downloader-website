import { sha256 } from './cache.js';
import {
  getLocalizedRoutePath,
  PRODUCTION_DOMAIN,
  toAbsoluteUrl
} from './route-inventory.js';

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea']);
const SKIP_TEXT_PARENTS = new Set(['script', 'style', 'code', 'pre', 'kbd', 'samp', 'svg', 'noscript', 'textarea']);

function escapeAttr(val) {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(val) {
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Escape raw <, >, and malformed/unterminated & in translated text nodes while preserving
 * valid complete HTML character references (e.g. &amp;, &times;, &#39;).
 * Prevents Vite/parse5 build crashes if MT outputs stray angle brackets or broken entities.
 */
export function sanitizeTranslatedTextNode(val) {
  return String(val)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#x[0-9a-fA-F]{1,6});)/g, '&amp;');
}

function decodeBasicEntities(val) {
  return String(val)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Parse HTML tag attributes preserving order and values.
 */
function parseAttributes(attrString) {
  const attrs = [];
  const regex = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = regex.exec(attrString)) !== null) {
    const name = match[1];
    const hasValue = match[2] !== undefined || match[3] !== undefined || match[4] !== undefined;
    const value = match[2] ?? match[3] ?? match[4] ?? null;
    attrs.push({ name, value, hasValue });
  }
  return attrs;
}

function getAttr(attrs, name) {
  const found = attrs.find((a) => a.name.toLowerCase() === name.toLowerCase());
  return found ? found.value : null;
}

function setAttr(attrs, name, value) {
  const idx = attrs.findIndex((a) => a.name.toLowerCase() === name.toLowerCase());
  if (idx >= 0) {
    attrs[idx].value = value;
    attrs[idx].hasValue = true;
  } else {
    attrs.push({ name, value, hasValue: true });
  }
}

function serializeTag(tagName, attrs, selfClosing = false) {
  if (attrs.length === 0) {
    return selfClosing ? `<${tagName} />` : `<${tagName}>`;
  }
  const attrStr = attrs
    .map((a) => (a.hasValue ? `${a.name}="${escapeAttr(a.value ?? '')}"` : a.name))
    .join(' ');
  return selfClosing ? `<${tagName} ${attrStr} />` : `<${tagName} ${attrStr}>`;
}

/**
 * Lightweight deterministic HTML tokenizer supporting doctype, comments,
 * open/close tags, raw-text tags (script/style/textarea), and text nodes.
 */
export function tokenizeHtml(html) {
  const tokens = [];
  let pos = 0;
  const len = html.length;

  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      tokens.push({ type: 'text', raw: html.slice(pos) });
      break;
    }
    if (lt > pos) {
      tokens.push({ type: 'text', raw: html.slice(pos, lt) });
      pos = lt;
    }

    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4);
      const endPos = end === -1 ? len : end + 3;
      tokens.push({ type: 'comment', raw: html.slice(pos, endPos) });
      pos = endPos;
      continue;
    }

    if (/^<!doctype/i.test(html.slice(pos, pos + 10))) {
      const end = html.indexOf('>', pos);
      const endPos = end === -1 ? len : end + 1;
      tokens.push({ type: 'doctype', raw: html.slice(pos, endPos) });
      pos = endPos;
      continue;
    }

    if (html.startsWith('</', pos)) {
      const end = html.indexOf('>', pos);
      const endPos = end === -1 ? len : end + 1;
      const tagName = html.slice(pos + 2, end === -1 ? len : end).trim().toLowerCase();
      tokens.push({ type: 'closeTag', tagName, raw: html.slice(pos, endPos) });
      pos = endPos;
      continue;
    }

    // Opening tag (handle quotes inside attributes safely)
    let i = pos + 1;
    let quote = null;
    while (i < len) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      i++;
    }

    const endPos = i < len ? i + 1 : len;
    const rawTag = html.slice(pos, endPos);
    const inner = rawTag.slice(1, rawTag.endsWith('/>') ? -2 : -1).trim();
    const spaceIdx = inner.search(/\s/);
    const tagName = (spaceIdx === -1 ? inner : inner.slice(0, spaceIdx)).toLowerCase();
    const attrStr = spaceIdx === -1 ? '' : inner.slice(spaceIdx + 1);
    const selfClosing = rawTag.endsWith('/>') || VOID_TAGS.has(tagName);
    const attrs = parseAttributes(attrStr);

    tokens.push({ type: 'openTag', tagName, attrs, selfClosing, raw: rawTag });
    pos = endPos;

    if (!selfClosing && RAW_TEXT_TAGS.has(tagName)) {
      const closeRegex = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = html.slice(pos);
      const closeMatch = closeRegex.exec(rest);
      if (closeMatch) {
        const rawText = rest.slice(0, closeMatch.index);
        if (rawText.length > 0) {
          tokens.push({ type: 'rawText', parentTag: tagName, raw: rawText });
        }
        tokens.push({
          type: 'closeTag',
          tagName,
          raw: closeMatch[0]
        });
        pos += closeMatch.index + closeMatch[0].length;
      }
    }
  }

  return tokens;
}

function isProtectedClassOrAncestor(stack) {
  return stack.some((item) => {
    if (SKIP_TEXT_PARENTS.has(item.tagName)) return true;
    const cls = getAttr(item.attrs, 'class') || '';
    if (/\b(email-obfuscated|notranslate)\b/i.test(cls)) return true;
    if (item.tagName === 'a' && /\blogo\b/i.test(cls)) return true;
    return false;
  });
}

function extractJsonLdStrings(jsonObj, prefix, out) {
  if (!jsonObj || typeof jsonObj !== 'object') return;
  if (Array.isArray(jsonObj)) {
    jsonObj.forEach((item, idx) => extractJsonLdStrings(item, `${prefix}[${idx}]`, out));
    return;
  }
  const translatableKeys = new Set(['name', 'headline', 'description', 'text']);
  for (const [k, v] of Object.entries(jsonObj)) {
    const keyPath = `${prefix}.${k}`;
    if (typeof v === 'string' && translatableKeys.has(k)) {
      // Skip pure brand domain names
      if (v.trim() !== 'imagedownloader.org' && v.trim() !== 'ImageDownloader' && v.trim() !== 'ImageDownloader.org') {
        out.push({ id: keyPath, text: v, kind: 'jsonld' });
      }
    } else if (typeof v === 'object' && v !== null) {
      extractJsonLdStrings(v, keyPath, out);
    }
  }
}

function applyJsonLdTranslations(jsonObj, prefix, translationsMap, { routePath, lang }) {
  if (!jsonObj || typeof jsonObj !== 'object') return jsonObj;
  if (Array.isArray(jsonObj)) {
    return jsonObj.map((item, idx) => applyJsonLdTranslations(item, `${prefix}[${idx}]`, translationsMap, { routePath, lang }));
  }
  const out = {};
  const translatableKeys = new Set(['name', 'headline', 'description', 'text']);
  for (const [k, v] of Object.entries(jsonObj)) {
    const keyPath = `${prefix}.${k}`;
    if (typeof v === 'string' && translatableKeys.has(k) && translationsMap.has(keyPath)) {
      out[k] = translationsMap.get(keyPath);
    } else if (k === 'url' && typeof v === 'string' && v.startsWith(PRODUCTION_DOMAIN) && jsonObj['@type'] !== 'Organization') {
      const pathPart = v.slice(PRODUCTION_DOMAIN.length) || '/';
      out[k] = toAbsoluteUrl(getLocalizedRoutePath(pathPart, lang.code));
    } else if (typeof v === 'object' && v !== null) {
      out[k] = applyJsonLdTranslations(v, keyPath, translationsMap, { routePath, lang });
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Extract all translatable segments from an English source HTML document.
 * Returns deterministic segment IDs and a source content hash.
 */
export function extractTranslatableSegments(html) {
  const cleanHtml = html
    .replace(/\s*<!-- I18N_SEO_START -->[\s\S]*?<!-- I18N_SEO_END -->/g, '')
    .replace(/\s*<!-- I18N_SWITCHER_START -->[\s\S]*?<!-- I18N_SWITCHER_END -->/g, '');
  const tokens = tokenizeHtml(cleanHtml);
  const stack = [];
  const segments = [];
  let inHead = false;
  let inBody = false;
  let textCounter = 0;
  let attrCounter = 0;
  let jsonLdCounter = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.type === 'openTag') {
      if (tok.tagName === 'head') inHead = true;
      if (tok.tagName === 'body') inBody = true;

      if (inHead && tok.tagName === 'meta') {
        const name = (getAttr(tok.attrs, 'name') || '').toLowerCase();
        const prop = (getAttr(tok.attrs, 'property') || '').toLowerCase();
        const content = getAttr(tok.attrs, 'content');

        if (content && content.trim()) {
          if (name === 'description' || name === 'twitter:title' || name === 'twitter:description' || name === 'keywords') {
            segments.push({ id: `meta:${name}`, text: decodeBasicEntities(content), kind: 'meta' });
          } else if (prop === 'og:title' || prop === 'og:description') {
            segments.push({ id: `meta:${prop}`, text: decodeBasicEntities(content), kind: 'meta' });
          }
        }
      }

      if (inBody) {
        const placeholder = getAttr(tok.attrs, 'placeholder');
        if (placeholder && placeholder.trim()) {
          segments.push({ id: `attr:placeholder:${attrCounter++}`, text: decodeBasicEntities(placeholder), kind: 'attr' });
        }
        const ariaLabel = getAttr(tok.attrs, 'aria-label');
        if (ariaLabel && ariaLabel.trim()) {
          segments.push({ id: `attr:aria-label:${attrCounter++}`, text: decodeBasicEntities(ariaLabel), kind: 'attr' });
        }
        if (tok.tagName === 'img') {
          const alt = getAttr(tok.attrs, 'alt');
          if (alt && alt.trim()) {
            segments.push({ id: `attr:alt:${attrCounter++}`, text: decodeBasicEntities(alt), kind: 'attr' });
          }
        }
      }

      if (!tok.selfClosing) {
        stack.push({ tagName: tok.tagName, attrs: tok.attrs });
      }
      continue;
    }

    if (tok.type === 'closeTag') {
      if (tok.tagName === 'head') inHead = false;
      if (tok.tagName === 'body') inBody = false;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tagName === tok.tagName) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    if (tok.type === 'rawText') {
      const parent = stack[stack.length - 1];
      if (
        tok.parentTag === 'script' &&
        parent &&
        (getAttr(parent.attrs, 'type') || '').toLowerCase() === 'application/ld+json'
      ) {
        try {
          const parsed = JSON.parse(tok.raw);
          extractJsonLdStrings(parsed, `jsonld:${jsonLdCounter++}`, segments);
        } catch {
          // Ignore malformed JSON-LD
        }
      }
      continue;
    }

    if (tok.type === 'text') {
      const parent = stack[stack.length - 1];
      if (inHead && parent?.tagName === 'title') {
        const rawTitle = decodeBasicEntities(tok.raw).trim();
        if (rawTitle) {
          segments.push({ id: 'head:title', text: rawTitle, kind: 'title' });
        }
        continue;
      }

      if (inBody && !isProtectedClassOrAncestor(stack)) {
        // Ignore pure HTML entities like &copy; alone or pure whitespace/punctuation
        const decoded = decodeBasicEntities(tok.raw.replace(/&copy;/g, '©').replace(/&rarr;/g, '→').replace(/&mdash;/g, '—'));
        if (/\p{L}/u.test(decoded)) {
          segments.push({ id: `text:${textCounter++}`, text: tok.raw, kind: 'text' });
        }
      }
    }
  }

  return {
    segments,
    sourceHash: sha256(segments.map((s) => `${s.id}=${s.text}`).join('\n'))
  };
}

/**
 * Build compact language switcher HTML matching the existing header dropdown design.
 * Only lists languages whose alternate URL actually exists and is published.
 */
export function buildLanguageSwitcherHtml(currentCode, alternates, registry) {
  if (!alternates || alternates.length <= 1) {
    return '';
  }

  const currentLang = registry.get(currentCode) || { code: currentCode, nativeName: currentCode.toUpperCase() };
  const items = alternates
    .map((alt) => {
      const langObj = registry.get(alt.code);
      const label = langObj ? `${langObj.nativeName} (${langObj.code.toUpperCase()})` : alt.code.toUpperCase();
      const activeCls = alt.code === currentCode ? ' class="active"' : '';
      return `            <li><a href="${escapeAttr(alt.routePath)}" hreflang="${escapeAttr(alt.lang)}"${activeCls}>${escapeHtmlText(label)}</a></li>`;
    })
    .join('\n');

  return `<!-- I18N_SWITCHER_START -->
        <div class="dropdown lang-switcher">
          <button type="button" class="btn btn-secondary dropdown-trigger lang-switcher-btn" aria-label="Select Language">
            <span>${escapeHtmlText(currentLang.code.toUpperCase())}</span>
            <span class="chevron" aria-hidden="true">▼</span>
          </button>
          <ul class="dropdown-menu lang-switcher-menu">
${items}
          </ul>
        </div>
        <!-- I18N_SWITCHER_END -->`;
}

/**
 * Build reciprocal hreflang link tags for <head>.
 */
export function buildHreflangTags(alternates, sourceDefaultUrl) {
  if (!alternates || alternates.length === 0) return '';
  const lines = ['<!-- I18N_SEO_START -->'];
  for (const alt of alternates) {
    lines.push(`  <link rel="alternate" hreflang="${escapeAttr(alt.lang)}" href="${escapeAttr(alt.url)}" />`);
  }
  if (sourceDefaultUrl) {
    lines.push(`  <link rel="alternate" hreflang="x-default" href="${escapeAttr(sourceDefaultUrl)}" />`);
  }
  lines.push('  <!-- I18N_SEO_END -->');
  return lines.join('\n');
}

/**
 * Inject/update hreflang tags and language switcher on an existing HTML string
 * (used for both English source pages and translated pages without altering content).
 */
export function injectNavigationAndAlternates(html, { currentCode, alternates, sourceDefaultUrl, registry }) {
  // Strip previous injected blocks cleanly first
  let out = html
    .replace(/\s*<!-- I18N_SEO_START -->[\s\S]*?<!-- I18N_SEO_END -->/g, '')
    .replace(/\s*<!-- I18N_SWITCHER_START -->[\s\S]*?<!-- I18N_SWITCHER_END -->/g, '');

  const hreflangBlock = buildHreflangTags(alternates, sourceDefaultUrl);
  if (hreflangBlock && alternates.length > 1) {
    if (out.includes('</head>')) {
      out = out.replace('</head>', `  ${hreflangBlock}\n</head>`);
    }
  }

  const switcherHtml = buildLanguageSwitcherHtml(currentCode, alternates, registry);
  if (switcherHtml) {
    if (out.includes('<div class="header-actions">')) {
      out = out.replace('<div class="header-actions">', `<div class="header-actions">\n        ${switcherHtml}`);
    } else if (out.includes('<div class="menu-toggle"')) {
      out = out.replace('<div class="menu-toggle"', `${switcherHtml}\n      <div class="menu-toggle"`);
    } else if (out.includes('</header>')) {
      out = out.replace(/(<\/ul>\s*<\/div>\s*<\/header>)/i, `</ul>\n      ${switcherHtml}\n    </div>\n  </header>`);
    }
  }

  return out;
}

/**
 * Render a complete localized HTML page from the English source HTML + translation record.
 */
export function renderLocalizedHtml({
  sourceHtml,
  record,
  lang,
  routePath,
  publishedLocalizedRoutesSet,
  alternates,
  sourceDefaultUrl,
  registry
}) {
  // Strip any previously injected i18n blocks from English source before tokenizing
  const cleanSource = sourceHtml
    .replace(/\s*<!-- I18N_SEO_START -->[\s\S]*?<!-- I18N_SEO_END -->/g, '')
    .replace(/\s*<!-- I18N_SWITCHER_START -->[\s\S]*?<!-- I18N_SWITCHER_END -->/g, '');

  const translationsMap = new Map();
  for (const [id, seg] of Object.entries(record.segments || {})) {
    if (typeof seg.translatedText === 'string' && seg.translatedText.length > 0) {
      translationsMap.set(id, seg.translatedText);
    }
  }

  const localizedRoute = getLocalizedRoutePath(routePath, lang.code);
  const localizedAbsUrl = toAbsoluteUrl(localizedRoute);

  const tokens = tokenizeHtml(cleanSource);
  const stack = [];
  let inHead = false;
  let inBody = false;
  let textCounter = 0;
  let attrCounter = 0;
  let jsonLdCounter = 0;
  let hasOgLocale = false;

  const renderedParts = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.type === 'doctype' || tok.type === 'comment') {
      renderedParts.push(tok.raw);
      continue;
    }

    if (tok.type === 'openTag') {
      if (tok.tagName === 'html') {
        setAttr(tok.attrs, 'lang', lang.hreflang);
        if (lang.dir === 'rtl') {
          setAttr(tok.attrs, 'dir', 'rtl');
        } else {
          // Ensure no stale rtl attribute
          const dirIdx = tok.attrs.findIndex((a) => a.name.toLowerCase() === 'dir');
          if (dirIdx >= 0) tok.attrs.splice(dirIdx, 1);
        }
        renderedParts.push(serializeTag('html', tok.attrs, false));
        stack.push({ tagName: 'html', attrs: tok.attrs });
        continue;
      }

      if (tok.tagName === 'head') inHead = true;
      if (tok.tagName === 'body') inBody = true;

      if (inHead && tok.tagName === 'link') {
        const rel = (getAttr(tok.attrs, 'rel') || '').toLowerCase();
        if (rel === 'canonical') {
          setAttr(tok.attrs, 'href', localizedAbsUrl);
        }
      }

      if (inHead && tok.tagName === 'meta') {
        const name = (getAttr(tok.attrs, 'name') || '').toLowerCase();
        const prop = (getAttr(tok.attrs, 'property') || '').toLowerCase();
        if (prop === 'og:url') {
          setAttr(tok.attrs, 'content', localizedAbsUrl);
        } else if (prop === 'og:locale') {
          hasOgLocale = true;
          if (lang.ogLocale) setAttr(tok.attrs, 'content', lang.ogLocale);
        } else if (
          (name === 'description' || name === 'twitter:title' || name === 'twitter:description' || name === 'keywords') &&
          translationsMap.has(`meta:${name}`)
        ) {
          setAttr(tok.attrs, 'content', translationsMap.get(`meta:${name}`));
        } else if ((prop === 'og:title' || prop === 'og:description') && translationsMap.has(`meta:${prop}`)) {
          setAttr(tok.attrs, 'content', translationsMap.get(`meta:${prop}`));
        }
      }

      if (inBody) {
        const placeholder = getAttr(tok.attrs, 'placeholder');
        if (placeholder && placeholder.trim()) {
          const key = `attr:placeholder:${attrCounter++}`;
          if (translationsMap.has(key)) setAttr(tok.attrs, 'placeholder', translationsMap.get(key));
        }
        const ariaLabel = getAttr(tok.attrs, 'aria-label');
        if (ariaLabel && ariaLabel.trim()) {
          const key = `attr:aria-label:${attrCounter++}`;
          if (translationsMap.has(key)) setAttr(tok.attrs, 'aria-label', translationsMap.get(key));
        }
        if (tok.tagName === 'img') {
          const alt = getAttr(tok.attrs, 'alt');
          if (alt && alt.trim()) {
            const key = `attr:alt:${attrCounter++}`;
            if (translationsMap.has(key)) setAttr(tok.attrs, 'alt', translationsMap.get(key));
          }
        }
        // Rewrite internal root links to localized version ONLY if that localized route is published!
        if (tok.tagName === 'a') {
          const href = getAttr(tok.attrs, 'href');
          if (href && href.startsWith('/') && !href.startsWith('//')) {
            const [hrefPath, hash] = href.split('#');
            const normTarget = hrefPath === '/' ? '/' : hrefPath.replace(/\/+$/, '');
            if (publishedLocalizedRoutesSet && publishedLocalizedRoutesSet.has(normTarget)) {
              const targetLoc = getLocalizedRoutePath(normTarget, lang.code);
              setAttr(tok.attrs, 'href', hash ? `${targetLoc}#${hash}` : targetLoc);
            }
          }
        }
      }

      renderedParts.push(serializeTag(tok.tagName, tok.attrs, tok.selfClosing));
      if (!tok.selfClosing) {
        stack.push({ tagName: tok.tagName, attrs: tok.attrs });
      }
      continue;
    }

    if (tok.type === 'closeTag') {
      if (tok.tagName === 'head') {
        if (!hasOgLocale && lang.ogLocale) {
          renderedParts.push(`  <meta property="og:locale" content="${escapeAttr(lang.ogLocale)}" />\n`);
        }
        inHead = false;
      }
      if (tok.tagName === 'body') inBody = false;

      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tagName === tok.tagName) {
          stack.length = s;
          break;
        }
      }
      renderedParts.push(tok.raw);
      continue;
    }

    if (tok.type === 'rawText') {
      const parent = stack[stack.length - 1];
      if (
        tok.parentTag === 'script' &&
        parent &&
        (getAttr(parent.attrs, 'type') || '').toLowerCase() === 'application/ld+json'
      ) {
        const idx = jsonLdCounter++;
        try {
          const parsed = JSON.parse(tok.raw);
          const updated = applyJsonLdTranslations(parsed, `jsonld:${idx}`, translationsMap, { routePath, lang });
          renderedParts.push('\n  ' + JSON.stringify(updated, null, 2).replace(/\n/g, '\n  ') + '\n  ');
          continue;
        } catch {
          renderedParts.push(tok.raw);
          continue;
        }
      }
      renderedParts.push(tok.raw);
      continue;
    }

    if (tok.type === 'text') {
      const parent = stack[stack.length - 1];
      if (inHead && parent?.tagName === 'title') {
        const translatedTitle = translationsMap.get('head:title');
        renderedParts.push(translatedTitle ? escapeHtmlText(translatedTitle) : tok.raw);
        continue;
      }

      if (inBody && !isProtectedClassOrAncestor(stack)) {
        const decoded = decodeBasicEntities(tok.raw.replace(/&copy;/g, '©').replace(/&rarr;/g, '→').replace(/&mdash;/g, '—'));
        if (/\p{L}/u.test(decoded)) {
          const key = `text:${textCounter++}`;
          if (translationsMap.has(key)) {
            renderedParts.push(sanitizeTranslatedTextNode(translationsMap.get(key)));
            continue;
          }
        }
      }
      renderedParts.push(tok.raw);
    }
  }

  let htmlOut = renderedParts.join('');
  // Machine-translation provenance notice (Rule 10: never claim human-reviewed)
  const reviewComment = `<!-- Machine-translated to ${lang.name} (${lang.code}) | status: ${record.status} | humanReviewed: ${Boolean(record.humanReviewed)} -->`;
  htmlOut = htmlOut.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${reviewComment}`);

  return injectNavigationAndAlternates(htmlOut, {
    currentCode: lang.code,
    alternates,
    sourceDefaultUrl,
    registry
  });
}
