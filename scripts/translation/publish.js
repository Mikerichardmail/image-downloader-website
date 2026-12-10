import { publishTranslations } from '../../lib/translation/translator-service.js';

const args = process.argv.slice(2);
const lang = args.find((a) => !a.startsWith('-'));
const pageArg = args.find((a) => a.startsWith('--page='));
const pageRoute = pageArg ? pageArg.split('=')[1] : null;

if (!lang) {
  console.error('Usage: node scripts/translation/publish.js <langCode> [--page=/contact]');
  process.exit(1);
}

const out = publishTranslations(process.cwd(), { targetLangCode: lang, pageRoute });
console.log(`Published ${out.publishedResults.length} page(s) for "${lang}":`);
for (const p of out.publishedResults) {
  console.log(` - ${p.routePath} -> ${p.outputFile} (htmlValid=${p.htmlValid})`);
  if (!p.htmlValid) console.error('   Errors:', p.htmlErrors);
}
if (out.rejectedResults.length > 0) {
  console.log(`Skipped ${out.rejectedResults.length} incomplete/failed page(s):`);
  out.rejectedResults.forEach((r) => console.log(` - ${r.routePath}: ${r.reason}`));
}
console.log(`Sitemap regenerated with ${out.sitemapEntriesCount} total URL(s).`);
