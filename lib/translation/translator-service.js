import fs from 'fs';
import path from 'path';
import { TranslationCache, QuotaTracker, normalizeSourceText, sha256 } from './cache.js';
import { getTranslationEnvConfig } from './env.js';
import {
  extractUrlsAndEmails,
  isNonTranslatableSegment,
  loadGlossary,
  protectTokens,
  restoreTokens
} from './glossary.js';
import {
  extractTranslatableSegments,
  injectNavigationAndAlternates,
  renderLocalizedHtml
} from './html-processor.js';
import { LanguageRegistry } from './language-registry.js';
import { CloudflareWorkersAiTranslator } from './cloudflare-client.js';
import { LibreTranslateTranslator } from './libretranslate-client.js';
import { MyMemoryTranslator, QuotaExhaustedError } from './mymemory-client.js';
import {
  discoverSourceRoutes,
  getLocalizedFilePath,
  getLocalizedRoutePath,
  getPublishedRoutesInventory,
  loadLanguagePageRecords,
  routePathToKey,
  toAbsoluteUrl
} from './route-inventory.js';
import { generateMultilingualSitemap } from './sitemap.js';
import { validatePageRecord, validateRenderedHtml } from './validation.js';

function getPageRecordPath(rootDir, langCode, routePath) {
  const key = routePathToKey(routePath);
  return path.join(rootDir, 'translations', 'pages', langCode, `${key}.json`);
}

function getCheckpointPath(rootDir, langCode) {
  return path.join(rootDir, 'translations', 'state', `${langCode}.json`);
}

function loadCheckpoint(rootDir, langCode) {
  const cpPath = getCheckpointPath(rootDir, langCode);
  if (!fs.existsSync(cpPath)) {
    return { lang: langCode, status: 'idle', completedRoutes: [], awaitingQuotaRoutes: [], failedRoutes: [], updatedAt: null };
  }
  return JSON.parse(fs.readFileSync(cpPath, 'utf8'));
}

