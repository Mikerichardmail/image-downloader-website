---
description: Sitemap generation, canonical alignment, indexing exclusions, hreflang alternation, validation, and maintenance rules for imagedownloader.org. Apply when adding/editing/removing routes, pages, blog posts, translations, robots.txt, or sitemap code.
trigger: model_decision
---

# Sitemap Rules (`imagedownloader.org`)

## 1. Source of Truth & Generation Pipeline
- **Production Domain:** `https://imagedownloader.org` (`PRODUCTION_DOMAIN` in `lib/translation/route-inventory.js`).
- **Robots Declaration:** `public/robots.txt` allows `/` and declares `Sitemap: https://imagedownloader.org/sitemap.xml`.
- **Generator:** `generateMultilingualSitemap()` in `lib/translation/sitemap.js`, invoked automatically on every `npm run build` via `generateSitemapPlugin()` in `vite.config.js` and directly via `npm run translate:sitemap` (`scripts/translation/generate-sitemap.js`).
- **Output:** `dist/sitemap.xml` (never hand-edit `dist/sitemap.xml`; always regenerate it from source).

## 2. Canonical & HTTP Alignment Rules
- **Exact Canonical Match:** Every `<loc>` in `dist/sitemap.xml` MUST match the target HTML page's `<link rel="canonical">` byte-for-byte.
  - Root/language homepages use trailing slash: `https://imagedownloader.org/`, `https://imagedownloader.org/hi/`.
  - All other routes use clean extensionless URLs without trailing slash or `.html`: e.g. `/blog`, `/blog/<slug>`, `/chrome-extension`, `/hi/about`.
- **HTTP 200 Only:** Never include URLs returning `3xx` redirects, `4xx`, or `5xx` errors.
- **Automated Canonical Check:** `validateSourceCanonicals()` (run by `npm run translate:sitemap`) must verify every indexable English HTML file's `<link rel="canonical">` matches its generated sitemap `<loc>`.

## 3. Route Inclusion & Exclusion Rules
- **Core Pages (`ROOT_ROUTE_FILES`):** Defined in `lib/translation/route-inventory.js` (must stay synchronized with `getHtmlInputs()` in `vite.config.js`).
- **Blog Pages:** Auto-discovered from `blog/*.html` (`blog/index.html` maps to `/blog`; `blog/<slug>.html` maps to `/blog/<slug>`).
- **Mandatory Exclusions (never include in sitemap):**
  - Any HTML page with `<meta name="robots" content="...noindex...">` (currently `/install`, `/uninstall`).
  - `404.html` (`/404`).
  - Non-routed helper HTML files in root (`imagedownloader-schema-faqs.html`, `read.html`).
  - Draft, failed, or unpublished translations (`published !== true`, `status === 'draft'`, `status === 'failed'`, or missing HTML output file).

## 4. Clean XML Tag Rules (`<lastmod>`, `<priority>`, `<changefreq>`)
- **Omit Google-Ignored Tags:** Do NOT emit `<priority>` or `<changefreq>` in `dist/sitemap.xml` (Google Search Central ignores both; omitting them keeps the sitemap lean and clean).
- **Content-Hash `<lastmod>` Only:** `translations/sitemap-state.json` stores `{ hash, lastmod }` per URL using SHA-256 of the HTML file. Never bump `<lastmod>` unless the page's HTML content actually changed (YYYY-MM-DD format).

## 5. Multilingual & `hreflang` Rules
- **Enabled Languages Only:** Only source `en` plus languages with `"enabled": true` in `translations/languages.json` may appear.
- **Conditional `xhtml:link`:** Emit `<xhtml:link rel="alternate" ... />` ONLY when a route has `> 1` published language (`alternates.length > 1`). Single-language (untranslated) pages omit `xhtml:link` tags.
- **Reciprocal Symmetry & `x-default`:** When `alternates.length > 1`, every `<url>` entry for that route lists `<xhtml:link rel="alternate" hreflang="..." href="..." />` for all published languages plus `hreflang="x-default"` pointing to the English canonical URL, and every target alternate URL appears as its own `<url>` entry linking back.

## 6. Size Limits, Splitting & XML Validation
- **50,000-URL / 50 MB Limit (`DEFAULT_MAX_URLS_PER_SITEMAP = 50000`):** If entries exceed 50,000, `sitemap.js` splits output into `sitemap-1.xml`, `sitemap-2.xml`, ... and writes a `<sitemapindex>` at `dist/sitemap.xml`.
- **Scaling Note:** As additional languages are enabled (e.g., 1,000+ URLs across 16 locales), prefer per-language or per-section child sitemaps under `<sitemapindex>` for cleaner Search Console diagnostics.
- **Mandatory XML Validation (`validateSitemapXml`):**
  - Valid UTF-8 XML declaration and `sitemap/0.9` + `xhtml` namespaces.
  - All URLs must use `https://imagedownloader.org`.
  - No duplicate `<loc>` entries and no `/404`, `/install`, or `/uninstall` URLs.
  - Full reciprocal `hreflang` symmetry across all `<url>` blocks.

## 7. Agent Checklist When Changing Routes or Sitemap Rules
1. If adding/renaming/removing a core page, update both `vite.config.js` (`getHtmlInputs()`) and `lib/translation/route-inventory.js` (`ROOT_ROUTE_FILES`), and ensure `<link rel="canonical">` matches the clean route URL.
2. Keep non-indexable pages marked `<meta name="robots" content="noindex, ...">`.
3. Run `npm run translate:sitemap`, `npm run test:translation`, and `npm run build` to verify canonical checks, XML validation, and tests pass.
4. For production Google Search Console submission (when OAuth credentials exist), use `node scripts/submit-sitemap.js`.
5. Update `ANTIGRAVITY.md` if routes, exclusions, or sitemap scripts changed.
