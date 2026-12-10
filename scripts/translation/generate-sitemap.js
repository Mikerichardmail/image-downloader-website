import path from 'path';
import {
  generateMultilingualSitemap,
  validateSitemapXml,
  validateSourceCanonicals
} from '../../lib/translation/sitemap.js';

const rootDir = process.cwd();
const canonicalCheck = validateSourceCanonicals(rootDir);
const result = generateMultilingualSitemap({
  rootDir,
  outputDir: path.join(rootDir, 'dist')
});
const check = validateSitemapXml(result.xml);

console.log(`Generated sitemap at dist/sitemap.xml (${result.entries.length} URLs).`);
console.log(`Canonical alignment: valid=${canonicalCheck.valid}, checked=${canonicalCheck.checkedCount}`);
console.log(`XML validation: valid=${check.valid}, urlCount=${check.urlCount}`);

if (!canonicalCheck.valid || !check.valid) {
  canonicalCheck.errors.forEach((e) => console.error('CANONICAL ERROR:', e));
  check.errors.forEach((e) => console.error('XML ERROR:', e));
  process.exit(1);
}
