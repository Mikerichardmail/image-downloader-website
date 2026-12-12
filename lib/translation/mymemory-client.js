import { TranslationProvider } from './provider-interface.js';
import {
  DEFAULT_SAFE_MAX_BYTES,
  MYMEMORY_HARD_MAX_BYTES,
  splitTextIntoUtf8Segments,
  utf8ByteLength
} from './segmenter.js';

export class QuotaExhaustedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'QuotaExhaustedError';
    this.isQuotaExhausted = true;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isQuotaWarningText(str) {
  if (!str || typeof str !== 'string') return false;
  const upper = str.toUpperCase();
  return (
    upper.includes('MYMEMORY WARNING') ||
    upper.includes('ALL AVAILABLE FREE TRANSLATIONS') ||
    upper.includes('QUOTA')
  );
}

export class MyMemoryTranslator extends TranslationProvider {
  constructor({
    apiBase = 'https://api.mymemory.translated.net',
    contactEmail = null,
    maxBytesPerRequest = DEFAULT_SAFE_MAX_BYTES,
    timeoutMs = 15000,
    maxRetries = 2,
    retryBaseDelayMs = 500,
    fetchImpl = globalThis.fetch,
    logger = console
  } = {}) {
    const dailyCharLimit = contactEmail ? 50000 : 5000;
    super({
      name: 'mymemory',
      version: 'mymemory-v1',
      maxBytesPerRequest: Math.min(maxBytesPerRequest, MYMEMORY_HARD_MAX_BYTES),
      dailyCharLimit
    });

    this.apiBase = apiBase.replace(/\/+$/, '');
    this.contactEmail = contactEmail || null;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.retryBaseDelayMs = retryBaseDelayMs;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
  }

  /**
   * Build GET URL for a single segment already verified <= 500 UTF-8 bytes.
   */
  buildRequestUrl(segment, sourceLang, targetLang) {
    const byteLen = utf8ByteLength(segment);
    if (byteLen > MYMEMORY_HARD_MAX_BYTES) {
      throw new RangeError(`Segment exceeds MyMemory ${MYMEMORY_HARD_MAX_BYTES}-byte limit (${byteLen} bytes)`);
    }

    const params = new URLSearchParams();
    params.set('q', segment);
    params.set('langpair', `${sourceLang}|${targetLang}`);
    if (this.contactEmail) {
      params.set('de', this.contactEmail);
    }

    return `${this.apiBase}/get?${params.toString()}`;
  }

  async _requestSingleSegment(segment, sourceLang, targetLang) {
    const url = this.buildRequestUrl(segment, sourceLang, targetLang);
    let lastError = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal
        });
        clearTimeout(timer);

        if (res.status === 429) {
          throw new QuotaExhaustedError(`MyMemory rate/quota limit reached (HTTP 429)`);
        }

        if (res.status >= 500) {
          throw new Error(`Transient MyMemory HTTP ${res.status}`);
        }

        if (!res.ok) {
          const err = new Error(`MyMemory HTTP ${res.status}`);
          err.nonRetryable = true;
          err.httpStatus = res.status;
          if (res.status === 401 || res.status === 403) err.isAuthError = true;
          throw err;
        }

        const payload = await res.json();
        const status = Number(payload.responseStatus);
        let translatedText = payload.responseData?.translatedText;
        let match = payload.responseData?.match ?? null;
        const quotaFinished = Boolean(payload.quotaFinished);

        if (
          quotaFinished ||
          status === 429 ||
          isQuotaWarningText(payload.responseDetails) ||
          isQuotaWarningText(translatedText)
        ) {
          throw new QuotaExhaustedError(
            payload.responseDetails || 'MyMemory daily free translation quota exhausted'
          );
        }

        // Guard against poisoned public TM rows where responseData.translatedText is empty
        if (status === 200 && (!translatedText || !translatedText.trim()) && Array.isArray(payload.matches)) {
          const validMatches = payload.matches.filter(
            (m) => typeof m?.translation === 'string' && m.translation.trim() !== '' && !isQuotaWarningText(m.translation)
          );
          const mtMatch = validMatches.find((m) => m['created-by'] === 'MT!');
          const chosen = mtMatch || validMatches[0];
          if (chosen) {
            translatedText = chosen.translation;
            match = chosen.match ?? match;
          }
        }

        if (status !== 200 || typeof translatedText !== 'string' || translatedText.trim() === '') {
          const err = new Error(
            `MyMemory returned status ${status}: ${payload.responseDetails || 'empty translation'}`
          );
          if (status >= 400 && status < 500) err.nonRetryable = true;
          throw err;
        }

        return {
          translatedText,
          match,
          quotaFinished
        };
      } catch (err) {
        clearTimeout(timer);
        if (err.isQuotaExhausted) {
          throw err;
        }
        lastError = err;
        if (err.nonRetryable || attempt >= this.maxRetries) {
          break;
        }
        const delay = this.retryBaseDelayMs * Math.pow(2, attempt);
        await sleep(delay);
      }
    }

    throw lastError || new Error('MyMemory request failed');
  }

  async preflight(sourceLang, targetLang) {
    const startedAt = Date.now();
    try {
      const res = await this._requestSingleSegment('Hello', sourceLang, targetLang);
      return {
        ok: true,
        provider: this.name,
        mode: this.contactEmail ? 'contact-email' : 'anonymous',
        latencyMs: Date.now() - startedAt,
        sampleTranslation: res.translatedText
      };
    } catch (err) {
      return {
        ok: false,
        provider: this.name,
        mode: this.contactEmail ? 'contact-email' : 'anonymous',
        latencyMs: Date.now() - startedAt,
        error: err.message,
        httpStatus: err.httpStatus || null,
        isAuthError: Boolean(err.isAuthError),
        isQuotaExhausted: Boolean(err.isQuotaExhausted)
      };
    }
  }

  /**
   * Translate arbitrary text by splitting into safe UTF-8 segments <= maxBytesPerRequest.
   * Preserves original segment text if a segment fails rather than returning blank text.
   */
  async translateSegment(text, sourceLang, targetLang) {
    if (!text || !text.trim()) {
      return { ok: true, translatedText: text, match: 1, charsUsed: 0, failedSegments: 0 };
    }

    const leadingWs = text.match(/^\s*/)?.[0] || '';
    const trailingWs = text.match(/\s*$/)?.[0] || '';
    const core = text.trim();

    const chunks = splitTextIntoUtf8Segments(core, this.maxBytesPerRequest);
    const translatedChunks = [];
    const matches = [];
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
        const res = await this._requestSingleSegment(chunkCore, sourceLang, targetLang);
        charsUsed += chunkCore.length;
        if (typeof res.match === 'number') matches.push(res.match);
        translatedChunks.push(`${chunkLeading}${res.translatedText.trim()}${chunkTrailing}`);
      } catch (err) {
        if (err.isQuotaExhausted) {
          throw err;
        }
        if (err.isAuthError) isAuthError = true;
        failedSegments += 1;
        lastErrorMessage = err.message;
        // Preserve original text on segment failure — never publish blank string
        translatedChunks.push(chunk);
      }
    }

    const avgMatch =
      matches.length > 0 ? Number((matches.reduce((a, b) => a + b, 0) / matches.length).toFixed(3)) : null;

    return {
      ok: failedSegments === 0,
      failed: failedSegments > 0,
      isAuthError,
      error: lastErrorMessage,
      translatedText: `${leadingWs}${translatedChunks.join('')}${trailingWs}`,
      match: avgMatch,
      charsUsed,
      segmentsCount: chunks.length,
      failedSegments
    };
  }
}
