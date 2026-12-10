# Translation System Audit (`TRANSLATION_AUDIT.md`)

**Date:** 2026-12-03  
**Project:** `imagedownloader-org` (`https://imagedownloader.org`)

## 1. Detected Framework & Tooling
- **Bundler / Framework:** Vite `^6.0.0` (installed `vite@6.4.2`, static Multi-Page Application using vanilla HTML5, CSS3, and ES6+ JavaScript modules).
- **Package Manager / Lockfile:** `npm` with `package-lock.json` (`lockfileVersion: 3`), Node.js ESM (`"type": "module"` in `package.json`).
- **Hosting / Deployment:** Cloudflare Workers with Static Assets (`wrangler@^4.94.0`, `@cloudflare/vite-plugin@^1.38.0`, configured in `wrangler.jsonc`).
  - Static output directory: `dist` (bound to `env.ASSETS`).
  - Worker entrypoint: `src/worker.js` handles `/api/extract`, `/api/proxy`, `/api/submit-form` and serves static assets with clean-URL fallback.
- **Test & Build Commands:**
  - `npm run build` → `vite build`
  - `npm test` → `node --test test.cjs` (Note: currently 4/8 assertions pass; pre-existing failures exist on `blog/index.html` missing font preloads and `index.html`/`src/js/main.js` badge image path checks).
  - `npm run deploy` → `npm run build && wrangler deploy`

## 2. Existing Routes & Content Locations
All source content currently lives as static English HTML files in the repository root and `blog/`, plus dynamic UI strings in `src/js/main.js`.

- **Published Root Pages (16 pages):**
  - `/` (`index.html`) — Homepage / online tool
  - `/image-downloader` (`image-downloader.html`)
  - `/image-downloader-online` (`image-downloader-online.html`)
  - `/bulk-image-downloader` (`bulk-image-downloader.html`)
  - `/chrome-extension`, `/firefox-extension`, `/edge-extension`, `/brave-extension`, `/opera-extension`
  - `/mobile-app` (`mobile-app.html`)
  - `/pricing` (`pricing.html`)
  - `/about` (`about.html`)
  - `/contact` (`contact.html`)
  - `/privacy-policy` (`privacy-policy.html`)
  - `/terms-of-service` (`terms-of-service.html`)
- **Non-indexed Utility / Error Pages (excluded from sitemap):**
  - `/install` (`install.html` — `<meta name="robots" content="noindex, nofollow" />`)
  - `/uninstall` (`uninstall.html` — `<meta name="robots" content="noindex, nofollow" />`)
  - `/404` (`404.html` — `<meta name="robots" content="noindex, follow" />`)
- **Non-routed Internal Files (not in `vite.config.js` build):**
  - `read.html`, `imagedownloader-schema-faqs.html`
- **Blog Routes (`blog/`):**
  - `/blog` (`blog/index.html`)
  - 36 article pages at `/blog/<slug>` (`blog/*.html`, e.g., `/blog/what-is-an-image-downloader`)
- **Language Selector:** None currently exists.

## 3. Existing SEO Metadata, Sitemap & `robots.txt`
- **Metadata:** Each HTML file defines `<html lang="en">`, `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph (`og:*`), Twitter Card (`twitter:*`), `<meta name="robots">`, and JSON-LD structured data (`WebApplication`, `Organization`, `WebSite`, `Article`, `BreadcrumbList`, `HowTo`, `FAQPage`).
- **Canonical Convention:** Homepage uses `https://imagedownloader.org/`; subpages use clean extensionless URLs (`https://imagedownloader.org/about`, `https://imagedownloader.org/contact`, `https://imagedownloader.org/blog/<slug>`); `blog/index.html` currently uses `https://imagedownloader.org/blog/`.
- **Sitemap:** `dist/sitemap.xml` is generated at build time by `generateSitemapPlugin()` inside `vite.config.js` using `getHtmlInputs()`.
- **`robots.txt`:** `public/robots.txt` allows `/` and declares `Sitemap: https://imagedownloader.org/sitemap.xml`.

