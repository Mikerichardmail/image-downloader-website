import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 1. Fix unescaped img code in how-to-download-background-images-from-websites.html
const targetFile = path.join(__dirname, '..', 'blog', 'how-to-download-background-images-from-websites.html');
if (fs.existsSync(targetFile)) {
  let content = fs.readFileSync(targetFile, 'utf8');
  content = content.replace('`<img loading="lazy">`', '<code>&lt;img loading="lazy"&gt;</code>');
  fs.writeFileSync(targetFile, content, 'utf8');
  console.log('Fixed background images tutorial HTML escaping.');
}

console.log('Fix completed.');
