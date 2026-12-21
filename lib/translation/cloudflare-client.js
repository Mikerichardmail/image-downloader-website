import { TranslationProvider } from './provider-interface.js';
import { QuotaExhaustedError } from './mymemory-client.js';
import { splitTextIntoUtf8Segments } from './segmenter.js';

export const CLOUDFLARE_HARD_MAX_BYTES = 4000;
export const CLOUDFLARE_SAFE_MAX_BYTES = 1800;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientCapacityError(payload) {
  const msgs = (payload?.errors || []).map((e) => `${e.code || ''} ${e.message || ''}`).join(' ').toLowerCase();
  return msgs.includes('capacity temporarily exceeded') || msgs.includes('please try again') || msgs.includes('overloaded');
}

function formatCloudflareError(status, payload) {
  const errs = payload?.errors || [];
  if (errs.length > 0) {
    const details = errs.map((e) => (e.code ? `[code ${e.code}] ${e.message || ''}` : e.message || '')).filter(Boolean);
    if (details.length > 0) {
      return `Cloudflare AI HTTP ${status}: ${details.join('; ')}`;
    }
  }
  return `Cloudflare AI HTTP ${status}`;
}

function isCloudflareAuthError(status, payload) {
  if (status === 401 || status === 403) return true;
  const errs = payload?.errors || [];
  return errs.some((e) => {
    const code = Number(e?.code);
    const msg = String(e?.message || '').toLowerCase();
    return code === 10000 || code === 9109 || msg.includes('authentication') || msg.includes('unauthorized') || msg.includes('permission');
  });
}

function isCloudflareQuotaError(status, payload) {
  if (isTransientCapacityError(payload)) return false;
  const msgs = (payload?.errors || []).map((e) => `${e.code || ''} ${e.message || ''}`).join(' ').toLowerCase();
  if (
    msgs.includes('daily') ||
    msgs.includes('neuron') ||
    msgs.includes('free tier limit') ||
    msgs.includes('quota exceeded') ||
    msgs.includes('allocation')
  ) {
    return true;
  }
  return status === 429;
}

/**
 * Cloudflare Workers AI translation adapter.
 * Uses @cf/ai4bharat/indictrans2-en-indic-1B for Indic languages and
 * @cf/meta/m2m100-1.2b for all other languages.
 * Runs only in CLI/CI using CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN.
 */
export class CloudflareWorkersAiTranslator extends TranslationProvider {
  constructor({
    accountId = null,
    apiToken = null,
    indicModel = '@cf/ai4bharat/indictrans2-en-indic-1B',
    m2mModel = '@cf/meta/m2m100-1.2b',
    dailyCharBudget = 1500000,
    maxBytesPerRequest = CLOUDFLARE_SAFE_MAX_BYTES,
    timeoutMs = 30000,
    maxRetries = 3,
    retryBaseDelayMs = 1200,
    fetchImpl = globalThis.fetch
  } = {}) {
    super({
      name: 'cloudflare',
      version: 'cf-ai-v1',
      maxBytesPerRequest: Math.min(maxBytesPerRequest, CLOUDFLARE_HARD_MAX_BYTES),
      dailyCharLimit: dailyCharBudget
    });

    this.accountId = accountId || null;
    this.apiToken = apiToken || null;
    this.indicModel = indicModel;
    this.m2mModel = m2mModel;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.fetchImpl = fetchImpl;
  }

  getSourceArg(langRecord) {
    return typeof langRecord === 'string' ? langRecord : langRecord.cfM2mCode || langRecord.code;
  }

  getTargetArg(langRecord) {
    if (typeof langRecord === 'string') return langRecord;
    if (langRecord.cfIndicCode) {
      return { model: this.indicModel, isIndic: true, targetCode: langRecord.cfIndicCode };
    }
    return { model: this.m2mModel, isIndic: false, targetCode: langRecord.cfM2mCode || langRecord.code };
  }

  _resolveTargetConfig(sourceLang, targetLang) {
    if (targetLang && typeof targetLang === 'object' && targetLang.model) {
      return targetLang;
    }
    const targetStr = String(targetLang || '');
    if (targetStr.includes('_')) {
      return { model: this.indicModel, isIndic: true, targetCode: targetStr };
    }
    return { model: this.m2mModel, isIndic: false, sourceCode: String(sourceLang || 'en'), targetCode: targetStr };
  }