## 4. Recommended Integration Points (Static Build-Time Architecture)
Because the project is a static multi-page Vite site hosted on Cloudflare Workers Assets, **build-time static localization** is the ideal architecture (no runtime translation server or per-visit MyMemory API calls):
1. **Language Subdirectories:** Generate localized static HTML under `/<lang>/` (e.g., `hi/contact.html` → `/hi/contact`, `hi/index.html` → `/hi/`, `hi/blog/<slug>.html` → `/hi/blog/<slug>`), leaving all English source files and URLs untouched.
2. **Vite Build Discovery (`vite.config.js`):** Extend `getHtmlInputs()` to dynamically include published localized HTML files from enabled language directories and use the new multilingual sitemap generator for `dist/sitemap.xml`.
3. **Cloudflare Worker Clean URLs (`src/worker.js`):** Extend clean-URL resolution so `/hi` and `/hi/` resolve to `/hi/index.html` and `/hi/contact` resolves to `/hi/contact.html` seamlessly, while preserving `/api/*` and all English routes.
4. **Translation Storage & CLI (`translations/`, `lib/translation/`, `scripts/translation/`):** Store language registry, glossary, persistent segment cache, quota state, resumable checkpoints, and per-page JSON records locally in `translations/`. Build static HTML from English source + approved/published JSON records.
5. **SEO & Language Switcher:** Inject self-canonical, reciprocal `<link rel="alternate" hreflang="...">`, localized Open Graph/JSON-LD fields, `<html lang="..." dir="...">`, and a conditional language switcher linking only to live published translations.

## 5. Files Changed / Added
- **Modified:**
  - `package.json` (add `translate:*` and `test:translation` scripts)
  - `vite.config.js` (auto-discover localized HTML inputs & generate multilingual `xhtml:link` sitemap)
  - `src/worker.js` (handle clean URLs for `/<lang>` and `/<lang>/...`)
  - `src/css/style.css` (add language switcher dropdown & RTL layout styles)
  - Published English HTML pages (non-destructive SEO injection only when reciprocal translations exist: `hreflang` alternates + language switcher)
- **Added:**
  - `.env.example` (env var documentation for `MYMEMORY_CONTACT_EMAIL`, `MYMEMORY_API_BASE`, `TRANSLATION_SOURCE_LANGUAGE`)
  - `translations/languages.json`, `translations/glossary.json`, `translations/cache.json`, `translations/quota.json`, `translations/pages/...`, `translations/state/...`
  - `lib/translation/*.js` (provider interface, `MyMemoryTranslator`, UTF-8 segmenter, glossary/placeholder guard, cache/quota manager, HTML processor, route inventory, validator, sitemap generator, translator service)
  - `scripts/translation/*.js` (CLI commands for status, dry-run, language/page translation, validation, publishing, sitemap)
  - `tests/translation.test.js`
  - `reports/translation-status/*`
  - `TRANSLATION_SYSTEM.md`

## 6. Blockers / Notes
- **No architecture blockers:** Build-time static HTML generation integrates directly into Vite and Cloudflare Workers Assets.
- **`MYMEMORY_CONTACT_EMAIL`:** Not currently configured in `.env`. The client works anonymously (5,000 chars/day) when `MYMEMORY_CONTACT_EMAIL` is unset and enables `de=` automatically once configured (50,000 chars/day).
- **Initial Pilot Target:** Start with `hi` (Hindi) and a single low-risk public page (`/contact` → `contact.html`, ~2,174 chars), well within anonymous daily quota.
- **Pre-existing `test.cjs` Failures:** `blog/index.html` lacks font preload tags checked by `test.cjs`, and `index.html`/`src/js/main.js` use `/images/crx-badge-install.webp` instead of `/src/images/crx-badge-install.png`. All newly generated localized HTML will include the required font preloads so they pass `test.cjs` check #3.
