import fs from 'fs';
import path from 'path';
import { getTranslationEnvConfig } from '../../lib/translation/env.js';
import { LanguageRegistry } from '../../lib/translation/language-registry.js';
import { discoverSourceRoutes, loadLanguagePageRecords } from '../../lib/translation/route-inventory.js';
import { generateStatusReport, translateLanguageBatch } from '../../lib/translation/translator-service.js';

function parseArgs(argv) {
  const args = {
    lang: null,
    concurrency: 1,
    autoEnableNext: process.env.AUTO_ENABLE_NEXT_LANGUAGE === 'true',
    dryRun: false
  };
  for (const arg of argv) {
    if (arg === '--auto-enable-next') args.autoEnableNext = true;
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg.startsWith('--lang=')) args.lang = arg.split('=')[1].trim() || null;
    else if (arg.startsWith('--concurrency=')) args.concurrency = Number(arg.split('=')[1]) || 2;
  }
  return args;
}

function isLanguageComplete(rootDir, langCode, indexableRoutes) {
  const records = loadLanguagePageRecords(rootDir, langCode);
  return indexableRoutes.every((route) => {
    const rec = records.get(route.routePath);
    return rec && rec.published === true && rec.status !== 'failed' && rec.status !== 'awaiting_quota';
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
  console.log(`Enabled next language in rollout order: ${nextLang.name} (${nextLang.code})`);
  return nextLang.code;
}

async function main() {
  const rootDir = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const envCfg = getTranslationEnvConfig(rootDir);
  let registry = LanguageRegistry.load(rootDir);
  const indexableRoutes = discoverSourceRoutes(rootDir).filter((r) => r.indexable);

  console.log(`Active translation provider: ${envCfg.activeProvider}`);

  if (args.autoEnableNext && !args.lang && !args.dryRun) {
    const unlocked = enableNextLanguageIfReady(rootDir, registry, indexableRoutes);
    if (unlocked) {
      registry = LanguageRegistry.load(rootDir);
    }
  }

  const targetLangs = args.lang
    ? [registry.get(args.lang)].filter((l) => l && l.enabled && !l.source)
    : registry.getEnabledTargets();

  if (targetLangs.length === 0) {
    console.error('No enabled target languages found.');
    process.exit(1);
  }

  const summaryRows = [];

  for (const lang of targetLangs) {
    if (isLanguageComplete(rootDir, lang.code, indexableRoutes)) {
      console.log(`[${lang.code}] ${lang.name}: already 100% published (${indexableRoutes.length}/${indexableRoutes.length}).`);
      summaryRows.push(`- **${lang.name} (${lang.code})**: already complete (${indexableRoutes.length}/${indexableRoutes.length})`);
      continue;
    }

    if (args.dryRun) {
      summaryRows.push(`- **${lang.name} (${lang.code})**: dry-run checked`);
      continue;
    }

    console.log(`\n=== Running automated incremental batch for ${lang.name} (${lang.code}) ===`);
    const out = await translateLanguageBatch(rootDir, {
      targetLangCode: lang.code,
      concurrency: args.concurrency,
      publish: true
    });

    const newlyPublished = out.publishSummary?.publishedResults?.length || 0;
    const quotaHit = out.quotaState?.quotaExhausted;
    summaryRows.push(
      `- **${lang.name} (${lang.code})**: processed=${out.results.length}, publishedTotal=${newlyPublished}, quotaExhausted=${Boolean(quotaHit)}`
    );

    if (quotaHit) {
      console.log(`Daily quota reached (${out.quotaState.exhaustedReason}). Progress saved cleanly for next run.`);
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

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      '## Automated Translation Run Summary',
      `- **Provider:** \`${envCfg.activeProvider}\``,
      ...summaryRows,
      '',
      fs.readFileSync(path.join(rootDir, 'reports', 'translation-status', 'latest.md'), 'utf8')
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n', 'utf8');
  }
}

main().catch((err) => {
  console.error('Auto-translation failed:', err);
  process.exit(1);
});
