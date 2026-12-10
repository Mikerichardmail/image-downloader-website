import fs from 'fs';
import path from 'path';

// We'll use the native fetch API to query Google Suggest
// This doesn't require an API key and is great for finding long-tail auto-complete queries.
const getSuggestions = async (query) => {
  const url = `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`;
  try {
    const response = await fetch(url);
    const data = await response.json();
    return data[1] || [];
  } catch (error) {
    console.error(`Error fetching suggestions for "${query}":`, error.message);
    return [];
  }
};

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const SEED_KEYWORDS = [
  "image downloader",
  "bulk image downloader",
  "download all images from page",
  "extract images from website",
  "download background images",
  "image extractor extension",
  "save all images chrome",
  "download instagram images",
  "pinterest image downloader",
  "download high resolution images from website"
];

const ALPHABET = "abcdefghijklmnopqrstuvwxyz".split('');

const PREFIXES = [
  "how to ",
  "best ",
  "free ",
  "fast ",
  "chrome extension for "
];

const SUFFIXES = [
  " online",
  " free",
  " extension",
  " software",
  " script"
];

async function main() {
  console.log("🚀 Starting Long-Tail Keyword Discovery...");
  const uniqueKeywords = new Set();
  
  // 1. Base Seeds
  for (const seed of SEED_KEYWORDS) {
    console.log(`[SEED] Fetching: ${seed}`);
    const suggestions = await getSuggestions(seed);
    suggestions.forEach(k => uniqueKeywords.add(k.toLowerCase()));
    await delay(200);
  }

  // 2. Alphabet Soup (Seed + a, b, c...)
  for (const seed of SEED_KEYWORDS) {
    for (const letter of ALPHABET) {
      const query = `${seed} ${letter}`;
      console.log(`[ALPHABET SOUP] Fetching: ${query}`);
      const suggestions = await getSuggestions(query);
      suggestions.forEach(k => uniqueKeywords.add(k.toLowerCase()));
      await delay(150);
    }
  }

  // 3. Modifiers (Prefixes)
  for (const seed of [SEED_KEYWORDS[0], SEED_KEYWORDS[1], SEED_KEYWORDS[3]]) {
      for (const prefix of PREFIXES) {
          const query = `${prefix}${seed}`;
          console.log(`[PREFIX] Fetching: ${query}`);
          const suggestions = await getSuggestions(query);
          suggestions.forEach(k => uniqueKeywords.add(k.toLowerCase()));
          await delay(150);
      }
  }

  // 4. Modifiers (Suffixes)
   for (const seed of [SEED_KEYWORDS[0], SEED_KEYWORDS[1], SEED_KEYWORDS[3]]) {
      for (const suffix of SUFFIXES) {
          const query = `${seed}${suffix}`;
          console.log(`[SUFFIX] Fetching: ${query}`);
          const suggestions = await getSuggestions(query);
          suggestions.forEach(k => uniqueKeywords.add(k.toLowerCase()));
          await delay(150);
      }
  }

  // Filter out irrelevant or overly broad terms
  const filteredKeywords = Array.from(uniqueKeywords).filter(k => {
    // Basic quality filters
    if (k.length < 15) return false; // Too short to be long-tail
    if (!k.includes("image") && !k.includes("photo") && !k.includes("picture")) return false; // Must be relevant
    
    // Negative keywords
    const negatives = ["video", "mp3", "movie", "song", "youtube", "apk", "crack", "torrent", "android", "ios", "iphone"];
    if (negatives.some(n => k.includes(n))) return false;

    return true;
  });

  // Sort by length descending (usually longer = longer tail)
  filteredKeywords.sort((a, b) => b.length - a.length);

  console.log(`\n✅ Found ${filteredKeywords.length} high-quality long-tail keywords!`);

  // Save to CSV
  let csvContent = "Keyword,Word_Count,Intent_Type\n";
  
  for (const keyword of filteredKeywords) {
      const words = keyword.split(' ').length;
      let intent = "Informational";
      if (keyword.includes("how to") || keyword.includes("guide")) intent = "Informational";
      else if (keyword.includes("best") || keyword.includes("top") || keyword.includes("vs")) intent = "Commercial";
      else if (keyword.includes("download") || keyword.includes("extension") || keyword.includes("tool") || keyword.includes("free")) intent = "Transactional";

      // Escape quotes if needed
      const escapedKeyword = keyword.replace(/"/g, '""');
      csvContent += `"${escapedKeyword}",${words},${intent}\n`;
  }

  const outPath = path.join(process.cwd(), 'long-tail-keywords-master.csv');
  fs.writeFileSync(outPath, csvContent, 'utf-8');
  console.log(`💾 Saved to ${outPath}`);

  // Generate a Markdown report for easy reading
  let mdContent = `# 🚀 Long-Tail Keyword Strategy Master List\n\n`;
  mdContent += `Generated ${filteredKeywords.length} highly-targeted, long-tail keywords suitable for in-depth 1,500+ word blog posts.\n\n`;
  
  mdContent += `## 💡 Top 20 Transactional Keywords (High Intent)\n`;
  const transactional = filteredKeywords.filter(k => k.includes("download") || k.includes("extension") || k.includes("tool")).slice(0, 20);
  transactional.forEach(k => mdContent += `- **${k}**\n`);

  mdContent += `\n## 📚 Top 20 Informational / "How To" Keywords (Great for Guides)\n`;
  const informational = filteredKeywords.filter(k => k.includes("how to")).slice(0, 20);
  informational.forEach(k => mdContent += `- **${k}**\n`);

  mdContent += `\n## 🏆 Top 20 Commercial Keywords (Comparisons & Reviews)\n`;
  const commercial = filteredKeywords.filter(k => k.includes("best") || k.includes("alternative")).slice(0, 20);
  commercial.forEach(k => mdContent += `- **${k}**\n`);
  
  mdContent += `\n*See \`long-tail-keywords-master.csv\` for the full list of ${filteredKeywords.length} keywords.*`;

  const mdPath = path.join(process.cwd(), 'LONG_TAIL_STRATEGY.md');
  fs.writeFileSync(mdPath, mdContent, 'utf-8');
  console.log(`📄 Generated markdown report at ${mdPath}`);
}

main().catch(console.error);
