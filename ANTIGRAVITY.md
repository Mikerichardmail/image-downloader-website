# ANTIGRAVITY.md — ImageDownloader.org Website Architecture & Reference

> Single-source project map for AI agents and developers working on `imagedownloader.org`.
> Last verified: 2026-12-11

---

## 1. Project Overview

- **Product:** [ImageDownloader.org](https://imagedownloader.org) (`package.json` name: `imagedownloader-org`, v1.0.0, `"type": "module"`)
- **Purpose:** Free web-based bulk image downloader (extract, filter, preview, and ZIP-download images from any public URL), paired with landing pages for browser extensions (Chrome, Firefox, Edge, Brave, Opera), Android app (`com.imagedownloader`), and an SEO blog.
- **Tech Stack:**
  - **Build Tool:** Vite 6 (`vite.config.js`) multi-page static HTML build outputting to `dist/`
  - **Runtime & Hosting:** Cloudflare Workers with Assets (`wrangler.jsonc`, entrypoint `src/worker.js`, `compatibility_date: "2026-05-22"`, `nodejs_compat`)
  - **Storage:** Cloudflare KV namespace `FORMS_DB` (ID `8e066d676b6f4a588ab09da21408cb70`) for contact/feedback form submissions
  - **Client Libraries:** Vanilla ES modules (`src/js/main.js`, `src/js/downloader.js`) + `jszip` (for bulk `.zip` archive generation)
  - **Dev/SEO/Build Deps:** `@cloudflare/vite-plugin`, `wrangler`, `sharp`, `googleapis`

---

## 2. Top-Level Directory Structure

```text
.
├── ANTIGRAVITY.md                 # This project architecture & reference file
├── AGENTS.md                      # Antigravity auto-loaded rule importing ANTIGRAVITY.md
├── index.html + 17 root HTMLs     # Core multi-page site entrypoints (see Section 3)
├── vite.config.js                 # Multi-page HTML discovery, CSS/font inlining, sitemap plugin
├── wrangler.jsonc                 # Cloudflare Worker + Assets + KV config
├── package.json                   # Build, dev, deploy, test, and translate:* npm scripts
├── test.cjs                       # Performance & asset optimization test suite (node --test)
│
├── api/                           # Cloudflare Worker API handlers (NOT named functions/ to avoid Pages mode)
│   ├── extract.js                 # GET /api/extract?url=... — HTMLRewriter + CSS url() image scraper
│   ├── proxy.js                   # GET /api/proxy?url=...   — CORS-enabled binary image proxy
│   └── submit-form.js             # POST /api/submit-form?type=... — Stores JSON submissions in FORMS_DB KV
│
├── src/                           # Frontend & Worker entrypoints
│   ├── worker.js                  # Cloudflare Worker fetch router (API -> env.ASSETS -> clean URLs -> headers)
│   ├── css/
│   │   ├── fonts.css              # Self-hosted @font-face declarations (Inter & Outfit woff2)
│   │   └── style.css              # Main site stylesheet (dark theme #0b0f19 base)
│   ├── js/
│   │   ├── main.js                # UI state, extraction trigger, filters, selection, extension/app banners
│   │   └── downloader.js          # downloadSingle() & downloadSelectedAsZip() with /api/proxy fallback
│   └── images/                    # Localized UI images (crx-badge-install.png / .webp)
│
├── public/                        # Static files copied verbatim to dist/
│   ├── ads.txt, app-ads.txt       # Ad authorization files
│   ├── robots.txt                 # Allows /, points to https://imagedownloader.org/sitemap.xml
│   ├── llms.txt, llms.json        # LLM-friendly site directory & product summaries
│   ├── favicon.ico, favicon.png
│   ├── fonts/*.woff2              # 9 self-hosted woff2 font files (Inter & Outfit)
│   ├── images/                    # app-logo, Google Play badge, browser SVGs, 5 UI screenshots (png/jpg/webp)
│   └── og/                        # Open Graph images (home.png, image-downloader.png, image-downloader-online.png)
│
├── blog/                          # 68 English HTML files (blog/index.html + 67 guide articles)
├── hi/                            # Published Hindi localized HTML pages (index, 7 core pages, blog/index, 1 blog post)
│
├── lib/
│   ├── seo/                       # DataForSEO v3 API client (Basic auth, Labs, On-Page, Backlinks, Keywords)
│   └── translation/               # Build-time i18n engine (translators, HTML processor, sitemap, validation)
├── scripts/                       # SEO, GSC, DataForSEO, keyword research, blog generation, & translation CLI scripts
│   └── translation/               # CLI runners for package.json translate:* commands
├── translations/                  # Language registry, glossary, SHA-256 cache, quota, per-page JSONs
├── tests/
│   ├── dataforseo.test.js         # DataForSEO client unit tests
│   └── translation.test.js        # Translation unit & integration tests
├── reports/
│   ├── seo/                       # Generated DataForSEO detailed JSON & Markdown reports
│   └── translation-status/        # Generated latest.json and latest.md translation coverage reports
└── .github/workflows/             # ci.yml (PR/push verify) & auto-translate.yml (daily 00:30 UTC cron)
```

> **Note on auxiliary/non-routed files:** Root also contains helper/reference artifacts (`imagedownloader-schema-faqs.html`, `read.html`, SEO strategy `.md`/`.csv`/`.docx` docs, `SETUP_CHECKLIST.md`, `TRANSLATION_SYSTEM.md`, `TRANSLATION_AUDIT.md`, `PRODUCT_KEYWORDS_STRATEGY.md`, `LONG_TAIL_STRATEGY.md`, and gitignored `cloudflare-deployment-guide.md`, `oauth-credentials.json`, `token.json`, `.env`).

---

## 3. Website Routes & Pages

### Core English Pages (18 files registered in `vite.config.js`)

| Route | Source File | Indexable | Purpose |
|---|---|---|---|
| `/` | `index.html` | Yes | Main online image extractor tool + product overview + FAQs |
| `/image-downloader` | `image-downloader.html` | Yes | Core Image Downloader landing page |
| `/image-downloader-online` | `image-downloader-online.html` | Yes | Online web-tool landing page |
| `/bulk-image-downloader` | `bulk-image-downloader.html` | Yes | Bulk downloader landing page |
| `/chrome-extension` | `chrome-extension.html` | Yes | Google Chrome extension page |
| `/firefox-extension` | `firefox-extension.html` | Yes | Mozilla Firefox add-on page |
| `/edge-extension` | `edge-extension.html` | Yes | Microsoft Edge extension page |
| `/brave-extension` | `brave-extension.html` | Yes | Brave browser extension page |
| `/opera-extension` | `opera-extension.html` | Yes | Opera browser extension page |
| `/mobile-app` | `mobile-app.html` | Yes | Android app (`com.imagedownloader`) page |
| `/pricing` | `pricing.html` | Yes | Free tier & developer API plans |
| `/about` | `about.html` | Yes | Mission, architecture, and tech stack |
| `/contact` | `contact.html` | Yes | Contact/feedback form (posts to `/api/submit-form`) |
| `/privacy-policy` | `privacy-policy.html` | Yes | Privacy terms (site, extensions, Android app) |
| `/terms-of-service` | `terms-of-service.html` | Yes | Terms of service |
| `/install` | `install.html` | No (`noindex`) | Post-install onboarding page (excluded from sitemap/i18n) |
| `/uninstall` | `uninstall.html` | No (`noindex`) | Extension uninstall feedback page (excluded from sitemap/i18n) |
| `/404` | `404.html` | No (`404`) | Custom 404 error page (excluded from sitemap/i18n) |

### Blog & Localized Routes
- **English Blog (`/blog` & `/blog/<slug>`):** `blog/index.html` + 67 guide articles = **68 blog pages** (**83 total indexable English pages**).
- **Localized Routes (`/<lang>/...`):** Discovered dynamically in `vite.config.js` from enabled targets in `translations/languages.json`. Currently `hi` (Hindi) is enabled with 10 published pages (`hi/index.html`, `hi/about.html`, `hi/bulk-image-downloader.html`, `hi/chrome-extension.html`, `hi/contact.html`, `hi/edge-extension.html`, `hi/image-downloader-online.html`, `hi/pricing.html`, `hi/blog/index.html`, `hi/blog/jpg-vs-png-vs-webp.html`).

---

## 4. Worker Routing & Backend APIs

### `src/worker.js`
1. **API dispatch:** Routes exact paths `/api/extract`, `/api/proxy`, `/api/submit-form` to `api/*.js`.
2. **Static assets & clean URLs:** Calls `env.ASSETS.fetch(request)`. On `404`:
   - Trailing `/` → tries `<path>index.html`
   - Extensionless path → tries `<path>.html`, then `<path>/index.html`
3. **Response headers:**
   - `Cache-Control: public, max-age=31536000, immutable` for `/assets/*`
   - `Cache-Control: public, max-age=31536000` for `/fonts/*`, `/images/*`, `/favicon.ico`, `/favicon.png`
   - Appends `; charset=utf-8` to text `content-type` responses if missing.

### API Endpoints
- **`GET /api/extract?url=<target>` (`api/extract.js`):**
  - Fetches target HTML with a desktop Chrome User-Agent.
  - Uses Cloudflare `HTMLRewriter` to collect unique non-`data:image/` URLs from:
    - `img` (`src`, `data-src`, `data-original`, highest-width `srcset`/`data-srcset`)
    - `picture > source` (`srcset`)
    - `meta[property|name="og:image" | "twitter:image"]`
    - `link[rel="icon" | "shortcut icon" | "apple-touch-icon"]`
  - Also regex-scans HTML text for CSS `url(...)` background images.
  - Returns JSON `{ title, images: [{ url, alt, ext, sourceType }] }` with `Access-Control-Allow-Origin: *`.
- **`GET /api/proxy?url=<imageUrl>` (`api/proxy.js`):**
  - Server-side image proxy bypassing browser CORS restrictions. Forwards image binary with `Access-Control-Allow-Origin: *` and `Cache-Control: public, max-age=86400`.
- **`POST /api/submit-form?type=<feedback|contact>` (`api/submit-form.js`):**
  - Stores submitted JSON + ISO `timestamp` + `type` into `env.FORMS_DB` KV under key `${formType}:${id}`.

---

## 5. Frontend Architecture & Key Invariants

- **Build-time CSS/Font Inlining (`vite.config.js` `async-css-plugin`):**
  - Replaces `<link rel="stylesheet" href="...fonts.css">` with inline `<style>` containing `src/css/fonts.css`.
  - Injects minimal critical dark-theme CSS (`--bg-primary: #0b0f19; --text-primary: #f9fafb;`) before `<link rel="stylesheet">` to prevent white flash.
- **Performance Test Invariants (`test.cjs`, run via `npm test`):**
  - All routed HTML pages (excluding `imagedownloader-schema-faqs.html` and `read.html`) must:
    - Contain **no** `fonts.googleapis.com` links or `@import`s.
    - Reference `href="/src/css/fonts.css"`.
    - Preload `/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2` (Inter Latin) and `/fonts/QGYvz_MVcBeNP4NJtEtq.woff2` (Outfit Latin).
  - Chrome badge `/src/images/crx-badge-install.png` must exist locally and be used in `index.html` and `src/js/main.js` with `width="170"` and `height="48"` to prevent CLS.
- **Client Download Flow (`src/js/main.js` + `src/js/downloader.js`):**
  - `main.js` extracts via `/api/extract?url=...`, supports filtering by search query, width/height sliders, and file formats (`jpg`, `png`, `webp`, `svg`, etc.), plus smart browser extension / Android app promos.
  - `downloadSingle()` and `downloadSelectedAsZip()` try direct `fetch(url)` first, then fall back to `/api/proxy?url=...`. Bulk downloads batch 5 images concurrently and pack them with `JSZip`.

---

## 6. Build-Time Translation (i18n) System

See `TRANSLATION_SYSTEM.md` for full details. Key design points:
- **Zero runtime overhead:** Compiles static localized HTML into `/<lang>/...` from JSON records in `translations/pages/<lang>/<routeKey>.json`.
- **Language Registry (`translations/languages.json`):** `en` (source) + 16 target languages (`hi` enabled; `bn, ta, te, ml, gu, pa, ur, si, ne, sw, ar, fil, my, km, fr` disabled; `ur` and `ar` use `dir: "rtl"`).
- **Providers (`lib/translation/`):** `CloudflareWorkersAiTranslator` (`@cf/ai4bharat/indictrans2-en-indic-1B` for Indic, `@cf/meta/m2m100-1.2b` for others), `MyMemoryTranslator` (500-byte UTF-8 segment cap), `LibreTranslateTranslator`.
- **Caches & State:** `translations/glossary.json`, `translations/cache.json` (SHA-256 deduplication), `translations/quota.json`, `translations/sitemap-state.json` (content-hash `lastmod`).
- **Sitemap (`lib/translation/sitemap.js`):** `generateSitemapPlugin` in `vite.config.js` builds `dist/sitemap.xml` with `xhtml:link` `hreflang` alternates on every `vite build`.
- **English safety:** English pages only receive `<!-- I18N_SEO_START -->` / `<!-- I18N_SWITCHER_START -->` markers for pages that actually have published translations; un-translated nav links inside localized pages remain on English URLs to prevent 404s.

---

## 7. Scripts, Commands & CI/CD

### NPM Commands (`package.json`)
- `npm run dev` — Run local Cloudflare Worker dev server (`wrangler dev`)
- `npm run build` — Build multi-page static site into `dist/` + generate `dist/sitemap.xml` (`vite build`)
- `npm run preview` — Build and preview locally (`npm run build && wrangler dev`)
- `npm run deploy` — Build and deploy to Cloudflare Workers (`npm run build && wrangler deploy`)
- `npm test` — Run performance/font/badge verification suite (`node --test test.cjs`)
- `npm run test:translation` — Run i18n unit & integration tests (`node --test tests/translation.test.js`)
- `npm run test:seo` — Run DataForSEO client unit tests (`node --test tests/dataforseo.test.js`)
- `npm run seo:status` — Check DataForSEO API credentials & account balance (`scripts/dataforseo-audit.js --mode=account`)
- `npm run seo:report` — Run detailed DataForSEO domain, keyword, backlink, and on-page audit (`scripts/dataforseo-audit.js --mode=full`)
- Translation CLIs: `translate:status`, `translate:auto`, `translate:language`, `translate:page`, `translate:validate`, `translate:publish`, `translate:sitemap`

### SEO & Maintenance Scripts (`scripts/`)
- DataForSEO & Audits: `dataforseo-audit.js`, `audit-main-pages.js`, `audit-seo.js`, `auth.js`, `bulk-inspect.js`, `bulk-pagespeed.js`, `submit-sitemap.js`, `seo-content-decay.js`, `seo-low-ctr.js`, `seo-striking-distance.js`, `fix-orphaned-blogs.js`, `fix-seo.js`
- Keywords & Content: `find-long-tail-keywords.js`, `find-product-keywords.js`, `keyword-planner.js`, `generate-blog.js`, `write-blog-1.js`, `rewrite-*.js`

### GitHub Actions (`.github/workflows/`)
- **`ci.yml`:** Runs on push/PR to `main`/`master` (unless `[skip ci]`): `test:translation`, `translate:validate`, `build`, `translate:sitemap`.
- **`auto-translate.yml`:** Runs daily at `00:30 UTC` (or manual dispatch): runs `translate:auto`, tests, validates, builds, commits changes with `[skip ci]`, deploys via `npx wrangler deploy`, and optionally submits sitemap to GSC.

### Deployment Gotchas
- `package.json` defines `"postinstall": "npm run build"` because Cloudflare's Git build integration runs `npm install` + `npx wrangler deploy` and ignores `wrangler.jsonc`'s `build.command`.
- Keep API endpoints in `api/` (never `functions/`) so Wrangler stays in Workers-with-Assets mode rather than Pages Functions mode.
