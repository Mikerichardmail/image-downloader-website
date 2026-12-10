import fs from 'fs';
import path from 'path';
import {
  DataForSeoClient,
  DEFAULT_DOMAIN,
  getDataForSeoConfig
} from '../lib/seo/dataforseo-client.js';

function parseArgs(argv) {
  const args = {
    mode: 'full',
    domain: DEFAULT_DOMAIN,
    url: `https://${DEFAULT_DOMAIN}/`,
    limit: 50,
    keywords: [],
    sandbox: undefined
  };

  for (const raw of argv) {
    if (raw === '--sandbox') {
      args.sandbox = true;
    } else if (raw.startsWith('--mode=')) {
      args.mode = raw.slice('--mode='.length).trim();
    } else if (raw.startsWith('--domain=')) {
      args.domain = raw.slice('--domain='.length).trim();
    } else if (raw.startsWith('--url=')) {
      args.url = raw.slice('--url='.length).trim();
    } else if (raw.startsWith('--limit=')) {
      args.limit = Number(raw.slice('--limit='.length)) || 50;
    } else if (raw.startsWith('--keywords=')) {
      args.keywords = raw
        .slice('--keywords='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return args;
}

function summarizeReportToMarkdown(report) {
  const lines = [
    `# DataForSEO Detailed Report (${report.domain})`,
    '',
    `- **Generated:** ${report.generatedAt}`,
    `- **Environment:** ${report.sandbox ? 'Sandbox (`sandbox.dataforseo.com`)' : 'Live (`api.dataforseo.com`)'}`,
    `- **Total API Cost:** $${Number(report.totalCost || 0).toFixed(4)}`,
    ''
  ];

  if (report.account) {
    lines.push('## Account Status');
    lines.push(`- **Login:** ${report.account.login || 'N/A'}`);
    lines.push(`- **Balance:** $${Number(report.account.balance ?? 0).toFixed(4)}`);
    lines.push('');
  }

  if (report.overview) {
    const org = report.overview.metrics?.organic || {};
    lines.push('## Domain Organic Overview');
    lines.push(`- **Ranked Keywords:** ${org.count ?? 0}`);
    lines.push(`- **Estimated Traffic (ETV):** ${Math.round(org.etv ?? 0)}`);
    lines.push(`- **Top 1 / Top 3 / Top 10:** ${org.pos_1 ?? 0} / ${(org.pos_1 ?? 0) + (org.pos_2_3 ?? 0)} / ${(org.pos_1 ?? 0) + (org.pos_2_3 ?? 0) + (org.pos_4_10 ?? 0)}`);
    lines.push('');
  }

  if (Array.isArray(report.rankedKeywords) && report.rankedKeywords.length > 0) {
    lines.push(`## Top Ranked Keywords (${report.rankedKeywords.length})`);
    lines.push('| Keyword | Pos | Search Volume | CPC | URL |');
    lines.push('|---|---:|---:|---:|---|');
    for (const item of report.rankedKeywords.slice(0, 25)) {
      const kw = item.keyword_data?.keyword || '';
      const sv = item.keyword_data?.keyword_info?.search_volume ?? 0;
      const cpc = item.keyword_data?.keyword_info?.cpc ?? 0;
      const pos = item.ranked_serp_element?.serp_item?.rank_group ?? '-';
      const url = item.ranked_serp_element?.serp_item?.relative_url || item.ranked_serp_element?.serp_item?.url || '';
      lines.push(`| ${kw} | ${pos} | ${sv} | ${cpc} | ${url} |`);
    }
    lines.push('');
  }

  if (report.backlinks) {
    lines.push('## Backlinks Summary');
    lines.push(`- **Rank:** ${report.backlinks.rank ?? 'N/A'}`);
    lines.push(`- **Total Backlinks:** ${report.backlinks.backlinks ?? 0}`);
    lines.push(`- **Referring Domains:** ${report.backlinks.referring_domains ?? 0}`);
    lines.push('');
  }

  if (report.onPage) {
    const meta = report.onPage.meta || {};
    lines.push(`## On-Page Instant Audit (${report.onPage.url || report.url})`);
    lines.push(`- **Status Code:** ${report.onPage.status_code ?? 'N/A'}`);
    lines.push(`- **OnPage Score:** ${report.onPage.onpage_score ?? 'N/A'}`);
    lines.push(`- **Title (${meta.title_length ?? 0} chars):** ${meta.title || 'N/A'}`);
    lines.push(`- **Description (${meta.description_length ?? 0} chars):** ${meta.description || 'N/A'}`);
    lines.push(`- **Canonical:** ${meta.canonical || 'N/A'}`);
    lines.push(`- **Word Count:** ${meta.content?.plain_text_word_count ?? 'N/A'}`);
    lines.push(`- **Internal / External Links:** ${meta.internal_links_count ?? 0} / ${meta.external_links_count ?? 0}`);
    lines.push(`- **Broken Links / Resources:** ${report.onPage.broken_links ? 'Yes' : 'No'} / ${report.onPage.broken_resources ? 'Yes' : 'No'}`);
    lines.push('');
  }

  if (Array.isArray(report.warnings) && report.warnings.length > 0) {
    lines.push('## Warnings / Skipped Sections');
    for (const w of report.warnings) {
      lines.push(`- ${w}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function main() {
  const rootDir = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const cfg = getDataForSeoConfig(rootDir);

  if (!cfg.configured) {
    console.error('❌ DataForSEO credentials are not configured yet.');
    console.error('Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD to your local .env file (see .env.example).');
    console.error('Tip: You can set DATAFORSEO_USE_SANDBOX=true in .env (or pass --sandbox) to test for free.');
    process.exit(1);
  }

  const client = DataForSeoClient.fromEnv(rootDir, process.env, {
    useSandbox: args.sandbox
  });

  const report = {
    generatedAt: new Date().toISOString(),
    domain: args.domain,
    url: args.url,
    sandbox: args.sandbox !== undefined ? args.sandbox : cfg.useSandbox,
    totalCost: 0,
    warnings: []
  };

  const userRes = await client.getUserData();
  const userInfo = userRes.result[0] || {};
  report.account = {
    login: userInfo.login,
    balance: userInfo.money?.balance ?? null,
    currency: userInfo.money?.currency ?? 'USD'
  };
  console.log(`✅ Connected to DataForSEO (${report.sandbox ? 'SANDBOX' : 'LIVE'}) as ${report.account.login} | Balance: $${Number(report.account.balance ?? 0).toFixed(4)}`);

  if (args.mode === 'account') {
    return;
  }

  if (args.mode === 'full' || args.mode === 'overview') {
    const ov = await client.getDomainOverview({ target: args.domain });
    report.totalCost += ov.cost;
    report.overview = ov.result[0]?.items?.[0] || null;
  }

  if (args.mode === 'full' || args.mode === 'ranked') {
    const rk = await client.getRankedKeywords({ target: args.domain, limit: args.limit });
    report.totalCost += rk.cost;
    report.rankedKeywords = rk.result[0]?.items || [];
  }

  if (args.mode === 'full' || args.mode === 'backlinks') {
    try {
      const bl = await client.getBacklinksSummary({ target: args.domain });
      report.totalCost += bl.cost;
      report.backlinks = bl.result[0] || null;
    } catch (err) {
      report.warnings.push(`Backlinks API skipped: ${err.message}`);
    }
  }

  if (args.mode === 'full' || args.mode === 'onpage') {
    const op = await client.auditPageInstant({ url: args.url });
    report.totalCost += op.cost;
    report.onPage = op.result[0]?.items?.[0] || null;
  }

  if (args.mode === 'keywords') {
    const seeds = args.keywords.length > 0 ? args.keywords : ['image downloader', 'bulk image downloader'];
    const kwRes = await client.getKeywordIdeas({ keywords: seeds, limit: args.limit });
    report.totalCost += kwRes.cost;
    report.keywordIdeas = kwRes.result[0]?.items || [];
  }

  const outDir = path.join(rootDir, 'reports', 'seo');
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'dataforseo-latest.json');
  const mdPath = path.join(outDir, 'dataforseo-latest.md');

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(mdPath, summarizeReportToMarkdown(report), 'utf8');

  console.log(`📄 Saved detailed SEO report:\n  - ${jsonPath}\n  - ${mdPath}\n💰 Total API cost: $${report.totalCost.toFixed(4)}`);
}

main().catch((err) => {
  console.error(`❌ DataForSEO error: ${err.message}`);
  process.exit(1);
});
