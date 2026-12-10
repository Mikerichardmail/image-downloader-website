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
      dailyCharBudget: Number(env.CLOUDFLARE_DAILY_CHAR_BUDGET) || 400000
    },
    libreTranslate: {
      url: libreTranslateUrl,
      apiKey: cleanSecret(env.LIBRETRANSLATE_API_KEY)
    }
  };
}
