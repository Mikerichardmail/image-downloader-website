import { google } from 'googleapis';
import { authorize } from './auth.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ⚠️ REPLACE THIS WITH YOUR EXACT SEARCH CONSOLE PROPERTY URL
const SITE_URL = 'sc-domain:imagedownloader.org'; // Or 'https://imagedownloader.org/'

async function findLowCTRKeywords() {
  console.log('Authenticating...');
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  console.log(`\nFetching Search Analytics data for ${SITE_URL}...`);
  
  const endDate = new Date();
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - 30);
  const formatDate = (date) => date.toISOString().split('T')[0];

  try {
    const response = await searchconsole.searchanalytics.query({
      siteUrl: SITE_URL,
      requestBody: {
        startDate: formatDate(startDate),
        endDate: formatDate(endDate),
        dimensions: ['page', 'query'],
        rowLimit: 5000,
      }
    });

    const rows = response.data.rows || [];
    
    if (rows.length === 0) {
      console.log('No data found for the last 30 days.');
      return;
    }

    // Filter for: Page 1 rankings (pos <= 10), decent impressions (>50), but low CTR (< 3%)
    const lowCTR = rows.filter(row => row.position <= 10 && row.impressions >= 50 && row.ctr < 0.03)
                       .sort((a, b) => b.impressions - a.impressions);

    if (lowCTR.length === 0) {
      console.log('No significant low CTR opportunities found.');
      return;
    }

    console.log('\n=== LOW CTR OPPORTUNITIES ===');
    console.log('These queries rank on Page 1 but users aren\'t clicking. Improve the <title> and <meta description>!\n');
    
    console.log('Query'.padEnd(35) | 'Position'.padEnd(10) | 'CTR'.padEnd(10) | 'Impressions'.padEnd(15) | 'Page');
    console.log('-'.repeat(100));
    
    lowCTR.slice(0, 50).forEach(row => {
      const query = row.keys[1];
      const page = row.keys[0];
      const pos = row.position.toFixed(1);
      const ctr = (row.ctr * 100).toFixed(2) + '%';
      
      console.log(`${query.padEnd(35).substring(0, 35)} | ${pos.padEnd(10)} | ${ctr.padEnd(10)} | ${row.impressions.toString().padEnd(15)} | ${page}`);
    });
    
    // Save to CSV for the user
    const csvContent = 'Query,Page,Position,CTR,Impressions,Clicks\n' + 
      lowCTR.map(r => `"${r.keys[1]}","${r.keys[0]}",${r.position},${r.ctr},${r.impressions},${r.clicks}`).join('\n');
      
    const reportPath = path.join(__dirname, '..', 'low-ctr-report.csv');
    await fs.writeFile(reportPath, csvContent);
    console.log(`\n✅ Full report saved to ${reportPath}`);
    console.log('Action Item: Rewrite the <title> and <meta description> for these pages to make them more clickable.');

  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
  }
}

findLowCTRKeywords();
