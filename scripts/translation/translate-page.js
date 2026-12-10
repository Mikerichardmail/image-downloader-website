import {
  createTranslatorContext,
  dryRunLanguage,
  generateStatusReport,
  publishTranslations,
  translateSinglePage
} from '../../lib/translation/translator-service.js';

function parseArgs(argv) {
  const args = { page: null, to: null, dryRun: false, publish: false, concurrency: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--to' && argv[i + 1]) args.to = argv[++i];
    else if (a.startsWith('--to=')) args.to = a.split('=')[1];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--publish') args.publish = true;
    else if (a.startsWith('--concurrency=')) args.concurrency = Number(a.split('=')[1]) || 1;
    else if (!a.startsWith('-') && !args.page) args.page = a;
  }
  return args;
}

async function main() {
  const { page, to, dryRun, publish, concurrency } = parseArgs(process.argv.slice(2));
  if (!page || !to) {
    console.error('Usage: node scripts/translation/translate-page.js <routePath> --to <langCode> [--dry-run] [--publish]');
    process.exit(1);
  }

  const normalizedRoute = page === '/' ? '/' : '/' + page.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.html$/, '');

  if (dryRun) {
    const report = dryRunLanguage(process.cwd(), to, { pageRoute: normalizedRoute });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const ctx = createTranslatorContext(process.cwd());
  const res = await translateSinglePage(ctx, {
    routePath: normalizedRoute,
    targetLangCode: to,
    concurrency
  });

  console.log(`Translated ${normalizedRoute} -> ${to}`);
  console.log(`- Status: ${res.record.status} (humanReviewed=${res.record.humanReviewed})`);
  console.log(`- API chars used: ${res.apiCharsUsed}, Cache/glossary hits: ${res.cacheHits}, Failed segments: ${res.failedCount}`);
  console.log(`- Validation: valid=${res.validation.valid}`);
  if (res.validation.errors.length > 0) {
    console.log(`- Errors: ${res.validation.errors.join('; ')}`);
  }

  if (publish) {
    const pub = publishTranslations(process.cwd(), { targetLangCode: to, pageRoute: normalizedRoute });
    console.log(`- Published ${pub.publishedResults.length} page(s); sitemap URLs=${pub.sitemapEntriesCount}`);
  } else {
    generateStatusReport(process.cwd());
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
