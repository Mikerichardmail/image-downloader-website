import { google } from 'googleapis';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadEnvFile } from '../lib/translation/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadEnvFile(path.join(__dirname, '..'));

// Set PAGESPEED_API_KEY in .env (optional for low-volume runs)
const API_KEY = (process.env.PAGESPEED_API_KEY || '').trim() || undefined;

// Initialize PageSpeed API
const pagespeed = google.pagespeedonline({
  version: 'v5',
  auth: API_KEY
});

const URLS_TO_TEST = [
  'https://imagedownloader.org/',
  'https://imagedownloader.org/chrome-extension',
  'https://imagedownloader.org/blog/best-image-downloader-chrome-extensions',
  'https://imagedownloader.org/blog/how-to-download-images-from-any-website',
  'https://imagedownloader.org/blog/how-to-save-instagram-photos',
  'https://imagedownloader.org/blog/how-to-download-pinterest-images'
];

// Delay helper to avoid rate limits
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function runPageSpeedTests() {
  console.log(`\nStarting Core Web Vitals Analysis for ${URLS_TO_TEST.length} URLs (Mobile Strategy)...\n`);
  
  const results = [];

  for (const url of URLS_TO_TEST) {
    console.log(`Analyzing: ${url}`);
    
    try {
      const response = await pagespeed.pagespeedapi.runpagespeed({
        url: url,
        strategy: 'MOBILE', // Mobile speed is what Google uses for ranking
        category: ['PERFORMANCE', 'SEO']
      });

      const lighthouse = response.data.lighthouseResult;
      const categories = lighthouse.categories;
      const metrics = lighthouse.audits;

      const performanceScore = Math.round(categories.performance.score * 100);
      const seoScore = Math.round(categories.seo.score * 100);
      
      // Core Web Vitals
      const lcp = metrics['largest-contentful-paint'].displayValue; // Largest Contentful Paint
      const cls = metrics['cumulative-layout-shift'].displayValue; // Cumulative Layout Shift
      const tbt = metrics['total-blocking-time'].displayValue; // Total Blocking Time

      console.log(`  -> Performance: ${performanceScore}/100 | SEO: ${seoScore}/100`);
      console.log(`  -> LCP: ${lcp} | CLS: ${cls} | TBT: ${tbt}`);
      
      results.push({
        url,
        performanceScore,
        seoScore,
        lcp,
        cls,
        tbt
      });

      // Wait 3 seconds between requests to avoid hitting rate limits without an API key
      await sleep(3000);

    } catch (error) {
        console.error(`  -> ❌ ERROR analyzing ${url}: ${error.message}`);
    }
  }

  // Save to CSV
  console.log('\n=== ANALYSIS COMPLETE ===');
  const csvContent = 'URL,Performance Score,SEO Score,Largest Contentful Paint (LCP),Cumulative Layout Shift (CLS),Total Blocking Time (TBT)\n' + 
    results.map(r => `"${r.url}",${r.performanceScore},${r.seoScore},"${r.lcp}","${r.cls}","${r.tbt}"`).join('\n');
    
  const reportPath = path.join(__dirname, '..', 'pagespeed-report.csv');
  await fs.writeFile(reportPath, csvContent);
  console.log(`✅ Full report saved to ${reportPath}`);
  
  // Provide advice
  const slowPages = results.filter(r => r.performanceScore < 90);
  if (slowPages.length > 0) {
      console.log('\n⚠️ ACTION REQUIRED: Google considers scores below 90 as needing improvement.');
      console.log('To improve your scores:');
      console.log('1. Convert heavy images to WebP format.');
      console.log('2. Lazy-load images below the fold.');
      console.log('3. Ensure Cloudflare caching is fully enabled.');
  }
}

runPageSpeedTests();
