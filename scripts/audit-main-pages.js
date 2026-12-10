import fs from 'fs';
import path from 'path';

const filesToAudit = [
  'chrome-extension.html',
  'firefox-extension.html',
  'edge-extension.html',
  'brave-extension.html',
  'opera-extension.html',
  'mobile-app.html',
  'image-downloader.html',
  'image-downloader-online.html',
  'bulk-image-downloader.html',
  'pricing.html',
  'about.html',
  'contact.html'
];

async function main() {
  console.log("🚀 Starting SEO & Accessibility Audit for Main Pages...");
  let allGood = true;

  for (const filename of filesToAudit) {
    const filePath = path.join(process.cwd(), filename);
    
    if (!fs.existsSync(filePath)) {
      console.error("[WARNING] File " + filename + " not found!");
      continue;
    }

    let html = fs.readFileSync(filePath, 'utf-8');
    let hasChanges = false;
    
    console.log("\\n--- Auditing " + filename + " ---");

    // 1. Check Title
    const titleMatch = html.match(/<title>(.*?)<\/title>/i);
    if (!titleMatch) {
      console.log("❌ Missing <title> tag");
      allGood = false;
    } else {
      const titleLen = titleMatch[1].length;
      if (titleLen < 30 || titleLen > 70) {
        console.log("⚠️ Title length is " + titleLen + " chars (ideal is 50-60): " + titleMatch[1]);
      } else {
        console.log("✅ Title: " + titleMatch[1]);
      }
    }

    // 2. Check Meta Description
    const descMatch = html.match(/<meta\s+name=["']description["']\s+content=["'](.*?)["']/i);
    if (!descMatch) {
      console.log("❌ Missing meta description");
      allGood = false;
    } else {
      const descLen = descMatch[1].length;
      if (descLen < 100 || descLen > 165) {
        console.log("⚠️ Description length is " + descLen + " chars (ideal is 150-160)");
      } else {
        console.log("✅ Meta Description OK");
      }
    }

    // 3. Check H1
    const h1Matches = html.match(/<h1[^>]*>.*?<\/h1>/gis);
    if (!h1Matches) {
      console.log("❌ Missing <h1> tag");
      allGood = false;
    } else if (h1Matches.length > 1) {
      console.log("❌ Multiple <h1> tags found (" + h1Matches.length + ")");
      allGood = false;
    } else {
      console.log("✅ Exactly one H1 tag found.");
    }

    // 4. Auto-Fix SVGs for Accessibility
    const originalHtml = html;
    html = html.replace(/<svg(?![^>]*aria-hidden)[^>]*>/g, (match) => {
      hasChanges = true;
      return match.replace('<svg', '<svg aria-hidden="true"');
    });

    if (hasChanges) {
      console.log('🔧 Applied Accessibility Fix: Added aria-hidden="true" to SVGs.');
      fs.writeFileSync(filePath, html, 'utf-8');
    } else {
      console.log("✅ SVGs are already accessible.");
    }

    // 5. Check images for missing alt tags
    const imgRegex = /<img[^>]+>/g;
    let missingAltCount = 0;
    let match;
    while ((match = imgRegex.exec(html)) !== null) {
      if (!match[0].includes('alt=')) {
        missingAltCount++;
      }
    }
    if (missingAltCount > 0) {
      console.log("❌ Found " + missingAltCount + " <img> tags missing 'alt' attributes.");
      allGood = false;
    } else {
      console.log("✅ All <img> tags have 'alt' attributes.");
    }
  }

  console.log("\\n==============================");
  if (allGood) {
    console.log("✅ All pages passed strict SEO checks!");
  } else {
    console.log("⚠️ Review the warnings/errors above.");
  }
}

main().catch(console.error);
