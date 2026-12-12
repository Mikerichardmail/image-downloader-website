import fs from 'fs';
import path from 'path';
import { TranslationCache, QuotaTracker, normalizeSourceText, sha256 } from './cache.js';
import { getTranslationEnvConfig } from './env.js';
import { isNonTranslatableSegment, loadGlossary, protectTokens, restoreTokens } from './glossary.js';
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
  let fatalError = null;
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
    while (cursor < pendingItems.length && !quotaStopped && !fatalError) {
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

      const { maskedText, tokens } = protectTokens(core, ctx.glossary, lang.code);

      if (!ctx.quota.canSpend(maskedText.length)) {
        quotaStopped = true;
        ctx.quota.markExhausted('Daily character limit / safety reserve reached');
        break;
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

        const res = await ctx.provider.translateSegment(
          maskedText,
          sourceArg,
          targetArg
        );

        ctx.quota.recordUsage(res.charsUsed);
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
            fatalError = Object.assign(new Error(errMsg), { isAuthError: true });
            break;
          }
          if (consecutiveFailures >= maxConsecutiveFailures && apiCharsUsed === 0) {
            fatalError = new Error(
              `Aborting ${routePath}: ${consecutiveFailures} consecutive segment failures with 0 successes (last error: ${errMsg})`
            );
            break;
          }
          continue;
        }

        const restored = restoreTokens(res.translatedText, tokens);
        if (restored.missingTokens.length > 0) {
          const errMsg = `Missing protected tokens: ${restored.missingTokens.join(', ')}`;
          failedCount += 1;
          consecutiveFailures += 1;
          failedErrors.push({ id: seg.id, error: errMsg });
          onSegmentFailure?.({ routePath, segmentId: seg.id, error: errMsg });
          record.segments[seg.id] = {
            id: seg.id,
            kind: seg.kind,
            sourceText: seg.text,
            translatedText: seg.text,
            status: 'failed',
            error: errMsg,
            provider: ctx.provider.name,
            match: res.match
          };
          continue;
        }

        consecutiveFailures = 0;
        const finalCore = restored.text.trim();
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
          fatalError = err;
          break;
        }
        if (consecutiveFailures >= maxConsecutiveFailures && apiCharsUsed === 0) {
          fatalError = new Error(
            `Aborting ${routePath}: ${consecutiveFailures} consecutive segment failures with 0 successes (last error: ${err.message})`
          );
          break;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  if (fatalError) {
    ctx.cache.save();
    ctx.quota.save();
    throw fatalError;
  }

  // Always persist partial progress + cache + quota so runs are resumable
  if (quotaStopped) {
    record.status = 'awaiting_quota';
  } else if (failedCount > 0) {
    record.status = 'failed';
  } else {
    record.status = record.humanReviewed ? 'approved' : 'needs_review';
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
    skipUpToDate = true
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

  const pendingRoutes = [];
  let skippedCount = 0;

  for (const route of routes) {
    if (skipUpToDate) {
      const rec = existingRecords.get(route.routePath);
      const outPath = path.join(rootDir, getLocalizedFilePath(route.sourceFile, lang.code));
      if (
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
    }
    pendingRoutes.push(route);
  }

  logger?.info(
    `[${lang.code}] ${lang.name}: ${routes.length} total pages, ${skippedCount} already published & up-to-date, ${pendingRoutes.length} pending. Remaining daily quota: ${ctx.quota.getRemaining()} chars.`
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
    logger?.info(`[${lang.code}] [${i + 1}/${pendingRoutes.length}] Translating ${route.routePath}...`);

    const res = await translateSinglePage(ctx, {
      routePath: route.routePath,
      targetLangCode: lang.code,
      concurrency,
      onSegmentFailure: ({ routePath: rp, segmentId, error }) => {
        logger?.warn(`[${lang.code}] ${rp} segment "${segmentId}" failed: ${error}`);
      }
    });
    results.push(res);
    processed += 1;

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
      logger?.warn(
        `[${lang.code}] Quota exhausted on ${route.routePath} (${ctx.quota.state.exhaustedReason || 'limit reached'}). Progress saved for next run.`
      );
      break;
    }

    if (res.failedCount > 0) {
      if (!checkpoint.failedRoutes.includes(route.routePath)) {
        checkpoint.failedRoutes.push(route.routePath);
      }
      const sampleErr = res.failedErrors?.[0]?.error || 'Unknown segment failure';
      logger?.warn(`[${lang.code}] ${route.routePath} had ${res.failedCount} failed segment(s). First error: ${sampleErr}`);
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

  const report = {
    generatedAt: new Date().toISOString(),
    sourceRoutesTotal: sourceRoutes.length,
    indexableSourcePages: indexableRoutes.length,
    excludedNoindexPages: excludedRoutes.map((r) => r.routePath),
    cacheStats: cache.stats(),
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

  fs.writeFileSync(path.join(reportDir, 'latest.md'), mdLines.join('\n') + '\n', 'utf8');
  return report;
}
