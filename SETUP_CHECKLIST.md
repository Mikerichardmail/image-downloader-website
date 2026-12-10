# What Is Needed From You to Go 100% Automatic (`SETUP_CHECKLIST.md`)

All translation adapters, validation gates, multilingual Vite build/sitemap logic, and GitHub Actions automation workflows are complete and tested offline.

Nothing in this file contains secrets—only the exact details needed from your side at the end to activate the live cloud pipeline.

---

## 1. Required for Cloudflare Workers AI + Auto-Deploy (No Credit Card Needed)

You only need **2 values** from your Cloudflare Dashboard:

1. **`CLOUDFLARE_ACCOUNT_ID`**
   - Where to find it: Cloudflare Dashboard → **Workers & Pages** → **Overview** → **Account ID** (on the right sidebar).
2. **`CLOUDFLARE_API_TOKEN`**
   - **Recommended fastest way (Workers AI):** Cloudflare Dashboard → **AI (Workers AI)** → **Use REST API** → **Create a Workers AI API Token** *(automatically selects `Workers AI: Read` + `Workers AI: Edit`)*, or edit an existing token under **My Profile → API Tokens**.
   - **Required Account Permissions:**
     - **Workers AI** → **Edit** *(and **Read** — Cloudflare requires both Read and Edit to run `/ai/run` inference)*
     - **Workers Scripts** → **Edit** *(for automatic `wrangler deploy`)*
     - **Workers KV Storage** → **Edit** *(needed because `wrangler.jsonc` binds `FORMS_DB`)*
     - **Account Resources** → **Include → Your Account** (`5b39b79dcdd293a75e46b290efc62fed`)

---

## 2. Where to Put Those Credentials

### A. For 100% Unattended Cloud Automation (GitHub Actions)
1. Push this repository to a **GitHub repository** (`.gitignore` already excludes `.env`, `oauth-credentials.json`, and `token.json` so secrets are never pushed).
2. Open your GitHub repository → **Settings → Secrets and variables → Actions → New repository secret**, and add:
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_API_TOKEN`
3. *(Optional)* In **Variables** tab (**Actions → Variables**):
   - Set `AUTO_ENABLE_NEXT_LANGUAGE` = `true` if you want the workflow to automatically unlock the next language in [translations/languages.json](translations/languages.json) once all 53 pages of the current language finish—or leave it `false` to control rollout manually one language at a time.
4. Enable Actions workflows if prompted. The workflow [.github/workflows/auto-translate.yml](.github/workflows/auto-translate.yml) will then run automatically every day at **00:30 UTC** (right after Cloudflare's **00:00 UTC** Neuron reset) and can also be triggered anytime via **Actions → Automated Incremental Translation & Deploy → Run workflow**.

### B. For Local Testing on Your PC (Optional)
If you want to run a batch from your computer too, paste the same two values into `.env` (gitignored):
```env
TRANSLATION_PROVIDER=auto
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...
```
Then run:
```bash
npm run translate:auto
```

---

## 3. Optional Extras (Not Required to Start)

- **Automatic Google Search Console Sitemap Ping in GitHub Actions:**
  - If you want GitHub Actions to also run `scripts/submit-sitemap.js` after deploying, add these two GitHub Secrets:
    - `GSC_OAUTH_CREDENTIALS`: full JSON contents of your local `oauth-credentials.json`
    - `GSC_TOKEN`: full JSON contents of your local `token.json`
- **Local Self-Hosted LibreTranslate (Zero Limits, Runs on Your PC):**
  - If you ever want offline/local unlimited translation instead of Cloudflare's daily Neurons, install/start LibreTranslate locally and set `LIBRETRANSLATE_URL=http://127.0.0.1:5000` in `.env`.
- **MyMemory Fallback:**
  - Already configured in `.env` with `Iteack19@gmail.com` (`50,000 chars/day`). Used automatically only if Cloudflare / LibreTranslate credentials are not set.

---

## 4. Current Rollout Status Ready to Resume
- **Already Published (7 Hindi pages):** `/hi/`, `/hi/chrome-extension`, `/hi/pricing`, `/hi/about` *(53 segments cached; resumes automatically)*, `/hi/contact`, `/hi/bulk-image-downloader`, `/hi/image-downloader-online`.
- **Remaining in Hindi (`hi`):** 46 pages (`~364,619` uncached characters; ~1–2 daily runs on Cloudflare Workers AI).
- **Next Languages Ready in Registry (`enabled: false` until unlocked):** `bn`, `ta`, `te`, `ml`, `gu`, `pa`, `ur` (RTL), `si`, `ne`, `sw`, `ar` (RTL), `fil`, `my`, `km`, `fr`.
