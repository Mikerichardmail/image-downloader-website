/**
 * Provider interface contract so additional translation providers can be added
 * without changing routing, cache, or sitemap logic.
 */
export class TranslationProvider {
  constructor({ name, version = 'v1', maxBytesPerRequest = 450, dailyCharLimit = 5000 }) {
    this.name = name;
    this.version = version;
    this.maxBytesPerRequest = maxBytesPerRequest;
    this.dailyCharLimit = dailyCharLimit;
  }

  getSourceArg(langRecord) {
    return typeof langRecord === 'string' ? langRecord : langRecord.myMemoryCode || langRecord.code;
  }

  getTargetArg(langRecord) {
    return typeof langRecord === 'string' ? langRecord : langRecord.myMemoryCode || langRecord.code;
  }

  // eslint-disable-next-line no-unused-vars
  async preflight(sourceLang, targetLang) {
    return { ok: true, provider: this.name, detail: 'ok' };
  }

  // eslint-disable-next-line no-unused-vars
  async translateSegment(text, sourceLang, targetLang) {
    throw new Error('translateSegment() must be implemented by provider subclass');
  }
}
