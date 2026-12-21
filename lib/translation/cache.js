import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export function normalizeSourceText(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

export function sha256(input) {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function makeCacheKey({ sourceLanguage, targetLanguage, sourceText, providerVersion = 'mymemory-v1' }) {
  const normalized = normalizeSourceText(sourceText);
  return sha256(`${sourceLanguage}|${targetLanguage}|${normalized}|${providerVersion}`);
}

export class TranslationCache {
  constructor(filePath, data = null) {
    this.filePath = filePath;
    this.data = data || { version: 1, entries: {} };
    if (!this.data.entries) this.data.entries = {};
  }

  static load(rootDir = process.cwd()) {
    const filePath = path.join(rootDir, 'translations', 'cache.json');
    if (!fs.existsSync(filePath)) {
      return new TranslationCache(filePath);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return new TranslationCache(filePath, raw);
  }

  get(params) {
    const key = makeCacheKey(params);
    const entry = this.data.entries[key];
    if (!entry) return null;
    if (entry.status === 'failed') return null;
    return entry;
  }

  set(params, record) {
    const key = makeCacheKey(params);
    const now = new Date().toISOString();
    const existing = this.data.entries[key];
    this.data.entries[key] = {
      key,
      sourceText: params.sourceText,
      translatedText: record.translatedText,
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      provider: record.provider || 'mymemory',
      providerVersion: params.providerVersion || 'mymemory-v1',
      match: record.match ?? null,
      status: record.status || 'needs_review',
      sourceHash: sha256(params.sourceText),
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };
    return this.data.entries[key];
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
  }

  stats() {
    const entries = Object.values(this.data.entries);
    return {
      total: entries.length,
      approved: entries.filter((e) => e.status === 'approved').length,
      needsReview: entries.filter((e) => e.status === 'needs_review').length,
      draft: entries.filter((e) => e.status === 'draft').length,
      failed: entries.filter((e) => e.status === 'failed').length
    };
  }
}

export class QuotaTracker {
  constructor(filePath, { provider = 'mymemory', dailyLimit = 5000, safetyReserve = 250 } = {}) {
    this.filePath = filePath;
    this.provider = provider;
    this.today = new Date().toISOString().slice(0, 10);
    this.dailyLimit = dailyLimit;
    this.safetyReserve = safetyReserve;
    this.rootData = this._loadRootData();
    this.state = this._getOrInitProviderState();
  }

  static load(rootDir = process.cwd(), opts = {}) {
    const filePath = path.join(rootDir, 'translations', 'quota.json');
    return new QuotaTracker(filePath, opts);
  }

  _defaultProviderState() {
    return {
      date: this.today,
      usedChars: 0,
      requestsCount: 0,
      dailyLimit: this.dailyLimit,
      safetyReserve: this.safetyReserve,
      quotaExhausted: false,
      exhaustedReason: null,
      updatedAt: new Date().toISOString()
    };
  }

  _loadRootData() {
    if (!fs.existsSync(this.filePath)) {
      return { providers: {} };
    }
    const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (parsed.providers && typeof parsed.providers === 'object') {
      return parsed;
    }
    // Migrate legacy single-provider quota.json smoothly under mymemory
    const migrated = { providers: {} };
    if (parsed.date) {
      migrated.providers.mymemory = parsed;
    }
    return migrated;
  }

  _getOrInitProviderState() {
    const existing = this.rootData.providers[this.provider];
    if (existing && existing.date === this.today) {
      const nextState = {
        ...existing,
        dailyLimit: this.dailyLimit,
        safetyReserve: this.safetyReserve
      };
      // If quotaExhausted came only from a lower local soft-cap and the budget was raised,
      // allow resuming cleanly; real upstream HTTP 429 / Neuron limits stay exhausted for today.
      const usableNow = Number.isFinite(this.dailyLimit) ? Math.max(0, this.dailyLimit - this.safetyReserve) : Infinity;
      if (
        nextState.quotaExhausted &&
        nextState.exhaustedReason === 'Daily character limit / safety reserve reached' &&
        usableNow > (nextState.usedChars || 0)
      ) {
        nextState.quotaExhausted = false;
        nextState.exhaustedReason = null;
      }
      return nextState;
    }
    return this._defaultProviderState();
  }

  getRemaining() {
    if (!Number.isFinite(this.dailyLimit)) return Infinity;
    if (this.state.quotaExhausted) return 0;
    const usable = Math.max(0, this.dailyLimit - this.safetyReserve);
    return Math.max(0, usable - this.state.usedChars);
  }

  canSpend(chars) {
    if (this.state.quotaExhausted) return false;
    if (!Number.isFinite(this.dailyLimit)) return true;
    return this.getRemaining() >= chars;
  }

  recordUsage(chars) {
    this.state.usedChars += chars;
    this.state.requestsCount += 1;
    this.state.updatedAt = new Date().toISOString();
  }

  markExhausted(reason = 'Daily quota exhausted') {
    this.state.quotaExhausted = true;
    this.state.exhaustedReason = reason;
    this.state.updatedAt = new Date().toISOString();
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    this.rootData.providers[this.provider] = this.state;
    fs.writeFileSync(this.filePath, JSON.stringify(this.rootData, null, 2) + '\n', 'utf8');
  }
}
