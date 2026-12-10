import { google } from 'googleapis';
import { authorize } from './auth.js';

const SITE_URL = 'sc-domain:imagedownloader.org'; // Or 'https://imagedownloader.org/'
const SITEMAP_URL = 'https://imagedownloader.org/sitemap.xml';

async function submitSitemap() {
  console.log('Authenticating...');
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  console.log(`\nSubmitting sitemap ${SITEMAP_URL} for property ${SITE_URL}...`);
  
  try {
    await searchconsole.sitemaps.submit({
      siteUrl: SITE_URL,
      feedpath: SITEMAP_URL,
    });
    
    console.log('\n✅ Sitemap submitted successfully!');
    
    // Check its status
    console.log('Checking sitemap status...');
    const response = await searchconsole.sitemaps.get({
        siteUrl: SITE_URL,
        feedpath: SITEMAP_URL
    });
    
    const sitemap = response.data;
    console.log(`- Last submitted: ${sitemap.lastSubmitted || 'N/A'}`);
    console.log(`- Last downloaded by Google: ${sitemap.lastDownloaded || 'N/A'}`);
    console.log(`- Warnings: ${sitemap.warnings || 0}`);
    console.log(`- Errors: ${sitemap.errors || 0}`);

  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
  }
}

submitSitemap();
