import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Product seed categories mapped directly to imagedownloader.org features & Pro extensions
const PRODUCT_SEEDS = [
  // 1. Core Tool & Web Downloader (Targets Homepage: /)
  'bulk image downloader',
  'image downloader online free',
  'download all images from webpage',
  'extract images from url online',
  'save all images from website zip',
  'batch image downloader free',
  
  // 2. Browser Extensions (Targets /chrome-extension & /firefox-extension)
  'best image downloader chrome extension',
  'chrome extension to download all images',
  'bulk image downloader chrome',
  'image downloader firefox addon',
  'download images chrome extension zip',
  'image scraper extension chrome',
  
  // 3. E-Commerce & Dropshipper Audience (High Gumroad Pro Conversion)
  'how to download product images from shopify',
  'bulk download amazon product images',
  'download high resolution product images aliexpress',
  'how to save images from etsy shop',
  'bulk download ebay product images',
  'extract all images from ecommerce store',
  
  // 4. Social Media & HD Resolvers (Pro Feature: bypass thumbnails)
  'download original quality images from instagram',
  'how to download pinterest images in bulk',
  'download all images from pinterest board',
  'download full size images from twitter x',
  'bulk download images from discord channel',
  'how to download all images from reddit thread',
  
  // 5. Technical Features & Problem Solvers (Bypass right-click & format converters)
  'how to download images when right click is disabled',
  'download images from protected websites',
  'save images from website without right clicking',
  'bulk convert webp to jpg browser',
  'download lazy loaded images from website',
  'how to save background images from css'
];

async function fetchGoogleSuggestions(query) {
  const url = `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data[1] || [];
  } catch (err) {
    return [];
  }
}

function assignCategory(keyword) {
  const kw = keyword.toLowerCase();
  if (kw.includes('shopify') || kw.includes('amazon') || kw.includes('aliexpress') || kw.includes('product') || kw.includes('ecommerce') || kw.includes('etsy') || kw.includes('ebay')) {
    return 'E-Commerce & Dropshipping';
  }
  if (kw.includes('chrome') || kw.includes('extension') || kw.includes('firefox') || kw.includes('addon') || kw.includes('browser')) {
    return 'Browser Extensions (ImageMaster)';
  }
  if (kw.includes('instagram') || kw.includes('pinterest') || kw.includes('twitter') || kw.includes('discord') || kw.includes('reddit')) {
    return 'Social Media & HD Resolvers';
  }
  if (kw.includes('right click') || kw.includes('protected') || kw.includes('webp') || kw.includes('background') || kw.includes('lazy load')) {
    return 'Feature & Problem Solver (Pro)';
  }
  return 'Core Online Tool & Utility';
}

function assignFunnelTarget(category, keyword) {
  const kw = keyword.toLowerCase();
  if (category === 'Browser Extensions (ImageMaster)') return '/chrome-extension';
  if (category === 'E-Commerce & Dropshipping') return '/pricing (Pro $9.99)';
  if (category === 'Feature & Problem Solver (Pro)') return '/pricing (Pro $9.99)';
  if (kw.includes('online') || kw.includes('free') || kw.includes('url')) return '/ (Free Online Tool)';
  return '/blog/' + keyword.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-');
}

async function run() {
  console.log('================================================================');
  console.log('  PRODUCT-CENTRIC KEYWORD RESEARCH ENGINE');
  console.log('  Site: imagedownloader.org | Product: ImageMaster & Pro');
  console.log('================================================================\n');

  const keywordMap = new Map();

  for (const seed of PRODUCT_SEEDS) {
    process.stdout.write(`Analyzing product seed: "${seed}"... `);
    const suggestions = await fetchGoogleSuggestions(seed);
    console.log(`${suggestions.length} keywords found.`);

    // Add the seed itself
    if (!keywordMap.has(seed)) {
      const category = assignCategory(seed);
      keywordMap.set(seed, {
        keyword: seed,
        category,
        intent: seed.includes('how to') ? 'Informational / How-To' : 'Commercial / Tool',
        targetUrl: assignFunnelTarget(category, seed)
      });
    }

    // Add variations
    for (const item of suggestions) {
      if (!keywordMap.has(item)) {
        const category = assignCategory(item);
        keywordMap.set(item, {
          keyword: item,
          category,
          intent: item.includes('how to') ? 'Informational / How-To' : 'Commercial / Tool',
          targetUrl: assignFunnelTarget(category, item)
        });
      }
    }

    await new Promise(r => setTimeout(r, 250));
  }

  const allKeywords = Array.from(keywordMap.values());
  console.log(`\n✅ Successfully identified ${allKeywords.length} laser-targeted keywords for your products!`);

  // Group by category
  const grouped = {};
  allKeywords.forEach(k => {
    if (!grouped[k.category]) grouped[k.category] = [];
    grouped[k.category].push(k);
  });

  // 1. Save to CSV
  const csvHeader = 'Category,Keyword,Search Intent,Target Page / Funnel CTA\n';
  const csvRows = allKeywords.map(k => 
    `"${k.category}","${k.keyword.replace(/"/g, '""')}","${k.intent}","${k.targetUrl}"`
  ).join('\n');
  
  const csvPath = path.join(__dirname, '..', 'product-keywords-master.csv');
  fs.writeFileSync(csvPath, csvHeader + csvRows, 'utf8');
  console.log(`Saved CSV file to: ${csvPath}`);

  // 2. Save structured Markdown Strategy Document
  let mdContent = `# imagedownloader.org — Product & Website Master Keyword Plan\n\n`;
  mdContent += `Generated based on real Google search intent, specifically tailored to:\n`;
  mdContent += `- **Free Web Tool:** Online bulk image extractor at \`imagedownloader.org/\`\n`;
  mdContent += `- **Browser Extension:** ImageMaster (Chrome & Firefox)\n`;
  mdContent += `- **Commercial Pro License:** $9.99 Lifetime Pro on Gumroad\n\n`;
  mdContent += `---\n\n`;

  for (const [category, items] of Object.entries(grouped)) {
    mdContent += `## 📁 Category: ${category} (${items.length} Keywords)\n\n`;
    mdContent += `| # | Keyword | Search Intent | Target Funnel Page |\n`;
    mdContent += `| :-: | :-- | :-- | :-- |\n`;
    items.forEach((item, index) => {
      mdContent += `| ${index + 1} | **${item.keyword}** | ${item.intent} | \`${item.targetUrl}\` |\n`;
    });
    mdContent += `\n---\n\n`;
  }

  const mdPath = path.join(__dirname, '..', 'PRODUCT_KEYWORDS_STRATEGY.md');
  fs.writeFileSync(mdPath, mdContent, 'utf8');
  console.log(`Saved Master Strategy Document to: ${mdPath}`);
}

run();
