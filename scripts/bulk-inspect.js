import { google } from 'googleapis';
import { authorize } from './auth.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SITE_URL = 'sc-domain:imagedownloader.org'; // Or 'https://imagedownloader.org/'

// Define your critical URLs to inspect (or you could parse this from sitemap.xml in a more advanced version)
const URLS_TO_INSPECT = [
  'https://imagedownloader.org/',
  'https://imagedownloader.org/chrome-extension',
  'https://imagedownloader.org/firefox-extension',
  'https://imagedownloader.org/pricing',
  'https://imagedownloader.org/about',
  'https://imagedownloader.org/blog/how-to-download-images-from-any-website',
  'https://imagedownloader.org/blog/best-image-downloader-chrome-extensions'
];

// Helper to delay between API calls to avoid rate limits
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function bulkInspectUrls() {
  console.log('Authenticating...');
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  console.log(`\nStarting Bulk URL Inspection for ${URLS_TO_INSPECT.length} URLs...\n`);
  
  const results = [];

  for (const url of URLS_TO_INSPECT) {
    console.log(`Inspecting: ${url}`);
    
    try {
      const response = await searchconsole.urlInspection.index.inspect({
        requestBody: {
          inspectionUrl: url,
          siteUrl: SITE_URL,
        }
      });

      const result = response.data.inspectionResult;
      const indexStatus = result.indexStatusResult;
      
      const verdict = indexStatus.verdict; // 'PASS', 'FAIL', etc.
      const coverageState = indexStatus.coverageState;

      console.log(`  -> Verdict: ${verdict} | State: ${coverageState}`);
      
      results.push({
        url,
        verdict,
        coverageState,
        lastCrawled: indexStatus.lastCrawlTime || 'Never'
      });
      
      // Wait 1 second between requests to respect quota (2000 queries per minute usually, but better safe)
      await sleep(1000);

    } catch (error) {
        console.error(`  -> ❌ ERROR: ${error.message}`);
        results.push({
            url,
            verdict: 'ERROR',
            coverageState: error.message,
            lastCrawled: 'N/A'
        });
    }
  }

  // Save to CSV
  console.log('\n=== INSPECTION COMPLETE ===');
  const csvContent = 'URL,Verdict,Coverage State,Last Crawled\n' + 
    results.map(r => `"${r.url}","${r.verdict}","${r.coverageState}","${r.lastCrawled}"`).join('\n');
    
  const reportPath = path.join(__dirname, '..', 'bulk-inspect-report.csv');
  await fs.writeFile(reportPath, csvContent);
  console.log(`✅ Full report saved to ${reportPath}`);
  
  // Flag problems
  const problems = results.filter(r => r.verdict !== 'PASS');
  if (problems.length > 0) {
      console.log('\n⚠️ ATTENTION REQUIRED: The following URLs are not properly indexed:');
      problems.forEach(p => console.log(`- ${p.url} (${p.coverageState})`));
  }
}

bulkInspectUrls();
