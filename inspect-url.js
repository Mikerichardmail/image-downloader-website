import { google } from 'googleapis';
import fs from 'fs/promises';
import readline from 'readline';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CREDENTIALS_PATH = path.join(__dirname, 'oauth-credentials.json');
const TOKEN_PATH = path.join(__dirname, 'token.json');
const SCOPES = ['https://www.googleapis.com/auth/webmasters.readonly'];

// ⚠️ REPLACE THESE TWO VALUES BEFORE RUNNING!
// SITE_URL: Your property exactly as it appears in Search Console 
// (e.g., 'sc-domain:yourdomain.com' or 'https://www.yourdomain.com/')
const SITE_URL = 'https://imagedownloader.org/'; 

// URL_TO_INSPECT: The specific page you want to know about
const URL_TO_INSPECT = 'https://imagedownloader.org/';


async function authorize() {
  const content = await fs.readFile(CREDENTIALS_PATH, 'utf8');
  const credentials = JSON.parse(content);
  const { client_secret, client_id } = credentials.web;
  
  const redirect_uris = ['http://localhost:3000/oauth2callback'];
  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);

  try {
    const token = await fs.readFile(TOKEN_PATH, 'utf8');
    oAuth2Client.setCredentials(JSON.parse(token));
    return oAuth2Client;
  } catch (err) {
    return await getNewToken(oAuth2Client);
  }
}

async function getNewToken(oAuth2Client) {
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
  });
  console.log('1. Click this link to authorize the app:\n\n', authUrl, '\n');
  console.log('2. Log in and allow access.');
  console.log('3. You will be redirected to a broken page that looks like http://localhost:3000/oauth2callback?code=4/0AeaY...');
  console.log('4. Copy ONLY the code part (everything after "code=" and before any other "&")');
  
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  
  return new Promise((resolve, reject) => {
    rl.question('\nPaste the code here: ', async (code) => {
      rl.close();
      // Decode the code if the user pasted the entire URL by accident
      if (code.includes('code=')) {
          code = new URL(code).searchParams.get('code');
      }
      try {
        const { tokens } = await oAuth2Client.getToken(code);
        oAuth2Client.setCredentials(tokens);
        await fs.writeFile(TOKEN_PATH, JSON.stringify(tokens));
        console.log('Token stored to', TOKEN_PATH);
        resolve(oAuth2Client);
      } catch (error) {
        console.error('Error retrieving access token', error);
        reject(error);
      }
    });
  });
}

async function inspectUrl() {
  const auth = await authorize();
  const searchconsole = google.searchconsole({ version: 'v1', auth });

  console.log(`\nInspecting URL: ${URL_TO_INSPECT}...`);
  try {
    const response = await searchconsole.urlInspection.index.inspect({
      requestBody: {
        inspectionUrl: URL_TO_INSPECT,
        siteUrl: SITE_URL,
      }
    });

    const result = response.data.inspectionResult;
    const indexStatus = result.indexStatusResult;

    console.log('\n=== INDEX STATUS ===');
    console.log(`Verdict:         ${indexStatus.verdict}`);
    console.log(`Coverage State:  ${indexStatus.coverageState}`);
    console.log(`Last Crawled:    ${indexStatus.lastCrawlTime || 'Never'}`);
    console.log(`Page Fetch:      ${indexStatus.pageFetchState}`);
    
    if (indexStatus.coverageState && indexStatus.coverageState.includes('not indexed')) {
        console.log('\n💡 WHY IS IT NOT INDEXED?');
        console.log(`Google's exact reason: "${indexStatus.coverageState}"\n`);
        
        // Explain common reasons
        if (indexStatus.coverageState.includes('Crawled')) {
            console.log('Meaning: Google visited the page but decided the content wasn\'t useful or high-quality enough to put in search results right now.');
            console.log('Fix: Improve the content on the page. Make it more unique and valuable.');
        } else if (indexStatus.coverageState.includes('Discovered')) {
            console.log('Meaning: Google knows the page exists but hasn\'t visited it yet. They might be delaying it to not overload your server.');
            console.log('Fix: Usually just wait. Ensuring internal links point to this page helps.');
        } else if (indexStatus.coverageState.includes('redirect')) {
            console.log('Meaning: This page redirects to another page. Google indexes the final destination.');
            console.log('Fix: Usually working as intended. No action needed unless it shouldn\'t redirect.');
        } else if (indexStatus.coverageState.includes('Duplicate')) {
            console.log('Meaning: Google thinks this page is a duplicate of another page on your site.');
            console.log('Fix: Use a "canonical" tag on this page pointing to the main version you want indexed.');
        } else if (indexStatus.coverageState.includes('Blocked by robots.txt')) {
             console.log('Meaning: Your robots.txt file is explicitly telling Google not to crawl this page.');
             console.log('Fix: Check your robots.txt file and remove the block if you want it indexed.');
        } else if (indexStatus.coverageState.includes('noindex')) {
             console.log('Meaning: The page has a "noindex" meta tag.');
             console.log('Fix: Remove the <meta name="robots" content="noindex"> tag from the HTML code.');
        } else if (indexStatus.coverageState.includes('Not found (404)')) {
             console.log('Meaning: The page is returning a 404 error (it doesn\'t exist).');
             console.log('Fix: Ensure the page is live, or redirect the old URL to a working page.');
        }
    } else {
        console.log('\n✅ Good news! This page should be indexed.');
    }

  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
    if (error.message.includes('permission denied') || error.message.includes('Forbidden')) {
        console.log('Make sure:');
        console.log('1. You logged in with the Google Account that owns the site.');
        console.log('2. The SITE_URL variable exactly matches your property in Search Console.');
    } else if (error.message.includes('Inspection failed')) {
        console.log('Make sure URL_TO_INSPECT is a valid URL belonging to SITE_URL.');
    }
  }
}

inspectUrl();
