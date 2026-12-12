import { dryRunLanguage, translateLanguageBatch } from '../../lib/translation/translator-service.js';

function parseArgs(argv) {
  const args = { lang: null, dryRun: false, publish: false, concurrency: 1, limit: Infinity };
  for (const arg of argv) {
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--publish') args.publish = true;
    else if (arg.startsWith('--concurrency=')) args.concurrency = Number(arg.split('=')[1]) || 1;
    else if (arg.startsWith('--limit=')) args.limit = Number(arg.split('=')[1]) || Infinity;
    else if (!arg.startsWith('-')) args.lang = arg;
  }
  return args;
}

async function main() {
  const { lang, dryRun, publish, concurrency, limit } = parseArgs(process.argv.slice(2));
  if (!lang) {
    console.error('Usage: node scripts/translation/translate-language.js <langCode> [--dry-run] [--publish] [--concurrency=1] [--limit=5]');
    process.exit(1);
  }

  if (dryRun) {
    const report = dryRunLanguage(process.cwd(), lang);
    console.log(`=== Dry-Run Report for ${report.language.name} (${report.language.code}) ===`);
    console.log(`Enabled: ${report.enabled}`);
    console.log(`Eligible pages: ${report.eligiblePages.length}`);
    console.log(`Excluded pages (noindex/404): ${report.excludedPages.map((e) => e.routePath).join(', ')}`);
    console.log(`Total translatable segments: ${report.totalSegments}`);
    console.log(`Cache/glossary hits: ${report.cacheHits}`);
    console.log(`Estimated uncached API chars: ${report.uncachedChars}`);
    console.log(`Remaining daily quota today: ${report.quotaRemainingToday} (canCompleteToday=${report.canCompleteToday})`);
    return;
  }

  const logger = {
    info: (m) => console.log(m),
    warn: (m) => console.warn(`WARN: ${m}`),
    error: (m) => console.error(`ERROR: ${m}`)
  };

  const out = await translateLanguageBatch(process.cwd(), {
    targetLangCode: lang,
    concurrency,
    publish,
    limit,
    logger
  });

  console.log(`Processed ${out.results.length} page(s) for "${lang}" (skipped ${out.skippedCount} already up-to-date).`);
  for (const r of out.results) {
    console.log(
      ` - ${r.routePath}: status=${r.record.status}, apiChars=${r.apiCharsUsed}, cacheHits=${r.cacheHits}, failed=${r.failedCount}`
    );
  }
  if (out.quotaState.quotaExhausted) {
    console.log(`Quota reached (${out.quotaState.exhaustedReason}). Progress saved; continue tomorrow.`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
