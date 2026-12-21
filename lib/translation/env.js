import fs from 'fs';
import path from 'path';

const PLACEHOLDER_EMAILS = new Set([
  'your-valid-contact@example.com',
  'example@example.com',
  'you@example.com'
]);

const PLACEHOLDER_SECRETS = new Set([
  'your-cloudflare-account-id',
  'your-cloudflare-workers-ai-api-token',
  'your-cloudflare-api-token'
]);

/**
 * Load key=value pairs from a local .env file without overriding existing process.env vars.
 * Server/CLI only — never bundled into client assets.
 */
export function loadEnvFile(rootDir = process.cwd()) {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function cleanSecret(raw) {
  const val = (raw || '').trim();
  if (!val || PLACEHOLDER_SECRETS.has(val.toLowerCase())) return null;
  return val;
}

/**
 * Return configured contact email only if present, valid-looking, and non-placeholder.
 */
export function getConfiguredContactEmail(env = process.env) {
  const raw = (env.MYMEMORY_CONTACT_EMAIL || '').trim();
  if (!raw || PLACEHOLDER_EMAILS.has(raw.toLowerCase())) {
    return null;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return null;
  }
  if (/@example\.(com|org|net)$/i.test(raw)) {
    return null;
  }
  return raw;
}

export function describeTranslationEnv(rootDir = process.cwd(), env = process.env) {
  const cfg = getTranslationEnvConfig(rootDir, env);
  const statusOfSecret = (raw, placeholderSet = PLACEHOLDER_SECRETS) => {
    const val = (raw || '').trim();
    if (!val) return 'MISSING';
    if (placeholderSet.has(val.toLowerCase())) return 'PLACEHOLDER';
    return 'SET';
  };

  const emailStatus = (() => {
    const raw = (env.MYMEMORY_CONTACT_EMAIL || '').trim();
    if (!raw) return 'MISSING';
    if (PLACEHOLDER_EMAILS.has(raw.toLowerCase()) || /@example\.(com|org|net)$/i.test(raw)) return 'PLACEHOLDER';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) return 'INVALID';
    return 'SET';
  })();

  const warnings = [];
  const cfAccStatus = statusOfSecret(env.CLOUDFLARE_ACCOUNT_ID);
  const cfTokStatus = statusOfSecret(env.CLOUDFLARE_API_TOKEN);
  if ((cfAccStatus === 'SET') !== (cfTokStatus === 'SET')) {
    warnings.push(
      `Cloudflare Workers AI is only partially configured (CLOUDFLARE_ACCOUNT_ID=${cfAccStatus}, CLOUDFLARE_API_TOKEN=${cfTokStatus}). Both are required.`
    );
  }
  if (cfg.requestedProvider === 'cloudflare' && (!cfg.cloudflare.accountId || !cfg.cloudflare.apiToken)) {
    warnings.push('TRANSLATION_PROVIDER=cloudflare was requested, but CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is missing/placeholder.');
  }
  if (cfg.requestedProvider === 'libretranslate' && !cfg.libreTranslate.url) {
    warnings.push('TRANSLATION_PROVIDER=libretranslate was requested, but LIBRETRANSLATE_URL is missing.');
  }
  if (emailStatus === 'PLACEHOLDER' || emailStatus === 'INVALID') {
    warnings.push(`MYMEMORY_CONTACT_EMAIL is ${emailStatus}; MyMemory will fall back to 5,000 chars/day anonymous mode if used.`);
  }
  if (cfg.activeProvider === 'mymemory' && cfg.requestedProvider === 'auto' && !cfg.contactEmail) {
    warnings.push('No Cloudflare, LibreTranslate, or MyMemory email credentials detected; auto-selection fell back to anonymous MyMemory (5,000 chars/day).');
  }

  return {
    requestedProvider: cfg.requestedProvider,
    activeProvider: cfg.activeProvider,
    secrets: {
      CLOUDFLARE_ACCOUNT_ID: cfAccStatus,
      CLOUDFLARE_API_TOKEN: cfTokStatus,
      CLOUDFLARE_DEPLOY_TOKEN: statusOfSecret(env.CLOUDFLARE_DEPLOY_TOKEN),
      MYMEMORY_CONTACT_EMAIL: emailStatus,
      LIBRETRANSLATE_URL: (env.LIBRETRANSLATE_URL || '').trim() ? 'SET' : 'MISSING',
      LIBRETRANSLATE_API_KEY: statusOfSecret(env.LIBRETRANSLATE_API_KEY)
    },
    config: cfg,
    warnings
  };
}

export function parseDailyCharBudget(rawValue, fallback = 1500000) {
  const raw = String(rawValue ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === 'unlimited' || raw === 'infinity' || raw === 'none' || raw === '0') {
    return Infinity;
  }
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function getTranslationEnvConfig(rootDir = process.cwd(), env = process.env) {
  loadEnvFile(rootDir);

  const cloudflareAccountId = cleanSecret(env.CLOUDFLARE_ACCOUNT_ID);
  const cloudflareApiToken = cleanSecret(env.CLOUDFLARE_API_TOKEN);
  const libreTranslateUrl = (env.LIBRETRANSLATE_URL || '').trim().replace(/\/+$/, '') || null;
  const requestedProvider = (env.TRANSLATION_PROVIDER || 'auto').trim().toLowerCase();

  let activeProvider = requestedProvider;
  if (requestedProvider === 'auto') {
    if (cloudflareAccountId && cloudflareApiToken) {
      activeProvider = 'cloudflare';
    } else if (libreTranslateUrl) {
      activeProvider = 'libretranslate';
    } else {
      activeProvider = 'mymemory';
    }
  }

  return {
    requestedProvider,
    activeProvider,
    contactEmail: getConfiguredContactEmail(env),
    apiBase: (env.MYMEMORY_API_BASE || 'https://api.mymemory.translated.net').replace(/\/+$/, ''),
    sourceLanguage: (env.TRANSLATION_SOURCE_LANGUAGE || 'en').trim(),
    cloudflare: {
      accountId: cloudflareAccountId,
      apiToken: cloudflareApiToken,
      indicModel: (env.CLOUDFLARE_INDIC_MODEL || '@cf/ai4bharat/indictrans2-en-indic-1B').trim(),
      m2mModel: (env.CLOUDFLARE_M2M_MODEL || '@cf/meta/m2m100-1.2b').trim(),
      dailyCharBudget: parseDailyCharBudget(env.CLOUDFLARE_DAILY_CHAR_BUDGET, 1500000)
    },
    libreTranslate: {
      url: libreTranslateUrl,
      apiKey: cleanSecret(env.LIBRETRANSLATE_API_KEY)
    }
  };
}
