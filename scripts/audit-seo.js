import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const blogDir = path.join(__dirname, '..', 'blog');

const files = fs.readdirSync(blogDir).filter(f => f.endsWith('.html'));
console.log(`Auditing ${files.length} blog posts in /blog...`);

const report = [];

files.forEach(file => {
  const content = fs.readFileSync(path.join(blogDir, file), 'utf8');
  const issues = [];

  const titleMatch = content.match(/<title>(.*?)<\/title>/i);
  if (!titleMatch || !titleMatch[1].trim()) {
    issues.push('Missing or empty <title>');
  }

  const descMatch = content.match(/<meta[^>]*name=["']description["'][^>]*content=["'](.*?)["']/i);
  if (!descMatch || !descMatch[1].trim()) {
    issues.push('Missing or empty meta description');
  }

  const canonicalMatch = content.match(/<link[^>]*rel=["']canonical["'][^>]*href=["'](.*?)["']/i);
  if (!canonicalMatch || !canonicalMatch[1].trim()) {
    issues.push('Missing canonical tag');
  }

  const h1Matches = content.match(/<h1[^>]*>([\s\S]*?)<\/h1>/gi) || [];
  if (h1Matches.length === 0) {
    issues.push('Missing <h1>');
  } else if (h1Matches.length > 1) {
    issues.push(`Multiple <h1> tags (${h1Matches.length})`);
  }

  // Check images for alt attribute
  const imgMatches = content.match(/<img\b[^>]*>/gi) || [];
  let missingAlt = 0;
  imgMatches.forEach(img => {
    if (!/\balt\s*=/i.test(img)) {
      missingAlt++;
    }
  });
  if (missingAlt > 0) {
    issues.push(`${missingAlt} image(s) missing alt attribute`);
  }

  if (issues.length > 0) {
    report.push({ file, issues });
  }
});

if (report.length === 0) {
  console.log('✅ All 37 blog posts passed on-page SEO audits!');
} else {
  console.log(`⚠️ Found issues in ${report.length} files:`);
  report.forEach(r => {
    console.log(`- ${r.file}: ${r.issues.join(', ')}`);
  });
}
