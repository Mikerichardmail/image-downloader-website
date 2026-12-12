import fs from 'fs';
import path from 'path';
import { describeTranslationEnv } from '../../lib/translation/env.js';
import { LanguageRegistry } from '../../lib/translation/language-registry.js';
import { discoverSourceRoutes, loadLanguagePageRecords } from '../../lib/translation/route-inventory.js';
import {
  createTranslatorContext,
  dryRunLanguage,
  generateStatusReport,
  translateLanguageBatch
} from '../../lib/translation/translator-service.js';

const IS_GHA = process.env.GITHUB_ACTIONS === 'true';

function ghaNotice(msg) {
  if (IS_GHA) console.log(`::notice::${msg}`);
  else console.log(`[NOTICE] ${msg}`);
}

function ghaWarning(msg) {
  if (IS_GHA) console.warn(`::warning::${msg}`);
  else console.warn(`[WARN] ${msg}`);
}

function ghaError(msg) {
  if (IS_GHA) console.error(`::error::${msg}`);
  else console.error(`[ERROR] ${msg}`);
}

function appendStepSummary(lines) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n', 'utf8');
}

function parseArgs(argv) {
  const args = {
    lang: null,
    concurrency: 1,
    limit: Infinity,
    timeBudgetMs: Infinity,
    autoEnableNext: process.env.AUTO_ENABLE_NEXT_LANGUAGE === 'true',
    dryRun: false,
    skipPreflight: false
  };
  for (const arg of argv) {
    if (arg === '--auto-enable-next') args.autoEnableNext = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--skip-preflight') args.skipPreflight = true;
    else if (arg.startsWith('--lang=')) args.lang = arg.split('=')[1].trim() || null;
    else if (arg.startsWith('--concurrency=')) args.concurrency = Number(arg.split('=')[1]) || 1;
    else if (arg.startsWith('--limit=') || arg.startsWith('--max-pages=')) {
      const val = Number(arg.split('=')[1]);
      if (Number.isFinite(val) && val > 0) args.limit = val;
    } else if (arg.startsWith('--time-budget-mins=')) {
      const mins = Number(arg.split('=')[1]);
      if (Number.isFinite(mins) && mins > 0) args.timeBudgetMs = mins * 60 * 1000;
    }
  }
  return args;
}

function isLanguageComplete(rootDir, langCode, indexableRoutes) {
  const records = loadLanguagePageRecords(rootDir, langCode);
  return indexableRoutes.every((route) => {
    const rec = records.get(route.routePath);
    return rec && rec.published === true && rec.status !== 'failed' && rec.status !== 'awaiting_quota' && rec.status !== 'draft';
  });
}

function enableNextLanguageIfReady(rootDir, registry, indexableRoutes) {
  const enabledTargets = registry.getEnabledTargets();
  const allComplete = enabledTargets.every((l) => isLanguageComplete(rootDir, l.code, indexableRoutes));
  if (!allComplete) return null;

  const nextLang = registry.getAll().find((l) => !l.source && !l.enabled);
  if (!nextLang) return null;

  const regPath = path.join(rootDir, 'translations', 'languages.json');
  const raw = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  raw[nextLang.code].enabled = true;
  fs.writeFileSync(regPath, JSON.stringify(raw, null, 2) + '\n', 'utf8');
  ghaNotice(`Enabled next language in rollout order: ${nextLang.name} (${nextLang.code})`);
  return nextLang.code;
}

