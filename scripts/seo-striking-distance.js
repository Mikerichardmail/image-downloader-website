import { google } from 'googleapis';
import { authorize } from './auth.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ⚠️ REPLACE THIS WITH YOUR EXACT SEARCH CONSOLE PROPERTY URL
const SITE_URL = 'sc-domain:imagedownloader.org'; // Or 'https://imagedownloader.org/'

async function findStrikingDistanceKeywords() {
  console.log('Authenticating...');
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  console.log(`\nFetching Search Analytics data for ${SITE_URL}...`);
  
  // Get data for the last 30 days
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

    console.log(`\nFound ${rows.length} total queries. Filtering for "Striking Distance" (Positions 11-20)...`);

    const strikingDistance = rows.filter(row => row.position >= 11 && row.position <= 20)
                                 .sort((a, b) => b.impressions - a.impressions); // Sort by highest impressions

    if (strikingDistance.length === 0) {
      console.log('No striking distance keywords found.');
      return;
    }

    console.log('\n=== STRIKING DISTANCE OPPORTUNITIES ===');
    console.log('These queries rank on Page 2. A small optimization can push them to Page 1!\n');
    
    console.log('Query'.padEnd(40) | 'Position'.padEnd(10) | 'Impressions'.padEnd(15) | 'Page');
    console.log('-'.repeat(100));
    
    strikingDistance.slice(0, 50).forEach(row => {
      const query = row.keys[1];
      const page = row.keys[0];
      const pos = row.position.toFixed(1);
      
      console.log(`${query.padEnd(40).substring(0, 40)} | ${pos.padEnd(10)} | ${row.impressions.toString().padEnd(15)} | ${page}`);
    });
    
    // Save to CSV for the user
    const csvContent = 'Query,Page,Position,Impressions,Clicks,CTR\n' + 
      strikingDistance.map(r => `"${r.keys[1]}","${r.keys[0]}",${r.position},${r.impressions},${r.clicks},${r.ctr}`).join('\n');
      
    const reportPath = path.join(__dirname, '..', 'striking-distance-report.csv');
    await fs.writeFile(reportPath, csvContent);
    console.log(`\n✅ Full report saved to ${reportPath}`);
    console.log('Action Item: Add these exact queries to the H1, H2, or body text of the corresponding pages.');

  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
    if (error.code === 403) {
      console.log('Permission Denied. Make sure SITE_URL exactly matches your Search Console property.');
    }
  }
}

findStrikingDistanceKeywords();
