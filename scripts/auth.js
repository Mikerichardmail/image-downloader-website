import { google } from 'googleapis';
import fs from 'fs/promises';
import readline from 'readline';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// The credentials file should be in the root directory
const ROOT_DIR = path.join(__dirname, '..');
const CREDENTIALS_PATH = path.join(ROOT_DIR, 'oauth-credentials.json');
const TOKEN_PATH = path.join(ROOT_DIR, 'token.json');

// We need both readonly (for analytics/inspection) and sitemaps (for submitting) scopes
const SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/webmasters'
];

export async function authorize() {
  let content;
  try {
    content = await fs.readFile(CREDENTIALS_PATH, 'utf8');
  } catch (error) {
    console.error(`\n❌ Error reading credentials file at ${CREDENTIALS_PATH}`);
    console.error('Make sure you have downloaded your oauth-credentials.json from Google Cloud Console.\n');
    throw error;
  }

  const credentials = JSON.parse(content);
  // Support both 'web' and 'installed' types of credentials
  const { client_secret, client_id, redirect_uris } = credentials.web || credentials.installed;
  
  // Use the first redirect URI, or default to localhost if none provided
  const redirectUri = (redirect_uris && redirect_uris[0]) || 'http://localhost:3000/oauth2callback';
  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, redirectUri);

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
  console.log('3. You will be redirected. If it fails to load, copy the URL from your browser.');
  console.log('4. Look for the "code=" parameter in the URL and copy its value.');
  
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
        console.log('✅ Token stored to', TOKEN_PATH);
        resolve(oAuth2Client);
      } catch (error) {
        console.error('❌ Error retrieving access token', error);
        reject(error);
      }
    });
  });
}
