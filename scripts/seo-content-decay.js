import { google } from 'googleapis';
import { authorize } from './auth.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SITE_URL = 'sc-domain:imagedownloader.org'; // Or 'https://imagedownloader.org/'

async function findContentDecay() {
  console.log('Authenticating...');
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  const formatDate = (date) => date.toISOString().split('T')[0];

  // Current Period: Last 30 days
  const currentEnd = new Date();
  const currentStart = new Date();
  currentStart.setDate(currentStart.getDate() - 30);

  // Previous Period: 30 days before the current period
  const previousEnd = new Date(currentStart);
  previousEnd.setDate(previousEnd.getDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setDate(previousStart.getDate() - 30);

  console.log(`Fetching data for Current Period: ${formatDate(currentStart)} to ${formatDate(currentEnd)}`);
  console.log(`Fetching data for Previous Period: ${formatDate(previousStart)} to ${formatDate(previousEnd)}`);

  try {
    // 1. Get current period data
    const currentResponse = await searchconsole.searchanalytics.query({
      siteUrl: SITE_URL,
      requestBody: {
        startDate: formatDate(currentStart),
        endDate: formatDate(currentEnd),
        dimensions: ['page'],
      }
    });

    // 2. Get previous period data
    const previousResponse = await searchconsole.searchanalytics.query({
      siteUrl: SITE_URL,
      requestBody: {
        startDate: formatDate(previousStart),
        endDate: formatDate(previousEnd),
        dimensions: ['page'],
      }
    });

    const currentRows = currentResponse.data.rows || [];
    const previousRows = previousResponse.data.rows || [];

    // Map previous data for easy lookup
    const previousDataMap = {};
    previousRows.forEach(row => {
      previousDataMap[row.keys[0]] = row.clicks;
    });

    const decayList = [];

    currentRows.forEach(row => {
      const page = row.keys[0];
      const currentClicks = row.clicks;
      const previousClicks = previousDataMap[page] || 0;

      // Calculate decay if there were clicks in the previous period
      if (previousClicks > 0) {
        const difference = currentClicks - previousClicks;
        const percentChange = (difference / previousClicks) * 100;

        // Flag if traffic dropped by more than 15% and lost at least 10 clicks
        if (percentChange <= -15 && difference <= -10) {
          decayList.push({
            page,
            currentClicks,
            previousClicks,
            difference,
            percentChange
          });
        }
      }
    });

    if (decayList.length === 0) {
      console.log('\n✅ Good news! No significant content decay found.');
      return;
    }

    // Sort by largest absolute drop in clicks
    decayList.sort((a, b) => a.difference - b.difference);

    console.log('\n=== CONTENT DECAY ALERT ===');
    console.log('These pages are losing traffic compared to the previous 30 days. They may need a content update.\n');
    
    decayList.forEach(item => {
      console.log(`${item.page}`);
      console.log(`   Clicks: ${item.currentClicks} (was ${item.previousClicks}) -> ${item.percentChange.toFixed(1)}% drop\n`);
    });

    // Save to CSV
    const csvContent = 'Page,Current Clicks,Previous Clicks,Difference,Percent Change\n' + 
      decayList.map(r => `"${r.page}",${r.currentClicks},${r.previousClicks},${r.difference},${r.percentChange.toFixed(2)}%`).join('\n');
      
    const reportPath = path.join(__dirname, '..', 'content-decay-report.csv');
    await fs.writeFile(reportPath, csvContent);
    console.log(`✅ Full report saved to ${reportPath}`);
    console.log('Action Item: Review these pages, add fresh content, update dates to 2026, and improve keyword targeting.');

  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
  }
}

findContentDecay();
