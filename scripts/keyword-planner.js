import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Seed categories targeted specifically to imagedownloader.org
const SEED_QUERIES = [
  // Bulk / Online Tool Intent
  'how to bulk download images from',
  'download all images from website',
  'best bulk image downloader',
  'image downloader online free',
  
  // Platform-Specific High Volume
  'download images from instagram',
  'how to download pinterest images in bulk',
  'download all product images from amazon',
  'bulk download images from shopify',
  'download full resolution images from twitter',
  'download images from etsy',
  'save images from aliexpress',
  
  // Technical / Problem-Solving Intent (High Conversion to Browser Extensions)
  'download images without right clicking',
  'download images when right click is disabled',
  'bulk webp to jpg image downloader',
  'image scraper for designers'
];

async function fetchGoogleSuggestions(query) {
  const url = `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return data[1] || [];
  } catch (err) {
    return [];
  }
}

// Intent Classifier & Ranking Score Formula
function scoreKeyword(keyword) {
  let score = 50;
  const kw = keyword.toLowerCase();

  // High Buyer / Download Intent (+30)
  if (kw.includes('extension') || kw.includes('chrome') || kw.includes('firefox') || kw.includes('tool') || kw.includes('app')) {
    score += 25;
  }
  if (kw.includes('bulk') || kw.includes('all images') || kw.includes('multiple')) {
    score += 20;
  }
  if (kw.includes('how to') || kw.includes('step by step') || kw.includes('guide')) {
    score += 15;
  }
  if (kw.includes('without right clicking') || kw.includes('disabled') || kw.includes('high quality') || kw.includes('original')) {
    score += 20;
  }

  // Length optimization (Long-tail keywords between 4 and 8 words are easiest to rank on Page 1)
  const wordCount = kw.split(/\s+/).length;
  if (wordCount >= 4 && wordCount <= 8) {
    score += 15;
  } else if (wordCount > 8) {
    score += 5;
  }

  return Math.min(score, 100);
}

function determineIntent(keyword) {
  const kw = keyword.toLowerCase();
  if (kw.includes('best') || kw.includes('pro') || kw.includes('extension') || kw.includes('addon') || kw.includes('chrome')) {
    return 'Commercial / Extension Download';
  }
  if (kw.includes('how to') || kw.includes('guide') || kw.includes('way') || kw.includes('tutorial')) {
    return 'Informational / How-To (Featured Snippet)';
  }
  return 'Tool / Utility Search';
}

function generateSlug(keyword) {
  return keyword.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

async function runKeywordPlanner() {
  console.log('====================================================');
  console.log('  GOOGLE KEYWORD PLANNER & INTENT DISCOVERY ENGINE');
  console.log('  Target: imagedownloader.org (Max SEO Ranking)');
  console.log('====================================================\n');

  console.log(`Analyzing ${SEED_QUERIES.length} core seed topics across Google Search network...\n`);

  const keywordMap = new Map();

  for (const seed of SEED_QUERIES) {
    process.stdout.write(`Fetching queries for: "${seed}"... `);
    const suggestions = await fetchGoogleSuggestions(seed);
    console.log(`${suggestions.length} variations found.`);

    for (const item of suggestions) {
      if (!keywordMap.has(item)) {
        const score = scoreKeyword(item);
        const intent = determineIntent(item);
        const slug = generateSlug(item);
        keywordMap.set(item, { keyword: item, score, intent, slug });
      }
    }

    // Gentle delay to avoid triggering rate limits
    await new Promise(r => setTimeout(r, 400));
  }

  const allKeywords = Array.from(keywordMap.values()).sort((a, b) => b.score - a.score);

  console.log(`\nDiscovered ${allKeywords.length} unique high-intent search queries.`);
  console.log('\nTop 10 High-Priority SEO Targets for 1,500-Word Blogs:\n');
  console.log('Rank | Score | Intent | Target Keyword');
  console.log('-'.repeat(80));

  allKeywords.slice(0, 10).forEach((item, index) => {
    console.log(
      `${(index + 1).toString().padEnd(4)} | ` +
      `${item.score.toString().padEnd(5)} | ` +
      `${item.intent.padEnd(30).substring(0, 30)} | ` +
      `${item.keyword}`
    );
  });

  // Save to CSV
  const csvHeader = 'Keyword,Score,Intent,Target Slug,Word Count Target,Primary CTA\n';
  const csvRows = allKeywords.map(k => 
    `"${k.keyword.replace(/"/g, '""')}",${k.score},"${k.intent}","/blog/${k.slug}",1500,"Chrome Extension & Web Tool"`
  ).join('\n');

  const outputPath = path.join(__dirname, '..', 'keyword-opportunities.csv');
  fs.writeFileSync(outputPath, csvHeader + csvRows, 'utf8');
  console.log(`\n✅ Full prioritized keyword report exported to: ${outputPath}`);

  return allKeywords;
}

runKeywordPlanner();
