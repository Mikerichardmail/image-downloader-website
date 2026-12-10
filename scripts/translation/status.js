import { generateStatusReport } from '../../lib/translation/translator-service.js';

const report = generateStatusReport(process.cwd());
console.log(`Source indexable pages: ${report.indexableSourcePages}`);
console.log(`Excluded (noindex): ${report.excludedNoindexPages.join(', ')}`);
console.log(`Cache entries: ${report.cacheStats.total} (needs review: ${report.cacheStats.needsReview}, approved: ${report.cacheStats.approved})\n`);

for (const lang of report.languages) {
  if (lang.source) {
    console.log(`[${lang.code}] ${lang.name} (SOURCE): ${lang.published} published`);
  } else if (lang.enabled || lang.publishedCount > 0 || lang.pendingReviewCount > 0) {
    console.log(
      `[${lang.code}] ${lang.name} (enabled=${lang.enabled}): published=${lang.publishedCount}, needs_review=${lang.pendingReviewCount}, failed=${lang.failedCount}, awaiting_quota=${lang.awaitingQuotaCount}`
    );
  }
}
console.log('\nReport written to reports/translation-status/latest.md and latest.json');