function saveCheckpoint(rootDir, langCode, state) {
  const cpPath = getCheckpointPath(rootDir, langCode);
  fs.mkdirSync(path.dirname(cpPath), { recursive: true });
  fs.writeFileSync(cpPath, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
}

export function getMissingTranslationsPath(rootDir = process.cwd()) {
  return path.join(rootDir, 'translations', 'missing-translations.json');
}

export function loadMissingTranslations(rootDir = process.cwd()) {
  const filePath = getMissingTranslationsPath(rootDir);
  if (!fs.existsSync(filePath)) {
    return { version: 1, updatedAt: null, items: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return {
      version: 1,
      updatedAt: parsed.updatedAt || null,
      items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {}
    };
  } catch {
    return { version: 1, updatedAt: null, items: {} };
  }
}

export function saveMissingTranslations(rootDir = process.cwd(), data) {
  const filePath = getMissingTranslationsPath(rootDir);
  const nextBody = { version: 1, items: data?.items || {} };
  if (fs.existsSync(filePath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (JSON.stringify(prev.items || {}) === JSON.stringify(nextBody.items)) {
        return { version: 1, updatedAt: prev.updatedAt || null, items: prev.items || {} };
      }
    } catch {
      // Rewrite if unreadable
    }
  }
  const payload = { version: 1, updatedAt: new Date().toISOString(), items: nextBody.items };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return payload;
}

export function recordMissingTranslation(
  rootDir,
  {
    routePath,
    sourceFile,
    languageCode,
    languageName,
    failedSection = null,
    errorReason = null,
    status = 'failed',
    attempts = null,
    lastAttempt = new Date().toISOString()
  }
) {
  const data = loadMissingTranslations(rootDir);
  const key = `${languageCode}:${routePath}`;
  const prev = data.items[key];
  const resolvedAttempts =
    attempts !== null && Number.isFinite(Number(attempts))
      ? Number(attempts)
      : status === 'failed'
        ? Number(prev?.attempts || 0) + 1
        : Number(prev?.attempts || 0);
  const resolvedSection = failedSection ?? (status === 'awaiting_quota' ? prev?.failedSection || null : null);
  const resolvedError =
    status === 'awaiting_quota' && prev?.failedSection && prev?.errorReason && !String(errorReason || '').includes(prev.errorReason)
      ? `${errorReason || 'Daily limit reached'} (previous failure on ${prev.failedSection}: ${prev.errorReason})`
      : errorReason;

  data.items[key] = {
    routePath,
    sourceFile,
    languageCode,
    languageName,
    failedSection: resolvedSection,
    errorReason: resolvedError,
    status,
    attempts: resolvedAttempts,
    lastAttempt
  };
  return saveMissingTranslations(rootDir, data);
}

export function syncMissingTranslationsState(rootDir = process.cwd(), registryArg = null, sourceRoutesArg = null) {
  const registry = registryArg || LanguageRegistry.load(rootDir);
  const sourceRoutes = (sourceRoutesArg || discoverSourceRoutes(rootDir)).filter((r) => r.indexable);
  const existingData = loadMissingTranslations(rootDir);
  const nextItems = {};

  for (const lang of registry.getEnabledTargets()) {
    const recs = loadLanguagePageRecords(rootDir, lang.code);
    for (const route of sourceRoutes) {
      const key = `${lang.code}:${route.routePath}`;
      const prev = existingData.items[key];
      const rec = recs.get(route.routePath);
      const outPath = path.join(rootDir, getLocalizedFilePath(route.sourceFile, lang.code));

      if (
        rec &&
        rec.published === true &&
        rec.status !== 'failed' &&
        rec.status !== 'awaiting_quota' &&
        rec.status !== 'draft' &&
        fs.existsSync(outPath)
      ) {
        continue;
      }

      if (rec && (rec.status === 'failed' || rec.status === 'awaiting_quota' || rec.status === 'draft')) {
        const firstFailedSeg = Object.values(rec.segments || {}).find((s) => s.status === 'failed');
        const status = rec.status === 'awaiting_quota' ? 'awaiting_quota' : rec.status === 'draft' ? 'pending' : 'failed';
        const attempts = Number(rec.failedAttempts ?? prev?.attempts ?? (status === 'failed' ? 1 : 0));
        const baseError =
          firstFailedSeg?.error ||
          rec.failedError ||
          prev?.errorReason ||
          (status === 'awaiting_quota' ? 'Daily quota reached' : status === 'failed' ? 'Page translation failed' : null);
        nextItems[key] = {
          routePath: route.routePath,
          sourceFile: route.sourceFile,
          languageCode: lang.code,
          languageName: lang.name,
          failedSection: firstFailedSeg?.id || rec.failedSection || prev?.failedSection || null,
          errorReason: baseError,
          status,
          attempts,
          lastAttempt: prev?.lastAttempt || rec.updatedAt || null
        };
      } else {
        nextItems[key] = {
          routePath: route.routePath,
          sourceFile: route.sourceFile,
          languageCode: lang.code,
          languageName: lang.name,
          failedSection: prev?.failedSection || null,
          errorReason: prev?.errorReason || null,
          status: 'pending',
          attempts: Number(prev?.attempts || 0),
          lastAttempt: prev?.lastAttempt || null
        };
      }
    }
  }

  return saveMissingTranslations(rootDir, { items: nextItems });
}

export function buildProviderFromEnv(envCfg) {
  if (envCfg.activeProvider === 'cloudflare') {
    return new CloudflareWorkersAiTranslator({
      accountId: envCfg.cloudflare.accountId,
      apiToken: envCfg.cloudflare.apiToken,
      indicModel: envCfg.cloudflare.indicModel,
      m2mModel: envCfg.cloudflare.m2mModel,
      dailyCharBudget: envCfg.cloudflare.dailyCharBudget
    });
  }
  if (envCfg.activeProvider === 'libretranslate') {
    return new LibreTranslateTranslator({
      baseUrl: envCfg.libreTranslate.url || 'http://127.0.0.1:5000',
      apiKey: envCfg.libreTranslate.apiKey
    });
  }
  return new MyMemoryTranslator({
    apiBase: envCfg.apiBase,
    contactEmail: envCfg.contactEmail
  });
}

export function createTranslatorContext(rootDir = process.cwd(), { providerOverride = null, dailyLimitOverride = null } = {}) {
  const envCfg = getTranslationEnvConfig(rootDir);
  const registry = LanguageRegistry.load(rootDir);
  const glossary = loadGlossary(rootDir);
  const cache = TranslationCache.load(rootDir);
  const provider = providerOverride || buildProviderFromEnv(envCfg);
  const dailyLimit = dailyLimitOverride ?? provider.dailyCharLimit;
  let safetyReserve = 250;
  if (!Number.isFinite(dailyLimit)) {
    safetyReserve = 0;
  } else if (dailyLimit >= 200000) {
    safetyReserve = 5000;
  } else if (dailyLimit >= 50000) {
    safetyReserve = 1000;
  }
  const quota = QuotaTracker.load(rootDir, {
    provider: provider.name || 'mymemory',
    dailyLimit,
    safetyReserve
  });

  return { rootDir, envCfg, registry, glossary, cache, provider, quota };
}

/**
 * Dry-run analysis for translating one language or a single page.
 */
export function dryRunLanguage(rootDir = process.cwd(), targetLangCode, { pageRoute = null } = {}) {
  const ctx = createTranslatorContext(rootDir);
  const lang = ctx.registry.get(targetLangCode);
  if (!lang) throw new Error(`Unknown language "${targetLangCode}"`);
  if (lang.source) throw new Error(`"${targetLangCode}" is the source language`);

  const sourceLang = ctx.registry.getSource();
  const routes = discoverSourceRoutes(rootDir);
  const existingRecords = loadLanguagePageRecords(rootDir, targetLangCode);

  const eligible = [];
  const excluded = [];
  let totalSegments = 0;
  let cacheHits = 0;
  let uncachedChars = 0;

  for (const route of routes) {
    if (!route.indexable) {
      excluded.push({ routePath: route.routePath, reason: 'noindex/404' });
      continue;
    }
    if (pageRoute && route.routePath !== pageRoute) continue;

    const html = fs.readFileSync(route.absPath, 'utf8');
    const { segments, sourceHash } = extractTranslatableSegments(html);
    const existing = existingRecords.get(route.routePath);

    let pageCacheHits = 0;
    let pageUncachedChars = 0;

    for (const seg of segments) {
      const normalized = normalizeSourceText(seg.text);
      if (isNonTranslatableSegment(normalized, ctx.glossary)) {
        pageCacheHits += 1;
        continue;
      }
      const cached = ctx.cache.get({
        sourceLanguage: sourceLang.code,
        targetLanguage: lang.code,
        sourceText: normalized,
        providerVersion: ctx.provider.version
      });
      if (cached) {
        pageCacheHits += 1;
      } else {
        pageUncachedChars += normalized.length;
      }
    }

    totalSegments += segments.length;
    cacheHits += pageCacheHits;
    uncachedChars += pageUncachedChars;

    eligible.push({
      routePath: route.routePath,
      sourceFile: route.sourceFile,
      segmentsCount: segments.length,
      cacheHits: pageCacheHits,
      uncachedChars: pageUncachedChars,
      upToDate: Boolean(existing && existing.sourceHash === sourceHash && existing.status !== 'failed'),
      currentStatus: existing?.status || 'untranslated'
    });
  }

  return {
    language: lang,
    enabled: lang.enabled,
    eligiblePages: eligible,
    excludedPages: excluded,
    totalSegments,
    cacheHits,
    uncachedChars,
    quotaRemainingToday: ctx.quota.getRemaining(),
    canCompleteToday: ctx.quota.getRemaining() >= uncachedChars
  };
}

async function translateMaskedPiece(ctx, { piece, sourceLang, lang, sourceArg, targetArg, maskUrlsAndEmails = true }) {
  const { maskedText, tokens } = protectTokens(piece, ctx.glossary, lang.code, { maskUrlsAndEmails });
  if (!ctx.quota.canSpend(maskedText.length)) {
    const err = new QuotaExhaustedError('Daily character limit / safety reserve reached');
    throw err;
  }

  const res = await ctx.provider.translateSegment(maskedText, sourceArg, targetArg);
  ctx.quota.recordUsage(res.charsUsed);

  if (!res.ok) {
    return {
      ok: false,
      charsUsed: res.charsUsed,
      error: res.error || 'Segment failed',
      isAuthError: Boolean(res.isAuthError),
      match: res.match ?? null,
      missingTokens: []
    };
  }

  const restored = restoreTokens(res.translatedText, tokens);
  const missingTokens = [...restored.missingTokens];
  if (!maskUrlsAndEmails) {
    for (const rawTok of extractUrlsAndEmails(piece)) {
      if (!restored.text.includes(rawTok) && !missingTokens.includes(rawTok)) {
        missingTokens.push(rawTok);
      }
    }
  }

  return {
    ok: missingTokens.length === 0,
    charsUsed: res.charsUsed,
    translatedCore: restored.text.trim(),
    match: res.match ?? null,
    missingTokens,
    error: missingTokens.length > 0 ? `Missing protected tokens: ${missingTokens.join(', ')}` : null
  };
}

async function translateSegmentWithRecovery(ctx, { core, sourceLang, lang, sourceArg, targetArg }) {
  let totalCharsUsed = 0;
  const primary = await translateMaskedPiece(ctx, {
    piece: core,
    sourceLang,
    lang,
    sourceArg,
    targetArg,
    maskUrlsAndEmails: true
  });
  totalCharsUsed += primary.charsUsed;

  if (primary.ok || primary.missingTokens.length === 0) {
    return { ...primary, charsUsed: totalCharsUsed };
  }

  const sentences = core.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 1) {
    const translatedSentences = [];
    let splitFailed = null;
    for (const sentence of sentences) {
      let pieceRes = await translateMaskedPiece(ctx, {
        piece: sentence,
        sourceLang,
        lang,
        sourceArg,
        targetArg,
        maskUrlsAndEmails: true
      });
      totalCharsUsed += pieceRes.charsUsed;

      if (!pieceRes.ok && pieceRes.missingTokens.length > 0 && extractUrlsAndEmails(sentence).length > 0) {
        pieceRes = await translateMaskedPiece(ctx, {
          piece: sentence,
          sourceLang,
          lang,
          sourceArg,
          targetArg,
          maskUrlsAndEmails: false
        });
        totalCharsUsed += pieceRes.charsUsed;
      }

      if (!pieceRes.ok) {
        splitFailed = pieceRes;
        break;
      }
      translatedSentences.push(pieceRes.translatedCore);
    }

    if (!splitFailed) {
      return {
        ok: true,
        charsUsed: totalCharsUsed,
        translatedCore: translatedSentences.join(' '),
        match: null,
        missingTokens: [],
        error: null
      };
    }
    if (splitFailed.isAuthError) {
      return { ...splitFailed, charsUsed: totalCharsUsed };
    }
  } else if (extractUrlsAndEmails(core).length > 0) {
    const unmasked = await translateMaskedPiece(ctx, {
      piece: core,
      sourceLang,
      lang,
      sourceArg,
      targetArg,
      maskUrlsAndEmails: false
    });
    totalCharsUsed += unmasked.charsUsed;
    if (unmasked.ok || unmasked.isAuthError) {
      return { ...unmasked, charsUsed: totalCharsUsed };
    }
  }

  return { ...primary, charsUsed: totalCharsUsed };
}

/**
 * Translate a single source English page into targetLangCode incrementally.
 * Reuses cache + existing unchanged segment translations and supports safe concurrency.
 */
export async function translateSinglePage(
  ctx,
  { routePath, targetLangCode, concurrency = 1, onSegmentFailure = null, maxConsecutiveFailures = 5 }
) {
  const lang = ctx.registry.get(targetLangCode);
  if (!lang || !lang.enabled || lang.source) {
    throw new Error(`Language "${targetLangCode}" is not an enabled target language`);
  }

  const sourceLang = ctx.registry.getSource();
  const routes = discoverSourceRoutes(ctx.rootDir);
  const route = routes.find((r) => r.routePath === routePath);
  if (!route) throw new Error(`Source route "${routePath}" not found`);
  if (!route.indexable) throw new Error(`Route "${routePath}" is marked noindex and excluded from translation`);

  const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
  const { segments, sourceHash } = extractTranslatableSegments(sourceHtml);

  const recordPath = getPageRecordPath(ctx.rootDir, lang.code, routePath);
  const prevRecord = fs.existsSync(recordPath) ? JSON.parse(fs.readFileSync(recordPath, 'utf8')) : null;
  const now = new Date().toISOString();

  const record = {
    routePath,
    sourceFile: route.sourceFile,
    sourceLanguage: sourceLang.code,
    targetLanguage: lang.code,
    sourceHash,
    status: 'draft',
    humanReviewed: Boolean(prevRecord?.humanReviewed && prevRecord?.sourceHash === sourceHash),
    published: Boolean(prevRecord?.published && prevRecord?.sourceHash === sourceHash),
    lastmod: prevRecord?.lastmod || now.slice(0, 10),
    createdAt: prevRecord?.createdAt || now,
    updatedAt: now,
    segments: {}
  };

  let apiCharsUsed = 0;
  let cacheHits = 0;
  let failedCount = 0;
  let quotaStopped = false;
  let consecutiveFailures = 0;
  let fatalAuthError = null;
  let pageAbortedError = null;
  const failedErrors = [];

  // Build ordered work items while preserving previous segment translations if source text matches
  const pendingItems = [];
  for (const seg of segments) {
    const prevSeg = prevRecord?.segments?.[seg.id];
    if (
      prevSeg &&
      prevSeg.sourceText === seg.text &&
      prevSeg.status !== 'failed' &&
      prevSeg.translatedText
    ) {
      record.segments[seg.id] = prevSeg;
      cacheHits += 1;
      continue;
    }

    const leadingWs = seg.text.match(/^\s*/)?.[0] || '';
    const trailingWs = seg.text.match(/\s*$/)?.[0] || '';
    const core = normalizeSourceText(seg.text);

    if (isNonTranslatableSegment(core, ctx.glossary)) {
      record.segments[seg.id] = {
        id: seg.id,
        kind: seg.kind,
        sourceText: seg.text,
        translatedText: seg.text,
        status: 'approved',
        provider: 'glossary-skip',
        match: 1
      };
      cacheHits += 1;
      continue;
    }

    const cached = ctx.cache.get({
      sourceLanguage: sourceLang.code,
      targetLanguage: lang.code,
      sourceText: core,
      providerVersion: ctx.provider.version
    });

    if (cached) {
      record.segments[seg.id] = {
        id: seg.id,
        kind: seg.kind,
        sourceText: seg.text,
        translatedText: `${leadingWs}${cached.translatedText}${trailingWs}`,
        status: cached.status === 'approved' ? 'approved' : 'needs_review',
        provider: cached.provider,
        match: cached.match
      };
      cacheHits += 1;
      continue;
    }

    pendingItems.push({ seg, leadingWs, trailingWs, core });
  }

  // Bounded worker queue (1-2 for MyMemory, up to 4 for Cloudflare/LibreTranslate)
  const maxConcurrency = ctx.provider?.name === 'cloudflare' || ctx.provider?.name === 'libretranslate' ? 4 : 2;
  const workerCount = Math.max(1, Math.min(Number(concurrency) || 1, maxConcurrency));
  let cursor = 0;

  async function worker() {
    while (cursor < pendingItems.length && !quotaStopped && !fatalAuthError && !pageAbortedError) {
      const idx = cursor++;
      const { seg, leadingWs, trailingWs, core } = pendingItems[idx];

      // Re-check cache in case duplicate string appeared earlier in the same page
      const cached = ctx.cache.get({
        sourceLanguage: sourceLang.code,
        targetLanguage: lang.code,
        sourceText: core,
        providerVersion: ctx.provider.version
      });
      if (cached) {
        record.segments[seg.id] = {
          id: seg.id,
          kind: seg.kind,
          sourceText: seg.text,
          translatedText: `${leadingWs}${cached.translatedText}${trailingWs}`,
          status: cached.status === 'approved' ? 'approved' : 'needs_review',
          provider: cached.provider,
          match: cached.match
        };
        cacheHits += 1;
        continue;
      }

      try {
        const sourceArg =
          typeof ctx.provider.getSourceArg === 'function'
            ? ctx.provider.getSourceArg(sourceLang)
            : sourceLang.myMemoryCode;
        const targetArg =
          typeof ctx.provider.getTargetArg === 'function'
            ? ctx.provider.getTargetArg(lang)
            : lang.myMemoryCode;

        const res = await translateSegmentWithRecovery(ctx, {
          core,
          sourceLang,
          lang,
          sourceArg,
          targetArg
        });
        apiCharsUsed += res.charsUsed;

        if (!res.ok) {
          const errMsg = res.error || 'Segment failed';
          failedCount += 1;
          consecutiveFailures += 1;
          failedErrors.push({ id: seg.id, error: errMsg });
          onSegmentFailure?.({ routePath, segmentId: seg.id, error: errMsg });
          record.segments[seg.id] = {
            id: seg.id,
            kind: seg.kind,
            sourceText: seg.text,
            translatedText: seg.text, // Keep original on failure
            status: 'failed',
            error: errMsg,
            provider: ctx.provider.name,
            match: res.match
          };
          if (res.isAuthError) {
            fatalAuthError = Object.assign(new Error(errMsg), { isAuthError: true });
            break;
          }
          if (consecutiveFailures >= maxConsecutiveFailures && apiCharsUsed === 0) {
            pageAbortedError = `Skipping ${routePath}: ${consecutiveFailures} consecutive segment failures with 0 successes (last error: ${errMsg})`;
            break;
          }
          continue;
        }

        consecutiveFailures = 0;
        const finalCore = res.translatedCore;
        ctx.cache.set(
          {
            sourceLanguage: sourceLang.code,
            targetLanguage: lang.code,
            sourceText: core,
            providerVersion: ctx.provider.version
          },
          {
            translatedText: finalCore,
            provider: ctx.provider.name,
            providerVersion: ctx.provider.version,
            match: res.match,
            status: 'needs_review'
          }
        );

        record.segments[seg.id] = {
          id: seg.id,
          kind: seg.kind,
          sourceText: seg.text,
          translatedText: `${leadingWs}${finalCore}${trailingWs}`,
          status: 'needs_review',
          provider: ctx.provider.name,
          match: res.match
        };
      } catch (err) {
        if (err instanceof QuotaExhaustedError || err.isQuotaExhausted) {
          quotaStopped = true;
          ctx.quota.markExhausted(err.message);
          break;
        }
        failedCount += 1;
        consecutiveFailures += 1;
        failedErrors.push({ id: seg.id, error: err.message });
        onSegmentFailure?.({ routePath, segmentId: seg.id, error: err.message });
        record.segments[seg.id] = {
          id: seg.id,
          kind: seg.kind,
          sourceText: seg.text,
          translatedText: seg.text,
          status: 'failed',
          error: err.message,
          provider: ctx.provider.name
        };
        if (err.isAuthError) {
          fatalAuthError = err;
          break;
        }
        if (consecutiveFailures >= maxConsecutiveFailures && apiCharsUsed === 0) {
          pageAbortedError = `Skipping ${routePath}: ${consecutiveFailures} consecutive segment failures with 0 successes (last error: ${err.message})`;
          break;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (fatalAuthError) {
    ctx.cache.save();
    ctx.quota.save();
    throw fatalAuthError;
  }

  const priorAttempts = prevRecord?.sourceHash === sourceHash ? Number(prevRecord?.failedAttempts || 0) : 0;

  // Always persist partial progress + cache + quota so runs are resumable
  if (quotaStopped) {
    record.status = 'awaiting_quota';
    record.failedAttempts = priorAttempts;
    if (prevRecord?.failedSection) record.failedSection = prevRecord.failedSection;
    if (prevRecord?.failedError) record.failedError = prevRecord.failedError;
  } else if (failedCount > 0 || pageAbortedError) {
    record.status = 'failed';
    record.failedAttempts = priorAttempts + 1;
    record.failedSection = failedErrors[0]?.id || prevRecord?.failedSection || null;
    record.failedError = failedErrors[0]?.error || pageAbortedError || prevRecord?.failedError || null;
  } else {
    record.status = record.humanReviewed ? 'approved' : 'needs_review';
    record.failedAttempts = 0;
  }

  const unchanged =
    prevRecord &&
    prevRecord.sourceHash === record.sourceHash &&
    prevRecord.status === record.status &&
    prevRecord.published === record.published &&
    pendingItems.length === 0 &&
    failedCount === 0;

  if (!unchanged) {
    fs.mkdirSync(path.dirname(recordPath), { recursive: true });
    fs.writeFileSync(recordPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
    ctx.cache.save();
    ctx.quota.save();
  }

  const validation = quotaStopped
    ? { valid: false, errors: ['Paused awaiting daily quota'], warnings: [] }
    : validatePageRecord(record, sourceHtml);

  return {
    routePath,
    record,
    recordPath,
    validation,
    apiCharsUsed,
    cacheHits,
    failedCount,
    failedErrors,
    pendingSegmentsCount: pendingItems.length,
    quotaStopped
  };
}

/**
 * Validate and publish translated page(s), rendering localized static HTML,
 * injecting reciprocal hreflang/switcher on English + localized pages,
 * and regenerating the XML sitemap.
 */
export function publishTranslations(rootDir = process.cwd(), { targetLangCode, pageRoute = null } = {}) {
  const registry = LanguageRegistry.load(rootDir);
  const lang = registry.get(targetLangCode);
  if (!lang || !lang.enabled || lang.source) {
    throw new Error(`Language "${targetLangCode}" is not an enabled target language`);
  }

  const sourceRoutes = discoverSourceRoutes(rootDir);
  const records = loadLanguagePageRecords(rootDir, lang.code);
  const publishedResults = [];
  const newlyPublishedResults = [];
  const rejectedResults = [];

  for (const route of sourceRoutes) {
    if (!route.indexable) continue;
    if (pageRoute && route.routePath !== pageRoute) continue;

    const rec = records.get(route.routePath);
    if (!rec) continue;
    if (rec.status === 'draft' || rec.status === 'failed' || rec.status === 'awaiting_quota') {
      rejectedResults.push({ routePath: route.routePath, reason: `Status is ${rec.status}` });
      continue;
    }

    const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
    const validation = validatePageRecord(rec, sourceHtml);
    if (!validation.valid) {
      rejectedResults.push({ routePath: route.routePath, reason: validation.errors.join('; ') });
      continue;
    }

    const outPath = path.join(rootDir, getLocalizedFilePath(route.sourceFile, lang.code));
    const wasAlreadyPublished = Boolean(rec.published && fs.existsSync(outPath));
    if (!rec.published || !rec.lastmod) {
      rec.published = true;
      rec.updatedAt = new Date().toISOString();
      rec.lastmod = rec.updatedAt.slice(0, 10);
      const recPath = getPageRecordPath(rootDir, lang.code, route.routePath);
      fs.writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n', 'utf8');
    }

    const item = { routePath: route.routePath, sourceFile: route.sourceFile, record: rec, newlyPublished: !wasAlreadyPublished };
    publishedResults.push(item);
    if (!wasAlreadyPublished) {
      newlyPublishedResults.push(item);
    }
  }

  // Re-sync all published localized HTML files & reciprocal English HTML metadata/switchers
  syncAllPublishedHtml(rootDir, registry);
  const sitemapResult = generateMultilingualSitemap({ rootDir });

  // Validate newly rendered HTML files
  for (const item of publishedResults) {
    const outPath = path.join(rootDir, getLocalizedFilePath(item.sourceFile, lang.code));
    const renderedHtml = fs.readFileSync(outPath, 'utf8');
    const htmlCheck = validateRenderedHtml(renderedHtml, { lang, routePath: item.routePath });
    item.htmlValid = htmlCheck.valid;
    item.htmlErrors = htmlCheck.errors;
    item.outputFile = outPath;
  }

  const report = generateStatusReport(rootDir);
  return {
    publishedResults,
    newlyPublishedResults,
    rejectedResults,
    sitemapEntriesCount: sitemapResult.entries.length,
    report
  };
}

/**
 * Re-render all published localized HTML pages and update reciprocal hreflang + language switcher
 * on published English source pages without touching untranslated pages or English copy.
 */
export function syncAllPublishedHtml(rootDir = process.cwd(), registryArg = null) {
  const registry = registryArg || LanguageRegistry.load(rootDir);
  const sourceLang = registry.getSource();
  const enabledTargets = registry.getEnabledTargets();
  const sourceRoutes = discoverSourceRoutes(rootDir);

  const recordsByLang = new Map();
  const publishedSetByLang = new Map();
  for (const lang of enabledTargets) {
    const recs = loadLanguagePageRecords(rootDir, lang.code);
    recordsByLang.set(lang.code, recs);
    const pubSet = new Set();
    for (const [rp, rec] of recs.entries()) {
      if (rec.published && rec.status !== 'failed' && rec.status !== 'draft' && rec.status !== 'awaiting_quota') {
        pubSet.add(rp);
      }
    }
    publishedSetByLang.set(lang.code, pubSet);
  }

  for (const src of sourceRoutes) {
    if (!src.indexable) continue;
    const rawSourceHtml = fs.readFileSync(src.absPath, 'utf8');

    const alternates = [
      {
        lang: sourceLang.hreflang,
        code: sourceLang.code,
        routePath: src.routePath,
        url: src.absoluteUrl
      }
    ];

    for (const lang of enabledTargets) {
      if (publishedSetByLang.get(lang.code)?.has(src.routePath)) {
        const locPath = getLocalizedRoutePath(src.routePath, lang.code);
        alternates.push({
          lang: lang.hreflang,
          code: lang.code,
          routePath: locPath,
          url: toAbsoluteUrl(locPath)
        });
      }
    }

    // Update English HTML only if alternates changed (adds/strips switcher & hreflang cleanly)
    const updatedEn = injectNavigationAndAlternates(rawSourceHtml, {
      currentCode: sourceLang.code,
      alternates,
      sourceDefaultUrl: src.absoluteUrl,
      registry
    });
    if (updatedEn !== rawSourceHtml) {
      fs.writeFileSync(src.absPath, updatedEn, 'utf8');
    }

    // Write each published localized HTML file
    for (const lang of enabledTargets) {
      if (!publishedSetByLang.get(lang.code)?.has(src.routePath)) continue;
      const rec = recordsByLang.get(lang.code).get(src.routePath);
      const rendered = renderLocalizedHtml({
        sourceHtml: rawSourceHtml,
        record: rec,
        lang,
        routePath: src.routePath,
        publishedLocalizedRoutesSet: publishedSetByLang.get(lang.code),
        alternates,
        sourceDefaultUrl: src.absoluteUrl,
        registry
      });
      const outAbs = path.join(rootDir, getLocalizedFilePath(src.sourceFile, lang.code));
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, rendered, 'utf8');
    }
  }
}

/**
 * Translate all (or a batch of) pages for an enabled target language with resumable checkpoints.
 */
export async function translateLanguageBatch(
  rootDir = process.cwd(),
  {
    targetLangCode,
    concurrency = 1,
    publish = false,
    limit = Infinity,
    timeBudgetMs = Infinity,
    startedAt = Date.now(),
    providerOverride = null,
    logger = null,
    skipUpToDate = true,
    maxFailedRetries = 2,
    retryFailed = false
  } = {}
) {
  const ctx = createTranslatorContext(rootDir, { providerOverride });
  const lang = ctx.registry.get(targetLangCode);
  if (!lang || !lang.enabled || lang.source) {
    throw new Error(`Language "${targetLangCode}" is not enabled in translations/languages.json`);
  }

  const checkpoint = loadCheckpoint(rootDir, lang.code);
  const routes = discoverSourceRoutes(rootDir).filter((r) => r.indexable);
  const existingRecords = loadLanguagePageRecords(rootDir, lang.code);

  // Sync missing translations inventory before selecting work so pending/failed/awaiting_quota routes are visible
  syncMissingTranslationsState(rootDir, ctx.registry, routes);

  const awaitingQuotaRoutes = [];
  const failedRetryRoutes = [];
  const deferredFailedRoutes = [];
  const newPendingRoutes = [];
  let skippedCount = 0;

  for (const route of routes) {
    const rec = existingRecords.get(route.routePath);
    const outPath = path.join(rootDir, getLocalizedFilePath(route.sourceFile, lang.code));
    if (
      skipUpToDate &&
      rec &&
      rec.published === true &&
      rec.status !== 'failed' &&
      rec.status !== 'awaiting_quota' &&
      rec.status !== 'draft' &&
      fs.existsSync(outPath)
    ) {
      const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
      const { sourceHash } = extractTranslatableSegments(sourceHtml);
      if (rec.sourceHash === sourceHash) {
        skippedCount += 1;
        continue;
      }
    }

    if (rec?.status === 'awaiting_quota') {
      awaitingQuotaRoutes.push(route);
    } else if (rec?.status === 'failed') {
      const attempts = Number(rec.failedAttempts || 0);
      let sourceChanged = false;
      if (rec.sourceHash) {
        const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
        sourceChanged = extractTranslatableSegments(sourceHtml).sourceHash !== rec.sourceHash;
      }
      if (retryFailed || sourceChanged || attempts < maxFailedRetries) {
        failedRetryRoutes.push(route);
      } else {
        deferredFailedRoutes.push(route);
      }
    } else {
      newPendingRoutes.push(route);
    }
  }

  // Resume awaiting_quota first, retry eligible failed pages next, then translate new pending pages;
  // pages failing >= maxFailedRetries on the same sourceHash stay deferred in missing-translations.json.
  const pendingRoutes = [...awaitingQuotaRoutes, ...failedRetryRoutes, ...newPendingRoutes];

  logger?.info(
    `[${lang.code}] ${lang.name}: ${routes.length} total pages, ${skippedCount} already published & up-to-date, ${pendingRoutes.length} pending (awaitingQuota=${awaitingQuotaRoutes.length}, failedRetry=${failedRetryRoutes.length}, new=${newPendingRoutes.length}, deferredFailed=${deferredFailedRoutes.length}). Remaining daily quota: ${ctx.quota.getRemaining()} chars.`
  );

  let processed = 0;
  let timeBudgetReached = false;
  const results = [];

  for (let i = 0; i < pendingRoutes.length; i++) {
    const route = pendingRoutes[i];
    if (processed >= limit) break;
    if (Date.now() - startedAt >= timeBudgetMs) {
      timeBudgetReached = true;
      logger?.warn(
        `[${lang.code}] Time budget reached (${Math.round((Date.now() - startedAt) / 60000)}m) after ${processed} page(s). Stopping cleanly to publish and save progress.`
      );
      break;
    }

    const pageStart = Date.now();
    const isRetry = existingRecords.get(route.routePath)?.status === 'failed';
    logger?.info(
      `[${lang.code}] [${i + 1}/${pendingRoutes.length}] ${isRetry ? 'Retrying' : 'Translating'} ${route.routePath}...`
    );

    let res;
    try {
      res = await translateSinglePage(ctx, {
        routePath: route.routePath,
        targetLangCode: lang.code,
        concurrency,
        onSegmentFailure: ({ routePath: rp, segmentId, error }) => {
          logger?.warn(`[${lang.code}] ${rp} segment "${segmentId}" failed: ${error}`);
        }
      });
    } catch (err) {
      if (err?.isAuthError) {
        throw err;
      }
      const attemptTime = new Date().toISOString();
      const errMsg = err?.message || 'Unexpected page translation error';
      logger?.warn(`[${lang.code}] Skipping failed page ${route.routePath}: ${errMsg}`);
      if (!checkpoint.failedRoutes.includes(route.routePath)) {
        checkpoint.failedRoutes.push(route.routePath);
      }
      checkpoint.status = 'in_progress';
      saveCheckpoint(rootDir, lang.code, checkpoint);
      recordMissingTranslation(rootDir, {
        routePath: route.routePath,
        sourceFile: route.sourceFile,
        languageCode: lang.code,
        languageName: lang.name,
        failedSection: null,
        errorReason: errMsg,
        status: 'failed',
        lastAttempt: attemptTime
      });
      results.push({
        routePath: route.routePath,
        record: { routePath: route.routePath, sourceFile: route.sourceFile, status: 'failed', published: false },
        validation: { valid: false, errors: [errMsg], warnings: [] },
        apiCharsUsed: 0,
        cacheHits: 0,
        failedCount: 1,
        failedErrors: [{ id: null, error: errMsg }],
        pendingSegmentsCount: 0,
        quotaStopped: false
      });
      processed += 1;
      continue;
    }

    results.push(res);
    processed += 1;
    const attemptTime = new Date().toISOString();

    const elapsedSec = ((Date.now() - pageStart) / 1000).toFixed(1);
    logger?.info(
      `[${lang.code}] [${i + 1}/${pendingRoutes.length}] ${route.routePath} (${elapsedSec}s): status=${res.record.status}, apiChars=${res.apiCharsUsed}, cacheHits=${res.cacheHits}, failed=${res.failedCount}, quotaRemaining=${ctx.quota.getRemaining()}`
    );

    if (res.quotaStopped) {
      checkpoint.status = 'awaiting_quota';
      if (!checkpoint.awaitingQuotaRoutes.includes(route.routePath)) {
        checkpoint.awaitingQuotaRoutes.push(route.routePath);
      }
      saveCheckpoint(rootDir, lang.code, checkpoint);
      recordMissingTranslation(rootDir, {
        routePath: route.routePath,
        sourceFile: route.sourceFile,
        languageCode: lang.code,
        languageName: lang.name,
        failedSection: null,
        errorReason: ctx.quota.state.exhaustedReason || 'Daily character limit / safety reserve reached',
        status: 'awaiting_quota',
        lastAttempt: attemptTime
      });
      logger?.warn(
        `[${lang.code}] Quota exhausted on ${route.routePath} (${ctx.quota.state.exhaustedReason || 'limit reached'}). Progress saved for next run.`
      );
      break;
    }

    if (res.failedCount > 0) {
      if (!checkpoint.failedRoutes.includes(route.routePath)) {
        checkpoint.failedRoutes.push(route.routePath);
      }
      const firstErr = res.failedErrors?.[0];
      const sampleErr = firstErr?.error || 'Unknown segment failure';
      recordMissingTranslation(rootDir, {
        routePath: route.routePath,
        sourceFile: route.sourceFile,
        languageCode: lang.code,
        languageName: lang.name,
        failedSection: firstErr?.id || null,
        errorReason: sampleErr,
        status: 'failed',
        attempts: res.record.failedAttempts,
        lastAttempt: attemptTime
      });
      logger?.warn(`[${lang.code}] ${route.routePath} had ${res.failedCount} failed segment(s) (section=${firstErr?.id || 'unknown'}, attempts=${res.record.failedAttempts}). Skipping page temporarily and continuing. First error: ${sampleErr}`);
    } else {
      if (!checkpoint.completedRoutes.includes(route.routePath)) {
        checkpoint.completedRoutes.push(route.routePath);
      }
      checkpoint.awaitingQuotaRoutes = checkpoint.awaitingQuotaRoutes.filter((r) => r !== route.routePath);
      checkpoint.failedRoutes = checkpoint.failedRoutes.filter((r) => r !== route.routePath);
    }
    checkpoint.status = 'in_progress';
    saveCheckpoint(rootDir, lang.code, checkpoint);
  }

  let publishSummary = null;
  if (publish) {
    publishSummary = publishTranslations(rootDir, { targetLangCode: lang.code });
    for (const rej of publishSummary.rejectedResults || []) {
      logger?.warn(`[${lang.code}] Publish skipped ${rej.routePath}: ${rej.reason}`);
    }
  } else {
    generateStatusReport(rootDir);
  }

  return {
    results,
    skippedCount,
    deferredFailedCount: deferredFailedRoutes.length,
    pendingTotal: pendingRoutes.length,
    timeBudgetReached,
    publishSummary,
    quotaState: ctx.quota.state
  };
}

/**
 * Build status report JSON & Markdown under reports/translation-status/.
 */
export function generateStatusReport(rootDir = process.cwd()) {
  const registry = LanguageRegistry.load(rootDir);
  const cache = TranslationCache.load(rootDir);
  const { sourceRoutes } = getPublishedRoutesInventory(rootDir, registry);
  const indexableRoutes = sourceRoutes.filter((r) => r.indexable);
  const excludedRoutes = sourceRoutes.filter((r) => !r.indexable);

  const languagesReport = [];
  for (const lang of registry.getAll()) {
    if (lang.source) {
      languagesReport.push({
        code: lang.code,
        name: lang.name,
        enabled: true,
        source: true,
        published: indexableRoutes.length,
        needsReview: 0,
        failed: 0,
        awaitingQuota: 0
      });
      continue;
    }

    const recs = loadLanguagePageRecords(rootDir, lang.code);
    const pages = { published: [], pendingReview: [], draft: [], failed: [], awaitingQuota: [] };

    for (const rec of recs.values()) {
      if (rec.published) pages.published.push(rec.routePath);
      if (rec.status === 'needs_review' && !rec.humanReviewed) pages.pendingReview.push(rec.routePath);
      if (rec.status === 'draft') pages.draft.push(rec.routePath);
      if (rec.status === 'failed') pages.failed.push(rec.routePath);
      if (rec.status === 'awaiting_quota') pages.awaitingQuota.push(rec.routePath);
    }

    languagesReport.push({
      code: lang.code,
      name: lang.name,
      enabled: lang.enabled,
      source: false,
      totalSourcePages: indexableRoutes.length,
      publishedCount: pages.published.length,
      pendingReviewCount: pages.pendingReview.length,
      failedCount: pages.failed.length,
      awaitingQuotaCount: pages.awaitingQuota.length,
      pages
    });
  }

  const missingState = syncMissingTranslationsState(rootDir, registry, sourceRoutes);
  const missingItems = Object.values(missingState.items || {});

  const report = {
    generatedAt: new Date().toISOString(),
    sourceRoutesTotal: sourceRoutes.length,
    indexableSourcePages: indexableRoutes.length,
    excludedNoindexPages: excludedRoutes.map((r) => r.routePath),
    cacheStats: cache.stats(),
    missingTranslationsCount: missingItems.length,
    languages: languagesReport
  };

  const reportDir = path.join(rootDir, 'reports', 'translation-status');
  const jsonPath = path.join(reportDir, 'latest.json');
  const mdPath = path.join(reportDir, 'latest.md');

  // Avoid dirtying git with timestamp-only diffs when nothing changed
  if (fs.existsSync(jsonPath) && fs.existsSync(mdPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const { generatedAt: _prevTs, ...prevBody } = existing;
      const { generatedAt: _nextTs, ...nextBody } = report;
      if (JSON.stringify(prevBody) === JSON.stringify(nextBody)) {
        report.generatedAt = existing.generatedAt;
        return report;
      }
    } catch {
      // Rewrite if existing report is unreadable
    }
  }

  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

  const mdLines = [
    '# Translation Status Report',
    '',
    `- **Generated:** ${report.generatedAt}`,
    `- **Indexable English Pages:** ${report.indexableSourcePages}`,
    `- **Excluded (noindex/404):** ${report.excludedNoindexPages.join(', ')}`,
    `- **Cache Entries:** ${report.cacheStats.total} (needs review: ${report.cacheStats.needsReview}, approved: ${report.cacheStats.approved})`,
    '',
    '| Code | Language | Enabled | Published | Pending Review | Failed | Awaiting Quota |',
    '|---|---|---|---|---|---|---|'
  ];

  for (const l of languagesReport) {
    if (l.source) {
      mdLines.push(`| ${l.code} | ${l.name} (Source) | Yes | ${l.published} | 0 | 0 | 0 |`);
    } else {
      mdLines.push(
        `| ${l.code} | ${l.name} | ${l.enabled ? 'Yes' : 'No'} | ${l.publishedCount} | ${l.pendingReviewCount} | ${l.failedCount} | ${l.awaitingQuotaCount} |`
      );
    }
  }

  const actionableMissing = missingItems.filter((m) => m.status !== 'pending');
  const pendingOnlyCount = missingItems.length - actionableMissing.length;
  if (missingItems.length > 0) {
    mdLines.push('', `## Missing / Unfinished Translations (${missingItems.length} total; ${pendingOnlyCount} pending)`);
    if (actionableMissing.length > 0) {
      mdLines.push('', '| Page | Language | Status | Section | Error | Last Attempt |', '|---|---|---|---|---|---|');
      for (const item of actionableMissing.slice(0, 50)) {
        const errText = (item.errorReason || '').replace(/\|/g, '\\|').slice(0, 120);
        mdLines.push(
          `| ${item.routePath} | ${item.languageName} (${item.languageCode}) | ${item.status} | ${item.failedSection || '-'} | ${errText || '-'} | ${item.lastAttempt || '-'} |`
        );
      }
    }
  }

  fs.writeFileSync(path.join(reportDir, 'latest.md'), mdLines.join('\n') + '\n', 'utf8');
  return report;
}
