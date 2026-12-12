import fs from 'fs';
import path from 'path';
import { LanguageRegistry } from '../../lib/translation/language-registry.js';
import {
  discoverSourceRoutes,
  getLocalizedFilePath,
  loadLanguagePageRecords
} from '../../lib/translation/route-inventory.js';
import { validatePageRecord, validateRenderedHtml } from '../../lib/translation/validation.js';

const IS_GHA = process.env.GITHUB_ACTIONS === 'true';
const requestedLang = process.argv[2];
const rootDir = process.cwd();
const registry = LanguageRegistry.load(rootDir);

const targetLangs = requestedLang
  ? [registry.get(requestedLang)].filter(Boolean)
  : registry.getEnabledTargets();

if (requestedLang && targetLangs.length === 0) {
  console.error(`Unknown language: ${requestedLang}`);
  process.exit(1);
}

const sourceRoutes = discoverSourceRoutes(rootDir);
const indexableCount = sourceRoutes.filter((r) => r.indexable).length;
let hasErrors = false;

for (const lang of targetLangs) {
  const records = loadLanguagePageRecords(rootDir, lang.code);
  let publishedCount = 0;
  let failedCount = 0;
  let awaitingQuotaCount = 0;
  let draftCount = 0;

  for (const route of sourceRoutes) {
    const rec = records.get(route.routePath);
    if (!rec) continue;
    const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
    const recCheck = validatePageRecord(rec, sourceHtml);

    if (rec.published) publishedCount++;
    if (rec.status === 'failed') failedCount++;
    if (rec.status === 'awaiting_quota') awaitingQuotaCount++;
    if (rec.status === 'draft') draftCount++;

    console.log(`[${lang.code}] ${route.routePath}: recordValid=${recCheck.valid}, status=${rec.status}, published=${rec.published}`);
    if (!recCheck.valid && rec.published) {
      hasErrors = true;
      recCheck.errors.forEach((e) => {
        if (IS_GHA) console.error(`::error::[${lang.code}] ${route.routePath}: ${e}`);
        else console.error(`  ERROR: ${e}`);
      });
    } else if (!recCheck.valid) {
      recCheck.errors.forEach((e) => {
        const msg = `[${lang.code}] ${route.routePath} (unpublished, status=${rec.status}): ${e}`;
        if (IS_GHA && rec.status === 'failed') console.warn(`::warning::${msg}`);
        else console.log(`  INFO (unpublished): ${e}`);
      });
    }

    if (rec.published) {
      const outPath = path.join(rootDir, getLocalizedFilePath(route.sourceFile, lang.code));
      if (!fs.existsSync(outPath)) {
        hasErrors = true;
        console.error(`  ERROR: Missing rendered HTML file ${outPath}`);
      } else {
        const rendered = fs.readFileSync(outPath, 'utf8');
        const htmlCheck = validateRenderedHtml(rendered, { lang, routePath: route.routePath });
        if (!htmlCheck.valid) {
          hasErrors = true;
          htmlCheck.errors.forEach((e) => {
            if (IS_GHA) console.error(`::error::[${lang.code}] ${route.routePath} HTML: ${e}`);
            else console.error(`  HTML ERROR: ${e}`);
          });
        }
      }
    }
  }

  const untranslatedCount = Math.max(0, indexableCount - records.size);
  console.log(
    `[${lang.code}] Summary: published=${publishedCount}/${indexableCount}, failed=${failedCount}, awaiting_quota=${awaitingQuotaCount}, draft=${draftCount}, untranslated=${untranslatedCount}`
  );
  if (IS_GHA && failedCount > 0) {
    console.warn(`::warning::[${lang.code}] ${failedCount} page record(s) have status=failed and were not published.`);
  }
}

if (hasErrors) process.exit(1);
console.log('✅ Validation passed.');
