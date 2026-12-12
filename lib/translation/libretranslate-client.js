import { TranslationProvider } from './provider-interface.js';
import { splitTextIntoUtf8Segments } from './segmenter.js';

export const LIBRE_HARD_MAX_BYTES = 4000;
export const LIBRE_SAFE_MAX_BYTES = 1800;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Optional self-hosted LibreTranslate adapter (no billing / unlimited locally).
 */
export class LibreTranslateTranslator extends TranslationProvider {
  constructor({
    baseUrl = 'http://127.0.0.1:5000',
    apiKey = null,
    maxBytesPerRequest = LIBRE_SAFE_MAX_BYTES,
    timeoutMs = 30000,
    maxRetries = 2,
    retryBaseDelayMs = 500,
    fetchImpl = globalThis.fetch
  } = {}) {
    super({
      name: 'libretranslate',
      version: 'libre-v1',
      maxBytesPerRequest: Math.min(maxBytesPerRequest, LIBRE_HARD_MAX_BYTES),
      dailyCharLimit: Infinity
    });

    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey || null;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.fetchImpl = fetchImpl;
  }

  getSourceArg(langRecord) {
    return typeof langRecord === 'string' ? langRecord : langRecord.code;
  }

  getTargetArg(langRecord) {
    if (typeof langRecord === 'string') return langRecord;
    return langRecord.code === 'fil' ? 'tl' : langRecord.code;
  }

  async _requestChunk(chunk, sourceCode, targetCode) {
    const body = { q: chunk, source: sourceCode, target: targetCode, format: 'text' };
    if (this.apiKey) body.api_key = this.apiKey;

    let lastError = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchImpl(`${this.baseUrl}/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        clearTimeout(timer);

        if (res.status >= 500) {
          throw new Error(`Transient LibreTranslate HTTP ${res.status}`);
        }
        if (!res.ok) {
          const err = new Error(`LibreTranslate HTTP ${res.status}`);
          err.nonRetryable = true;
          err.httpStatus = res.status;
          if (res.status === 401 || res.status === 403) err.isAuthError = true;
          throw err;
        }

        const payload = await res.json();
        const translatedText = payload?.translatedText;
        if (typeof translatedText !== 'string' || translatedText.trim() === '') {
          throw new Error('LibreTranslate returned empty translation');
        }
        return translatedText;
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        if (err.nonRetryable || attempt >= this.maxRetries) break;
        await sleep(this.retryBaseDelayMs * Math.pow(2, attempt));
      }
    }

    throw lastError || new Error('LibreTranslate request failed');
  }

  async preflight(sourceLang, targetLang) {
    const startedAt = Date.now();
    try {
      const translatedText = await this._requestChunk('Hello', String(sourceLang), String(targetLang));
      return {
        ok: true,
        provider: this.name,
        baseUrl: this.baseUrl,
        latencyMs: Date.now() - startedAt,
        sampleTranslation: translatedText
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        baseUrl: this.baseUrl,
        latencyMs: Date.now() - startedAt,
        error: err.message,
        httpStatus: err.httpStatus || null,
        isAuthError: Boolean(err.isAuthError),
        isQuotaExhausted: false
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
    const chunks = splitTextIntoUtf8Segments(core, this.maxBytesPerRequest, LIBRE_HARD_MAX_BYTES);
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
        const translated = await this._requestChunk(chunkCore, String(sourceLang), String(targetLang));
        charsUsed += chunkCore.length;
        translatedChunks.push(`${chunkLeading}${translated.trim()}${chunkTrailing}`);
      } catch (err) {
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