  async _requestChunk(chunk, sourceLang, targetCfg) {
    if (!this.accountId || !this.apiToken) {
      const err = new Error('Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN');
      err.nonRetryable = true;
      err.isAuthError = true;
      throw err;
    }

    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/run/${targetCfg.model}`;
    const body = targetCfg.isIndic
      ? { text: chunk, target_language: targetCfg.targetCode }
      : { text: chunk, source_lang: targetCfg.sourceCode || String(sourceLang || 'en'), target_lang: targetCfg.targetCode };

    let lastError = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        clearTimeout(timer);

        let payload = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }

        if (isCloudflareQuotaError(res.status, payload)) {
          const msg = payload?.errors?.[0]?.message || `Cloudflare Workers AI quota/rate limit reached (HTTP ${res.status})`;
          throw new QuotaExhaustedError(msg);
        }

        if (isTransientCapacityError(payload) || res.status === 429 || res.status >= 500) {
          const msg = payload?.errors?.[0]?.message || `Transient Cloudflare AI HTTP ${res.status}`;
          throw new Error(msg);
        }

        if (!res.ok || payload?.success === false) {
          const msg = formatCloudflareError(res.status, payload);
          const err = new Error(msg);
          err.httpStatus = res.status;
          if (isCloudflareAuthError(res.status, payload)) {
            err.isAuthError = true;
            err.nonRetryable = true;
          } else if (res.status >= 400 && res.status < 500) {
            err.nonRetryable = true;
          }
          throw err;
        }

        const translatedText =
          payload?.result?.translated_text ??
          (Array.isArray(payload?.result?.translations) ? payload.result.translations[0] : null);
        if (typeof translatedText !== 'string' || translatedText.trim() === '') {
          throw new Error('Cloudflare AI returned empty translation');
        }

        return translatedText;
      } catch (err) {
        clearTimeout(timer);
        if (err.isQuotaExhausted) throw err;
        lastError = err;
        if (err.nonRetryable || attempt >= this.maxRetries) break;
        await sleep(this.retryBaseDelayMs * Math.pow(2, attempt));
      }
    }

    throw lastError || new Error('Cloudflare Workers AI request failed');
  }

  async preflight(sourceLang, targetLang) {
    const startedAt = Date.now();
    const targetCfg = this._resolveTargetConfig(sourceLang, targetLang);
    try {
      const translatedText = await this._requestChunk('Hello', sourceLang, targetCfg);
      return {
        ok: true,
        provider: this.name,
        model: targetCfg.model,
        latencyMs: Date.now() - startedAt,
        sampleTranslation: translatedText
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        model: targetCfg.model,
        latencyMs: Date.now() - startedAt,
        error: err.message,
        httpStatus: err.httpStatus || null,
        isAuthError: Boolean(err.isAuthError),
        isQuotaExhausted: Boolean(err.isQuotaExhausted)
      };
    }
  }

  async translateSegment(text, sourceLang, targetLang) {
    if (!text || !text.trim()) {
      return { ok: true, translatedText: text, match: null, charsUsed: 0, failedSegments: 0 };
    }

    const leadingWs = text.match(/^\s*/)?.[0] || '';
    const trailingWs = text.match(/\s*$/)?.[0] || '';
    const core = text.trim();
    const targetCfg = this._resolveTargetConfig(sourceLang, targetLang);

    const chunks = splitTextIntoUtf8Segments(core, this.maxBytesPerRequest, CLOUDFLARE_HARD_MAX_BYTES);
    const translatedChunks = [];
    let charsUsed = 0;
    let failedSegments = 0;
    let lastErrorMessage = null;
    let isAuthError = false;

    for (const chunk of chunks) {
      const chunkLeading = chunk.match(/^\s*/)?.[0] || '';
      const chunkTrailing = chunk.match(/\s*$/)?.[0] || '';
      const chunkCore = chunk.trim();
      if (!chunkCore) {
        translatedChunks.push(chunk);
        continue;
      }

      try {
        const translated = await this._requestChunk(chunkCore, sourceLang, targetCfg);
        charsUsed += chunkCore.length;
        translatedChunks.push(`${chunkLeading}${translated.trim()}${chunkTrailing}`);
      } catch (err) {
        if (err.isQuotaExhausted) throw err;
        if (err.isAuthError) isAuthError = true;
        failedSegments += 1;
        lastErrorMessage = err.message;
        translatedChunks.push(chunk);
      }
    }

    return {
      ok: failedSegments === 0,
      failed: failedSegments > 0,
      isAuthError,
      error: lastErrorMessage,
      translatedText: `${leadingWs}${translatedChunks.join('')}${trailingWs}`,
      match: null,
      charsUsed,
      segmentsCount: chunks.length,
      failedSegments
    };
  }
}