async function main() {
  const startedAt = Date.now();
  const rootDir = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const envDiag = describeTranslationEnv(rootDir);
  const envCfg = envDiag.config;
  let registry = LanguageRegistry.load(rootDir);
  const indexableRoutes = discoverSourceRoutes(rootDir).filter((r) => r.indexable);

  console.log('=== Translation Environment & Provider Diagnostics ===');
  console.log(`Requested provider : ${envDiag.requestedProvider}`);
  console.log(`Active provider    : ${envDiag.activeProvider}`);
  console.log(`Secrets status     : ${Object.entries(envDiag.secrets).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  if (envCfg.activeProvider === 'cloudflare') {
    console.log(`Cloudflare models  : indic=${envCfg.cloudflare.indicModel}, m2m=${envCfg.cloudflare.m2mModel}, dailyCharBudget=${envCfg.cloudflare.dailyCharBudget}`);
  }
  console.log(`Run options        : concurrency=${args.concurrency}, limit=${Number.isFinite(args.limit) ? args.limit : 'none'}, timeBudgetMins=${Number.isFinite(args.timeBudgetMs) ? args.timeBudgetMs / 60000 : 'none'}, dryRun=${args.dryRun}`);

  for (const w of envDiag.warnings) {
    ghaWarning(w);
  }

  if (envCfg.requestedProvider === 'cloudflare' && (!envCfg.cloudflare.accountId || !envCfg.cloudflare.apiToken)) {
    const msg = 'TRANSLATION_PROVIDER=cloudflare requires valid CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.';
    ghaError(msg);
    appendStepSummary(['## Translation Failed', `- **Error:** ${msg}`]);
    process.exit(1);
  }
  if (envCfg.requestedProvider === 'libretranslate' && !envCfg.libreTranslate.url) {
    const msg = 'TRANSLATION_PROVIDER=libretranslate requires LIBRETRANSLATE_URL.';
    ghaError(msg);
    appendStepSummary(['## Translation Failed', `- **Error:** ${msg}`]);
    process.exit(1);
  }

  if (args.autoEnableNext && !args.lang && !args.dryRun) {
    const unlocked = enableNextLanguageIfReady(rootDir, registry, indexableRoutes);
    if (unlocked) {
      registry = LanguageRegistry.load(rootDir);
    }
  }

  let targetLangs;
  if (args.lang) {
    const requested = registry.get(args.lang);
    if (!requested) {
      const msg = `Unknown language code "${args.lang}". Check translations/languages.json for valid codes.`;
      ghaError(msg);
      appendStepSummary(['## Translation Failed', `- **Error:** ${msg}`]);
      process.exit(1);
    }
    if (requested.source) {
      const msg = `"${args.lang}" is the source language (English) and cannot be a translation target.`;
      ghaError(msg);
      process.exit(1);
    }
    if (!requested.enabled) {
      const msg = `Language "${requested.name} (${requested.code})" is currently disabled (enabled: false) in translations/languages.json. Enable it first or leave the language input blank.`;
      ghaError(msg);
      appendStepSummary(['## Translation Failed', `- **Error:** ${msg}`]);
      process.exit(1);
    }
    targetLangs = [requested];
  } else {
    targetLangs = registry.getEnabledTargets();
  }

  if (targetLangs.length === 0) {
    const msg = 'No enabled target languages found in translations/languages.json.';
    ghaError(msg);
    process.exit(1);
  }

  const incompleteLangs = targetLangs.filter((l) => !isLanguageComplete(rootDir, l.code, indexableRoutes));

  if (!args.skipPreflight && (incompleteLangs.length > 0 || args.dryRun)) {
    const probeLang = incompleteLangs[0] || targetLangs[0];
    const probeCtx = createTranslatorContext(rootDir);
    const sourceLang = probeCtx.registry.getSource();
    const sourceArg = typeof probeCtx.provider.getSourceArg === 'function'
      ? probeCtx.provider.getSourceArg(sourceLang)
      : sourceLang.myMemoryCode;
    const targetArg = typeof probeCtx.provider.getTargetArg === 'function'
      ? probeCtx.provider.getTargetArg(probeLang)
      : probeLang.myMemoryCode;

    console.log(`\nRunning provider preflight check (${envDiag.activeProvider} -> ${probeLang.code})...`);
    const pf = await probeCtx.provider.preflight(sourceArg, targetArg);
    if (!pf.ok) {
      if (pf.isQuotaExhausted) {
        ghaWarning(`Provider quota already exhausted during preflight (${pf.provider}): ${pf.error}`);
        appendStepSummary([
          '## Automated Translation Run Summary',
          `- **Provider:** \`${envDiag.activeProvider}\``,
          `- **Status:** Skipped — provider daily quota already exhausted (\`${pf.error}\`)`
        ]);
        return;
      }
      const hint = pf.provider === 'cloudflare' && pf.isAuthError
        ? ' Verify CLOUDFLARE_ACCOUNT_ID and ensure CLOUDFLARE_API_TOKEN has "Workers AI: Read" + "Workers AI: Edit" permissions.'
        : '';
      const msg = `Provider preflight FAILED (${pf.provider}): ${pf.error}.${hint}`;
      ghaError(msg);
      appendStepSummary([
        '## Translation Failed (Provider Preflight)',
        `- **Provider:** \`${pf.provider}\``,
        pf.model ? `- **Model:** \`${pf.model}\`` : null,
        pf.httpStatus ? `- **HTTP Status:** \`${pf.httpStatus}\`` : null,
        `- **Error:** ${pf.error}`,
        hint ? `- **Fix:** ${hint.trim()}` : null
      ].filter(Boolean));
      process.exit(1);
    }
    console.log(
      `[Preflight OK] provider=${pf.provider}${pf.model ? `, model=${pf.model}` : ''}, latency=${pf.latencyMs}ms`
    );
  }

  const summaryRows = [];
  const warningNotes = [];
  let totalAttempted = 0;
  let totalSucceeded = 0;
  let totalFailedPages = 0;
  let anyQuotaExhausted = false;

  const logger = {
    info: (m) => console.log(m),
    warn: (m) => {
      warningNotes.push(m);
      ghaWarning(m);
    },
    error: (m) => ghaError(m)
  };

  for (const lang of targetLangs) {
    if (isLanguageComplete(rootDir, lang.code, indexableRoutes)) {
      console.log(`[${lang.code}] ${lang.name}: already 100% published (${indexableRoutes.length}/${indexableRoutes.length}).`);
      summaryRows.push(`- **${lang.name} (${lang.code})**: already complete (${indexableRoutes.length}/${indexableRoutes.length})`);
      continue;
    }

    if (args.dryRun) {
      const dry = dryRunLanguage(rootDir, lang.code);
      const pendingPages = dry.eligiblePages.filter((p) => !p.upToDate).length;
      console.log(
        `[DRY-RUN] [${lang.code}] ${lang.name}: pendingPages=${pendingPages}/${dry.eligiblePages.length}, uncachedChars=${dry.uncachedChars}, remainingQuota=${dry.quotaRemainingToday}`
      );
      summaryRows.push(
        `- **${lang.name} (${lang.code}) [dry-run]**: pendingPages=${pendingPages}/${dry.eligiblePages.length}, uncachedChars=${dry.uncachedChars}, remainingQuota=${dry.quotaRemainingToday}`
      );
      continue;
    }

    console.log(`\n=== Running automated incremental batch for ${lang.name} (${lang.code}) ===`);
    const out = await translateLanguageBatch(rootDir, {
      targetLangCode: lang.code,
      concurrency: args.concurrency,
      limit: args.limit,
      timeBudgetMs: args.timeBudgetMs,
      startedAt,
      publish: true,
      logger
    });

    const newlyPublished = out.publishSummary?.newlyPublishedResults?.length || 0;
    const totalPublished = out.publishSummary?.publishedResults?.length || 0;
    const rejected = out.publishSummary?.rejectedResults?.length || 0;
    const failedPages = out.results.filter((r) => r.failedCount > 0 && !r.quotaStopped);
    const succeededPages = out.results.filter((r) => r.failedCount === 0 && !r.quotaStopped);
    const quotaHit = Boolean(out.quotaState?.quotaExhausted);

    totalAttempted += out.results.length;
    totalSucceeded += succeededPages.length;
    totalFailedPages += failedPages.length;
    if (quotaHit) anyQuotaExhausted = true;

    if (failedPages.length > 0) {
      const sample = failedPages[0];
      const errDetail = sample.failedErrors?.[0]?.error || 'segment validation/translation error';
      ghaWarning(
        `[${lang.code}] ${failedPages.length} page(s) failed (e.g. ${sample.routePath}: ${errDetail})`
      );
    }

    summaryRows.push(
      `- **${lang.name} (${lang.code})**: attempted=${out.results.length}, succeeded=${succeededPages.length}, newlyPublished=${newlyPublished}, totalPublished=${totalPublished}/${indexableRoutes.length}, failed=${failedPages.length}, rejected=${rejected}, quotaExhausted=${quotaHit}, timeBudgetReached=${Boolean(out.timeBudgetReached)}`
    );

    if (quotaHit) {
      ghaNotice(`Daily quota reached (${out.quotaState.exhaustedReason}). Progress saved cleanly for next run.`);
      break;
    }
    if (out.timeBudgetReached) {
      ghaNotice('Run time budget reached. Completed pages were published and will be committed before the runner times out.');
      break;
    }
  }

  const report = generateStatusReport(rootDir);
  console.log('\n=== Translation Status Summary ===');
  for (const l of report.languages) {
    if (!l.source && (l.enabled || l.publishedCount > 0)) {
      console.log(
        `[${l.code}] published=${l.publishedCount}/${l.totalSourcePages}, pendingReview=${l.pendingReviewCount}, failed=${l.failedCount}, awaitingQuota=${l.awaitingQuotaCount}`
      );
    }
  }

  const latestMdPath = path.join(rootDir, 'reports', 'translation-status', 'latest.md');
  const latestMd = fs.existsSync(latestMdPath) ? fs.readFileSync(latestMdPath, 'utf8') : '';
  appendStepSummary([
    '## Automated Translation Run Summary',
    `- **Provider:** \`${envDiag.activeProvider}\``,
    `- **Elapsed:** ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    ...summaryRows,
    ...(warningNotes.length > 0 ? ['', '### Warnings', ...warningNotes.slice(0, 20).map((w) => `- ${w}`)] : []),
    '',
    latestMd
  ]);

  if (totalAttempted > 0 && totalSucceeded === 0 && totalFailedPages > 0 && !anyQuotaExhausted) {
    ghaError(`All ${totalAttempted} attempted page(s) failed translation with 0 successes. See logs/warnings above.`);
    process.exit(1);
  }
}

main().catch((err) => {
  ghaError(`Auto-translation failed: ${err.message}`);
  console.error(err);
  appendStepSummary([
    '## Automated Translation Run Failed',
    `- **Error:** ${err.message}`
  ]);
  process.exit(1);
});
