import { loadEnvFile } from '../translation/env.js';

export const DATAFORSEO_LIVE_BASE = 'https://api.dataforseo.com';
export const DATAFORSEO_SANDBOX_BASE = 'https://sandbox.dataforseo.com';
export const DEFAULT_DOMAIN = 'imagedownloader.org';

const PLACEHOLDER_CREDS = new Set([
  'your-dataforseo-login',
  'your-dataforseo-password',
  'your-email@example.com'
]);

function cleanCredential(raw) {
  const value = (raw || '').trim();
  if (!value || PLACEHOLDER_CREDS.has(value.toLowerCase())) return null;
  return value;
}

export function normalizeDomainTarget(input = DEFAULT_DOMAIN) {
  return String(input)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0];
}

export function getDataForSeoConfig(rootDir = process.cwd(), env = process.env) {
  loadEnvFile(rootDir);

  const login = cleanCredential(env.DATAFORSEO_LOGIN);
  const password = cleanCredential(env.DATAFORSEO_PASSWORD);
  const useSandbox = String(env.DATAFORSEO_USE_SANDBOX || 'false').trim().toLowerCase() === 'true';
  const locationCode = Number(env.DATAFORSEO_LOCATION_CODE) || 2840;
  const languageCode = (env.DATAFORSEO_LANGUAGE_CODE || 'en').trim() || 'en';

  return {
    login,
    password,
    configured: Boolean(login && password),
    useSandbox,
    baseUrl: useSandbox ? DATAFORSEO_SANDBOX_BASE : DATAFORSEO_LIVE_BASE,
    locationCode,
    languageCode
  };
}

export class DataForSeoError extends Error {
  constructor(message, { statusCode = null, apiCode = null, endpoint = null } = {}) {
    super(message);
    this.name = 'DataForSeoError';
    this.statusCode = statusCode;
    this.apiCode = apiCode;
    this.endpoint = endpoint;
  }
}

export class DataForSeoClient {
  constructor({
    login,
    password,
    baseUrl = DATAFORSEO_LIVE_BASE,
    locationCode = 2840,
    languageCode = 'en',
    fetchImpl = fetch
  } = {}) {
    this.login = cleanCredential(login);
    this.password = cleanCredential(password);
    this.baseUrl = String(baseUrl || DATAFORSEO_LIVE_BASE).replace(/\/+$/, '');
    this.locationCode = Number(locationCode) || 2840;
    this.languageCode = languageCode || 'en';
    this.fetchImpl = fetchImpl;
  }

  static fromEnv(rootDir = process.cwd(), env = process.env, overrides = {}) {
    const cfg = getDataForSeoConfig(rootDir, env);
    const useSandbox =
      overrides.useSandbox !== undefined ? Boolean(overrides.useSandbox) : cfg.useSandbox;
    return new DataForSeoClient({
      login: overrides.login ?? cfg.login,
      password: overrides.password ?? cfg.password,
      baseUrl: overrides.baseUrl ?? (useSandbox ? DATAFORSEO_SANDBOX_BASE : DATAFORSEO_LIVE_BASE),
      locationCode: overrides.locationCode ?? cfg.locationCode,
      languageCode: overrides.languageCode ?? cfg.languageCode,
      fetchImpl: overrides.fetchImpl ?? fetch
    });
  }

  assertConfigured() {
    if (!this.login || !this.password) {
      throw new DataForSeoError(
        'Missing DataForSEO credentials. Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in .env (see .env.example).'
      );
    }
  }

  getAuthHeader() {
    this.assertConfigured();
    const token = Buffer.from(`${this.login}:${this.password}`, 'utf8').toString('base64');
    return `Basic ${token}`;
  }

  async request(method, endpointPath, body = null) {
    const url = `${this.baseUrl}${endpointPath}`;
    const headers = {
      Authorization: this.getAuthHeader(),
      'Content-Type': 'application/json'
    };

    const res = await this.fetchImpl(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new DataForSeoError(
        data?.status_message || `HTTP ${res.status} calling ${endpointPath}`,
        { statusCode: res.status, apiCode: data?.status_code ?? null, endpoint: endpointPath }
      );
    }

    if (!data || data.status_code !== 20000) {
      throw new DataForSeoError(
        data?.status_message || `DataForSEO API error on ${endpointPath}`,
        { statusCode: res.status, apiCode: data?.status_code ?? null, endpoint: endpointPath }
      );
    }

    const task = Array.isArray(data.tasks) ? data.tasks[0] : null;
    if (task && task.status_code !== 20000) {
      throw new DataForSeoError(
        task.status_message || `DataForSEO task failed on ${endpointPath}`,
        { statusCode: res.status, apiCode: task.status_code, endpoint: endpointPath }
      );
    }

    return {
      cost: data.cost ?? task?.cost ?? 0,
      time: data.time ?? null,
      task,
      result: task?.result ?? []
    };
  }

  async getUserData() {
    return this.request('GET', '/v3/appendix/user_data');
  }

  async getDomainOverview({
    target = DEFAULT_DOMAIN,
    locationCode = this.locationCode,
    languageCode = this.languageCode
  } = {}) {
    return this.request('POST', '/v3/dataforseo_labs/google/domain_rank_overview/live', [
      {
        target: normalizeDomainTarget(target),
        location_code: Number(locationCode) || this.locationCode,
        language_code: languageCode || this.languageCode
      }
    ]);
  }

  async getRankedKeywords({
    target = DEFAULT_DOMAIN,
    locationCode = this.locationCode,
    languageCode = this.languageCode,
    limit = 50
  } = {}) {
    return this.request('POST', '/v3/dataforseo_labs/google/ranked_keywords/live', [
      {
        target: normalizeDomainTarget(target),
        location_code: Number(locationCode) || this.locationCode,
        language_code: languageCode || this.languageCode,
        limit: Number(limit) || 50
      }
    ]);
  }

  async getBacklinksSummary({ target = DEFAULT_DOMAIN, includeSubdomains = true } = {}) {
    return this.request('POST', '/v3/backlinks/summary/live', [
      {
        target: normalizeDomainTarget(target),
        include_subdomains: Boolean(includeSubdomains),
        internal_list_limit: 10,
        backlinks_status_type: 'all'
      }
    ]);
  }

  async auditPageInstant({
    url = `https://${DEFAULT_DOMAIN}/`,
    enableJavascript = true,
    loadResources = true
  } = {}) {
    return this.request('POST', '/v3/on_page/instant_pages', [
      {
        url,
        enable_javascript: Boolean(enableJavascript),
        load_resources: Boolean(loadResources)
      }
    ]);
  }

  async getKeywordIdeas({
    keywords = [],
    locationCode = this.locationCode,
    languageCode = this.languageCode,
    limit = 50
  } = {}) {
    return this.request('POST', '/v3/dataforseo_labs/google/keyword_ideas/live', [
      {
        keywords,
        location_code: Number(locationCode) || this.locationCode,
        language_code: languageCode || this.languageCode,
        limit: Number(limit) || 50
      }
    ]);
  }

  async getSearchVolume({
    keywords = [],
    locationCode = this.locationCode,
    languageCode = this.languageCode
  } = {}) {
    return this.request('POST', '/v3/keywords_data/google_ads/search_volume/live', [
      {
        keywords,
        location_code: Number(locationCode) || this.locationCode,
        language_code: languageCode || this.languageCode
      }
    ]);
  }
}
