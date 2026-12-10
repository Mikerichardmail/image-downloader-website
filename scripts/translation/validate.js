import fs from 'fs';
import path from 'path';
import { LanguageRegistry } from '../../lib/translation/language-registry.js';
import {
  discoverSourceRoutes,
  getLocalizedFilePath,
  loadLanguagePageRecords
} from '../../lib/translation/route-inventory.js';
import { validatePageRecord, validateRenderedHtml } from '../../lib/translation/validation.js';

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
let hasErrors = false;

for (const lang of targetLangs) {
  const records = loadLanguagePageRecords(rootDir, lang.code);
  for (const route of sourceRoutes) {
    const rec = records.get(route.routePath);
    if (!rec) continue;
    const sourceHtml = fs.readFileSync(route.absPath, 'utf8');
    const recCheck = validatePageRecord(rec, sourceHtml);

    console.log(`[${lang.code}] ${route.routePath}: recordValid=${recCheck.valid}, status=${rec.status}, published=${rec.published}`);
    if (!recCheck.valid && rec.published) {
      hasErrors = true;
      recCheck.errors.forEach((e) => console.error(`  ERROR: ${e}`));
    } else if (!recCheck.valid) {
      recCheck.errors.forEach((e) => console.log(`  INFO (unpublished): ${e}`));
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
          htmlCheck.errors.forEach((e) => console.error(`  HTML ERROR: ${e}`));
        }
      }
    }
  }
}

if (hasErrors) process.exit(1);
console.log('✅ Validation passed.');
