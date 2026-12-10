# Incremental Website Translation System (`TRANSLATION_SYSTEM.md`)

## 1. Architecture Overview

The multilingual system extends `imagedownloader.org` using **build-time static HTML generation** integrated directly into the existing Vite multi-page application and Cloudflare Workers Assets router (`src/worker.js`):

- **Zero Runtime Translation Overhead:** Visitors never trigger MyMemory API calls. All published translations live in `translations/` and compile into static HTML files under `/<lang>/` (e.g., `hi/contact.html` → `/hi/contact`, `hi/index.html` → `/hi/`, `hi/blog/<slug>.html` → `/hi/blog/<slug>`).
- **Non-Destructive English Source:** Existing English HTML files and URLs remain intact and unchanged. Only reciprocal `<link rel="alternate" hreflang="...">` tags and a conditional language switcher (`<!-- I18N_SEO_START -->` / `<!-- I18N_SWITCHER_START -->`) are synced onto English pages that have live translated equivalents.
- **No Broken Links:** Navigation links inside localized pages automatically stay on English URLs until the corresponding target page is published in that language. The language switcher only lists published equivalents.
- **Machine Translation Provenance:** All machine-translated records and HTML outputs are marked `status: "needs_review"` and `humanReviewed: false` until manually reviewed and approved.

---

## 2. Directory & Module Map

- `translations/languages.json` — Central language registry (BCP 47 `hreflang`, `myMemoryCode`, `ogLocale`, `dir: "ltr" | "rtl"`, `urlPrefix`, `enabled`).
- `translations/glossary.json` — Non-translatable brand/technical terms and per-language approved term overrides.
- `translations/cache.json` — Persistent SHA-256 translation cache deduplicating strings across pages.
- `translations/quota.json` — Daily character usage tracker and safety reserve state.
- `translations/sitemap-state.json` — URL content-hash store ensuring `lastmod` only updates when page content actually changes.
- `translations/pages/<lang>/<routeKey>.json` — Per-page translation records (`segments`, `sourceHash`, `status`, `humanReviewed`, `published`).
- `translations/state/<lang>.json` — Resumable batch checkpoint state.
- `lib/translation/`:
  - `env.js` — Server/CLI `.env` loader (`MYMEMORY_CONTACT_EMAIL`, `MYMEMORY_API_BASE`, `TRANSLATION_SOURCE_LANGUAGE`).
  - `language-registry.js` — Registry loader and BCP 47 validator.
  - `provider-interface.js` — Pluggable provider base class.
  - `cloudflare-client.js` — `CloudflareWorkersAiTranslator` (`@cf/ai4bharat/indictrans2-en-indic-1B` for Indic languages and `@cf/meta/m2m100-1.2b` for other languages; 10,000 Neurons/day free, no billing card).
  - `libretranslate-client.js` — `LibreTranslateTranslator` (optional self-hosted local/Docker adapter, unlimited offline usage).
  - `mymemory-client.js` — `MyMemoryTranslator` with 500-byte UTF-8 enforcement, timeouts, bounded retries for transient 5xx/network errors, immediate stop on `quotaFinished` / HTTP 429, and original-text fallback on segment failure.
  - `segmenter.js` — UTF-8 byte-aware sentence/word/codepoint splitter (`<= 450` bytes default, hard cap `500` bytes).
  - `glossary.js` — Placeholder (`{count}`, `{{name}}`, `%s`) / URL / email masking and restoration.
  - `cache.js` — `TranslationCache` and `QuotaTracker`.
  - `route-inventory.js` — Canonical route discovery from project HTML files (`noindex` pages `/404`, `/install`, `/uninstall` automatically excluded from sitemap/translation).
  - `html-processor.js` — Deterministic HTML tokenizer, segment extractor, localized HTML renderer (`lang`, `dir="rtl"`, self-canonical, `og:locale`, JSON-LD, switcher, reciprocal `hreflang`).
  - `validation.js` — Validates translated records and rendered HTML SEO invariants.
  - `sitemap.js` — Generates `dist/sitemap.xml` (and `<sitemapindex>` if exceeding 50,000 URLs) with `xhtml:link` alternates and validates XML structure.
  - `translator-service.js` — Orchestrates dry-runs, single-page translation, incremental language batches, publishing, and status reporting.
- `scripts/translation/` — CLI entrypoints exposed via `npm run translate:*` (including `translate:auto` for unattended CI runs).
- `.github/workflows/auto-translate.yml` & `.github/workflows/ci.yml` — Scheduled daily GitHub Actions translation, validation, Vite build, commit, and Cloudflare deploy pipeline.
- `SETUP_CHECKLIST.md` — Exact credentials/secrets checklist needed from the user to activate the live cloud pipeline.
- `reports/translation-status/` — Latest `latest.json` and `latest.md` coverage reports.

---

## 3. Environment Configuration

Copy `.env.example` to `.env` (never commit `.env` or expose `MYMEMORY_CONTACT_EMAIL` in frontend JS):

```env
MYMEMORY_CONTACT_EMAIL=your-valid-contact@example.com
MYMEMORY_API_BASE=https://api.mymemory.translated.net
TRANSLATION_SOURCE_LANGUAGE=en
```

- **Anonymous mode (`de` omitted):** Up to 5,000 characters/day (with 250-char safety reserve).
- **With `MYMEMORY_CONTACT_EMAIL` configured:** Up to 50,000 characters/day (with 1,000-char safety reserve).

---

## 4. Operating Workflow (CLI Commands)

1. **Check status & coverage:**
   ```bash
   npm run translate:status
   ```
2. **Dry-run a language or single page before spending quota:**
   ```bash
   npm run translate:language -- hi --dry-run
   npm run translate:page -- /about --to hi --dry-run
   ```
3. **Translate one low-risk page (draft/needs_review first, or `--publish` directly if valid):**
   ```bash
   npm run translate:page -- /about --to hi
   ```
4. **Validate translated records and rendered HTML:**
   ```bash
   npm run translate:validate -- hi
   ```
5. **Publish validated pages, sync reciprocal `hreflang` & switcher, and update sitemap:**
   ```bash
   npm run translate:publish -- hi --page=/about
   ```
6. **Translate a language incrementally in safe batches (resumable across daily quota limits):**
   ```bash
   npm run translate:language -- hi --limit=5 --concurrency=1
   ```
   If daily quota is exhausted, progress is saved in `translations/cache.json`, `translations/pages/`, and `translations/state/hi.json`. Run the same command tomorrow to resume from the exact remaining segments.
7. **Regenerate & validate XML sitemap / build production bundle:**
   ```bash
   npm run translate:sitemap
   npm run build
   ```
8. **Run translation unit & integration tests:**
   ```bash
   npm run test:translation
   ```

---

## 5. Enabling Additional Languages

1. Verify language-pair support (`en|<myMemoryCode>`) against MyMemory (especially `fil` / `tl`).
2. Set `"enabled": true` for that language in `translations/languages.json`.
3. Run `--dry-run`, translate one low-risk page, manually inspect the output (especially RTL languages `ar` and `ur`), validate, publish, and rebuild before expanding to more pages.
