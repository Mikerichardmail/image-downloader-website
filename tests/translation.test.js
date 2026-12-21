import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  MYMEMORY_HARD_MAX_BYTES,
  splitTextIntoUtf8Segments,
  utf8ByteLength
} from '../lib/translation/segmenter.js';
import {
  describeTranslationEnv,
  getConfiguredContactEmail,
  getTranslationEnvConfig,
  parseDailyCharBudget
} from '../lib/translation/env.js';
import { MyMemoryTranslator, QuotaExhaustedError } from '../lib/translation/mymemory-client.js';
import {
  CLOUDFLARE_HARD_MAX_BYTES,
  CloudflareWorkersAiTranslator
} from '../lib/translation/cloudflare-client.js';
import { LibreTranslateTranslator } from '../lib/translation/libretranslate-client.js';
import { QuotaTracker, TranslationCache, makeCacheKey } from '../lib/translation/cache.js';
import { protectTokens, restoreTokens } from '../lib/translation/glossary.js';
import { LanguageRegistry } from '../lib/translation/language-registry.js';
import {
  extractTranslatableSegments,
  injectNavigationAndAlternates,
  renderLocalizedHtml,
  sanitizeTranslatedTextNode
} from '../lib/translation/html-processor.js';
import {
  generateMultilingualSitemap,
  validateSitemapXml,
  validateSourceCanonicals
} from '../lib/translation/sitemap.js';
import {
  generateStatusReport,
  loadMissingTranslations,
  translateLanguageBatch
} from '../lib/translation/translator-service.js';
import { runAutoTranslation } from '../scripts/translation/auto-run.js';

test('UTF-8 segmenter enforces byte cap on multibyte Hindi and emoji text', () => {
  // Hindi Devanagari characters are 3 bytes each in UTF-8
  const hindiSentence = 'हमारी वेबसाइट से सभी छवियों को एक साथ डाउनलोड करने के लिए कृपया यूआरएल पेस्ट करें। ';
  const longHindi = hindiSentence.repeat(12);
  assert.ok(utf8ByteLength(longHindi) > 1000);

  const segments = splitTextIntoUtf8Segments(longHindi, 450);
  assert.ok(segments.length >= 3);
  for (const seg of segments) {
    assert.ok(utf8ByteLength(seg) <= 450, `Segment exceeded 450 bytes: ${utf8ByteLength(seg)}`);
    assert.ok(utf8ByteLength(seg) <= MYMEMORY_HARD_MAX_BYTES);
  }
  assert.equal(segments.join(''), longHindi);

  // 4-byte emojis without spaces must split cleanly on codepoint boundaries
  const emojis = '🚀'.repeat(200); // 800 UTF-8 bytes
  const emojiSegs = splitTextIntoUtf8Segments(emojis, 400);
  assert.ok(emojiSegs.length >= 2);
  for (const seg of emojiSegs) {
    assert.ok(utf8ByteLength(seg) <= 400);
    assert.ok(!seg.includes('\uFFFD'));
  }
  assert.equal(emojiSegs.join(''), emojis);
});

test('Environment config never exposes placeholder email and omits de when unset', () => {
  assert.equal(getConfiguredContactEmail({}), null);
  assert.equal(getConfiguredContactEmail({ MYMEMORY_CONTACT_EMAIL: 'your-valid-contact@example.com' }), null);
  assert.equal(getConfiguredContactEmail({ MYMEMORY_CONTACT_EMAIL: 'seo@imagedownloader.org' }), 'seo@imagedownloader.org');

  const anonClient = new MyMemoryTranslator({ contactEmail: null });
  const anonUrl = anonClient.buildRequestUrl('Hello world', 'en', 'hi');
  assert.ok(!anonUrl.includes('&de='), 'de param must be omitted when unconfigured');

  const emailClient = new MyMemoryTranslator({ contactEmail: 'seo@imagedownloader.org' });
  const emailUrl = emailClient.buildRequestUrl('Hello world', 'en', 'hi');
  assert.ok(emailUrl.includes('de=seo%40imagedownloader.org'));
});

test('MyMemoryTranslator handles transient retries, quota exhaustion, and preserves source on failure', async () => {
  // 1. Bounded retry on transient 503 -> success
  let calls = 0;
  const retryClient = new MyMemoryTranslator({
    retryBaseDelayMs: 5,
    maxRetries: 2,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response('Server Error', { status: 503 });
      return new Response(
        JSON.stringify({
          responseStatus: 200,
          quotaFinished: false,
          responseData: { translatedText: 'नमस्ते', match: 0.9 }
        }),
        { status: 200 }
      );
    }
  });
  const okRes = await retryClient.translateSegment('Hello', 'en', 'hi');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.translatedText, 'नमस्ते');
  assert.equal(calls, 2);

  // 2. Quota exhausted must stop immediately with NO retry
  let quotaCalls = 0;
  const quotaClient = new MyMemoryTranslator({
    retryBaseDelayMs: 5,
    maxRetries: 2,
    fetchImpl: async () => {
      quotaCalls++;
      return new Response(
        JSON.stringify({
          responseStatus: 429,
          quotaFinished: true,
          responseDetails: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS'
        }),
        { status: 200 }
      );
    }
  });
  await assert.rejects(() => quotaClient.translateSegment('Hello', 'en', 'hi'), QuotaExhaustedError);
  assert.equal(quotaCalls, 1, 'Quota exhaustion must not be retried');

  // 3. Hard 400 failure preserves original text instead of blank string
  const failClient = new MyMemoryTranslator({
    maxRetries: 0,
    fetchImpl: async () => new Response('Bad Request', { status: 400 })
  });
  const failRes = await failClient.translateSegment('Keep me intact', 'en', 'hi');
  assert.equal(failRes.ok, false);
  assert.equal(failRes.failed, true);
  assert.equal(failRes.translatedText, 'Keep me intact');
});

test('Glossary & placeholders survive protection and restoration', () => {
  const glossary = {
    doNotTranslate: ['imagedownloader.org', 'ZIP', 'Chrome'],
    approvedTerms: { hi: { 'Chrome Extension': 'Chrome एक्सटेंशन' } }
  };
  const input = 'Download {count} {{format}} files (%s) with imagedownloader.org Chrome Extension as ZIP.';
  const { maskedText, tokens } = protectTokens(input, glossary, 'hi');

  assert.ok(!maskedText.includes('{count}'));
  assert.ok(tokens.includes('{count}'));
  assert.ok(tokens.includes('{{format}}'));
  assert.ok(tokens.includes('%s'));
  assert.ok(tokens.includes('Chrome एक्सटेंशन'));

  // Simulate translated sentence keeping [[0]], [[1]], etc. and brand names intact
  const simulatedMt = maskedText.replace('Download', 'डाउनलोड करें').replace('files', 'फ़ाइलें');
  const restored = restoreTokens(simulatedMt, tokens);
  assert.equal(restored.missingTokens.length, 0);
  assert.ok(restored.text.includes('{count}'));
  assert.ok(restored.text.includes('{{format}}'));
  assert.ok(restored.text.includes('%s'));
  assert.ok(restored.text.includes('imagedownloader.org'));
  assert.ok(restored.text.includes('Chrome एक्सटेंशन'));
  assert.ok(restored.text.includes('ZIP'));

  // Trailing punctuation stays outside masked email/URL tokens, and dropped outer brackets still restore
  const emailCase = protectTokens('Contact us at admin@imagedownloader.org. Visit https://imagedownloader.org/about.', glossary, 'hi');
  assert.equal(emailCase.tokens[0], 'https://imagedownloader.org/about');
  assert.equal(emailCase.tokens[1], 'admin@imagedownloader.org');
  assert.equal(emailCase.maskedText, 'Contact us at [[1]]. Visit [[0]].');
  const bracketDropRestored = restoreTokens('हमें [[1] पर संपर्क करें। [[0] देखें।', emailCase.tokens);
  assert.equal(bracketDropRestored.missingTokens.length, 0);
  assert.equal(bracketDropRestored.text, 'हमें admin@imagedownloader.org पर संपर्क करें। https://imagedownloader.org/about देखें।');

  // HTML entities are decoded before MT and malformed MT output is sanitized on HTML render
  const entityMasked = protectTokens('Card on 8.5&times;11-inch page &rarr; &copy; 2026', glossary, 'hi');
  assert.equal(entityMasked.maskedText, 'Card on 8.5×11-inch page → © 2026');
  assert.equal(
    sanitizeTranslatedTextNode('8.5&times पर <आई. डी. 1> &copy; 2026'),
    '8.5&amp;times पर &lt;आई. डी. 1&gt; &copy; 2026'
  );
});

test('HTML processor sets lang, dir=rtl, self-canonical, hreflang, and avoids broken switcher links', () => {
  const registry = LanguageRegistry.load(process.cwd());
  const sampleHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <title>Contact Us | imagedownloader.org</title>
  <meta name="description" content="Get in touch with us." />
  <link rel="canonical" href="https://imagedownloader.org/contact" />
  <meta property="og:url" content="https://imagedownloader.org/contact" />
</head>
<body>
  <header>
    <div class="header-actions">
      <a href="/pricing">Get Pro</a>
    </div>
  </header>
  <main>
    <h1>Contact Us</h1>
    <p>Visit <a href="/about">About</a> or <a href="/pricing">Pricing</a>.</p>
  </main>
</body>
</html>`;

  const extracted = extractTranslatableSegments(sampleHtml);
  assert.ok(extracted.segments.some((s) => s.id === 'head:title'));
  assert.ok(extracted.segments.some((s) => s.id === 'meta:description'));

  const segmentsObj = {};
  for (const s of extracted.segments) {
    segmentsObj[s.id] = { ...s, translatedText: `[AR] ${s.text}`, status: 'needs_review' };
  }

  const arLang = registry.get('ar');
  const alternates = [
    { lang: 'en', code: 'en', routePath: '/contact', url: 'https://imagedownloader.org/contact' },
    { lang: 'ar', code: 'ar', routePath: '/ar/contact', url: 'https://imagedownloader.org/ar/contact' }
  ];

  // Only /contact is published in Arabic, NOT /about or /pricing
  const publishedSet = new Set(['/contact']);
  const renderedAr = renderLocalizedHtml({
    sourceHtml: sampleHtml,
    record: { status: 'needs_review', humanReviewed: false, segments: segmentsObj },
    lang: arLang,
    routePath: '/contact',
    publishedLocalizedRoutesSet: publishedSet,
    alternates,
    sourceDefaultUrl: 'https://imagedownloader.org/contact',
    registry
  });

  assert.ok(renderedAr.includes('<html lang="ar" dir="rtl">'));
  assert.ok(renderedAr.includes('<link rel="canonical" href="https://imagedownloader.org/ar/contact" />'));
  assert.ok(renderedAr.includes('hreflang="en" href="https://imagedownloader.org/contact"'));
  assert.ok(renderedAr.includes('hreflang="ar" href="https://imagedownloader.org/ar/contact"'));
  assert.ok(renderedAr.includes('hreflang="x-default" href="https://imagedownloader.org/contact"'));
  assert.ok(renderedAr.includes('href="/about"'), 'Unpublished target page links must stay on English URL');
  assert.ok(!renderedAr.includes('href="/ar/about"'), 'Must never emit broken link to unpublished localized page');
  assert.ok(renderedAr.includes('humanReviewed: false'));

  // Reciprocal check on English page
  const renderedEn = injectNavigationAndAlternates(sampleHtml, {
    currentCode: 'en',
    alternates,
    sourceDefaultUrl: 'https://imagedownloader.org/contact',
    registry
  });
  assert.ok(renderedEn.includes('hreflang="ar" href="https://imagedownloader.org/ar/contact"'));
  assert.ok(renderedEn.includes('href="/ar/contact"'));
});

test('Cache deduplication, resumable quota pause, and multilingual sitemap generation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-test-'));
  try {
    // Set up minimal mirror workspace
    fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'languages.json'), path.join(tmpDir, 'translations', 'languages.json'));
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'glossary.json'), path.join(tmpDir, 'translations', 'glossary.json'));

    fs.writeFileSync(
      path.join(tmpDir, 'about.html'),
      `<!DOCTYPE html><html lang="en"><head><title>About</title><meta name="description" content="About page" /><link rel="canonical" href="https://imagedownloader.org/about" /></head><body><h1>About Us</h1><p>Hello world</p></body></html>`
    );
    fs.writeFileSync(
      path.join(tmpDir, 'contact.html'),
      `<!DOCTYPE html><html lang="en"><head><title>Contact</title><meta name="description" content="Contact page" /><link rel="canonical" href="https://imagedownloader.org/contact" /></head><body><h1>Contact Us</h1><p>Hello world</p></body></html>`
    );
    fs.writeFileSync(
      path.join(tmpDir, 'install.html'),
      `<!DOCTYPE html><html lang="en"><head><title>Install</title><meta name="robots" content="noindex, nofollow" /></head><body><h1>Installed</h1></body></html>`
    );

    let apiCalls = 0;
    const mockProvider = {
      name: 'mock',
      version: 'mock-v1',
      dailyCharLimit: 5000,
      async translateSegment(text) {
        apiCalls++;
        return { ok: true, translatedText: `HI:${text}`, match: 1, charsUsed: text.length };
      }
    };

    const run1 = await translateLanguageBatch(tmpDir, {
      targetLangCode: 'hi',
      publish: true,
      providerOverride: mockProvider
    });

    assert.equal(run1.publishSummary.publishedResults.length, 2);
    const firstRunCalls = apiCalls;
    assert.ok(firstRunCalls > 0);

    // Second run with unchanged content must make ZERO API calls (100% cache hit)
    const run2 = await translateLanguageBatch(tmpDir, {
      targetLangCode: 'hi',
      publish: true,
      providerOverride: mockProvider
    });
    assert.equal(apiCalls, firstRunCalls, 'Cache must prevent duplicate API requests');

    // Validate generated sitemap excludes /install and includes reciprocal en <-> hi alternates
    const sitemapPath = path.join(tmpDir, 'dist', 'sitemap.xml');
    const xml = fs.readFileSync(sitemapPath, 'utf8');
    const validation = validateSitemapXml(xml);
    assert.equal(validation.valid, true, validation.errors.join('; '));
    assert.equal(validation.urlCount, 4); // /about, /hi/about, /contact, /hi/contact
    assert.ok(!xml.includes('/install'));

    // Rebuilding sitemap without file changes preserves exact lastmod
    const res2 = generateMultilingualSitemap({ rootDir: tmpDir, outputDir: path.join(tmpDir, 'dist') });
    assert.equal(res2.xml, xml);

    // Splitting into sitemap index when maxUrlsPerSitemap is small
    const splitRes = generateMultilingualSitemap({
      rootDir: tmpDir,
      outputDir: path.join(tmpDir, 'dist-split'),
      maxUrlsPerSitemap: 2
    });
    assert.ok(splitRes.indexXml !== null);
    assert.ok(splitRes.indexXml.includes('<sitemapindex'));
    assert.ok(fs.existsSync(path.join(tmpDir, 'dist-split', 'sitemap-1.xml')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'dist-split', 'sitemap-2.xml')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CloudflareWorkersAiTranslator routes Indic vs M2M models, handles quota, and isolates provider quota state', async () => {
  const registry = LanguageRegistry.load(process.cwd());
  const requests = [];

  const cfClient = new CloudflareWorkersAiTranslator({
    accountId: 'acc_test_123',
    apiToken: 'tok_test_456',
    retryBaseDelayMs: 5,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      requests.push({ url, body });
      if (url.includes('indictrans2-en-indic-1B')) {
        return new Response(
          JSON.stringify({ success: true, result: { translations: ['नमस्ते दुनिया'] } }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ success: true, result: { translated_text: 'Bonjour le monde' } }),
        { status: 200 }
      );
    }
  });

  // Indic language (Hindi) -> indictrans2 with hin_Deva
  const hiTarget = cfClient.getTargetArg(registry.get('hi'));
  const hiRes = await cfClient.translateSegment('Hello world', cfClient.getSourceArg(registry.getSource()), hiTarget);
  assert.equal(hiRes.ok, true);
  assert.equal(hiRes.translatedText, 'नमस्ते दुनिया');
  assert.ok(requests[0].url.includes('@cf/ai4bharat/indictrans2-en-indic-1B'));
  assert.equal(requests[0].body.target_language, 'hin_Deva');

  // Non-Indic language (French) -> m2m100 with source_lang/target_lang
  const frTarget = cfClient.getTargetArg(registry.get('fr'));
  const frRes = await cfClient.translateSegment('Hello world', cfClient.getSourceArg(registry.getSource()), frTarget);
  assert.equal(frRes.ok, true);
  assert.equal(frRes.translatedText, 'Bonjour le monde');
  assert.ok(requests[1].url.includes('@cf/meta/m2m100-1.2b'));
  assert.equal(requests[1].body.target_lang, 'fr');

  // HTTP 429 quota exhaustion throws QuotaExhaustedError without retrying
  let quotaCalls = 0;
  const cfQuotaClient = new CloudflareWorkersAiTranslator({
    accountId: 'acc_test_123',
    apiToken: 'tok_test_456',
    retryBaseDelayMs: 5,
    fetchImpl: async () => {
      quotaCalls++;
      return new Response(
        JSON.stringify({ success: false, errors: [{ code: 4000, message: 'Daily Neuron limit exceeded' }] }),
        { status: 429 }
      );
    }
  });
  await assert.rejects(() => cfQuotaClient.translateSegment('Test', 'en', hiTarget), QuotaExhaustedError);
  assert.equal(quotaCalls, 1);

  // Transient "Capacity temporarily exceeded, please try again" retries instead of tripping QuotaExhaustedError
  let capCalls = 0;
  const cfCapClient = new CloudflareWorkersAiTranslator({
    accountId: 'acc_test_123',
    apiToken: 'tok_test_456',
    retryBaseDelayMs: 5,
    maxRetries: 2,
    fetchImpl: async () => {
      capCalls++;
      if (capCalls === 1) {
        return new Response(
          JSON.stringify({ success: false, errors: [{ code: 3040, message: 'AiError: Capacity temporarily exceeded, please try again.' }] }),
          { status: 429 }
        );
      }
      return new Response(JSON.stringify({ success: true, result: { translations: ['पुनः प्रयास सफल'] } }), { status: 200 });
    }
  });
  const capRes = await cfCapClient.translateSegment('Retry worked', 'en', hiTarget);
  assert.equal(capRes.ok, true);
  assert.equal(capRes.translatedText, 'पुनः प्रयास सफल');
  assert.equal(capCalls, 2);

  // Segmenter supports Cloudflare's larger chunk ceiling while MyMemory keeps 500-byte limit
  const longText = 'Image downloader extracts all images quickly. '.repeat(60);
  const cfChunks = splitTextIntoUtf8Segments(longText, 1800, CLOUDFLARE_HARD_MAX_BYTES);
  assert.ok(cfChunks.every((c) => utf8ByteLength(c) <= 1800));
  assert.equal(cfChunks.join(''), longText);

  // Env auto-selection ignores placeholder secrets and picks cloudflare when real creds exist
  const noCredsEnv = getTranslationEnvConfig(process.cwd(), {
    CLOUDFLARE_ACCOUNT_ID: 'your-cloudflare-account-id',
    CLOUDFLARE_API_TOKEN: 'your-cloudflare-workers-ai-api-token'
  });
  assert.equal(noCredsEnv.activeProvider, 'mymemory');

  const cfEnv = getTranslationEnvConfig(process.cwd(), {
    CLOUDFLARE_ACCOUNT_ID: 'real-account-id',
    CLOUDFLARE_API_TOKEN: 'real-token'
  });
  assert.equal(cfEnv.activeProvider, 'cloudflare');

  // Per-provider QuotaTracker isolates MyMemory exhaustion from Cloudflare quota
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-quota-'));
  try {
    const mmQuota = QuotaTracker.load(tmpDir, { provider: 'mymemory', dailyLimit: 5000, safetyReserve: 250 });
    mmQuota.markExhausted('MyMemory exhausted');
    mmQuota.save();

    const cfQuota = QuotaTracker.load(tmpDir, { provider: 'cloudflare', dailyLimit: 260000, safetyReserve: 5000 });
    assert.equal(cfQuota.canSpend(10000), true);
    cfQuota.recordUsage(1000);
    cfQuota.save();

    const reloadedMm = QuotaTracker.load(tmpDir, { provider: 'mymemory', dailyLimit: 5000, safetyReserve: 250 });
    assert.equal(reloadedMm.state.quotaExhausted, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LibreTranslateTranslator calls local /translate endpoint and preserves text on error', async () => {
  const registry = LanguageRegistry.load(process.cwd());
  const libre = new LibreTranslateTranslator({
    baseUrl: 'http://127.0.0.1:5000',
    retryBaseDelayMs: 5,
    fetchImpl: async (url, init) => {
      assert.equal(url, 'http://127.0.0.1:5000/translate');
      const body = JSON.parse(init.body);
      assert.equal(body.source, 'en');
      assert.equal(body.target, 'hi');
      return new Response(JSON.stringify({ translatedText: 'नमस्ते' }), { status: 200 });
    }
  });
  const res = await libre.translateSegment('Hello', libre.getSourceArg(registry.getSource()), libre.getTargetArg(registry.get('hi')));
  assert.equal(res.ok, true);
  assert.equal(res.translatedText, 'नमस्ते');

  const failingLibre = new LibreTranslateTranslator({
    maxRetries: 0,
    fetchImpl: async () => new Response('Bad Request', { status: 400 })
  });
  const failRes = await failingLibre.translateSegment('Fallback intact', 'en', 'hi');
  assert.equal(failRes.ok, false);
  assert.equal(failRes.translatedText, 'Fallback intact');
});

test('Sitemap omits ignored priority/changefreq, omits single-lang xhtml:link, and validates canonicals', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-rules-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'languages.json'), path.join(tmpDir, 'translations', 'languages.json'));

    fs.writeFileSync(
      path.join(tmpDir, 'about.html'),
      '<!DOCTYPE html><html lang="en"><head><title>About</title><link rel="canonical" href="https://imagedownloader.org/about" /></head><body><h1>About</h1></body></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'pricing.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Pricing</title><link rel="canonical" href="https://imagedownloader.org/pricing/" /></head><body><h1>Pricing</h1></body></html>'
    );

    const badCanon = validateSourceCanonicals(tmpDir);
    assert.equal(badCanon.valid, false);
    assert.ok(badCanon.errors.some((e) => e.includes('pricing.html')));

    fs.writeFileSync(
      path.join(tmpDir, 'pricing.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Pricing</title><link rel="canonical" href="https://imagedownloader.org/pricing" /></head><body><h1>Pricing</h1></body></html>'
    );
    const goodCanon = validateSourceCanonicals(tmpDir);
    assert.equal(goodCanon.valid, true, goodCanon.errors.join('; '));

    const res = generateMultilingualSitemap({ rootDir: tmpDir, outputDir: path.join(tmpDir, 'dist') });
    assert.ok(!res.xml.includes('<priority>'));
    assert.ok(!res.xml.includes('<changefreq>'));
    assert.ok(!res.xml.includes('<xhtml:link'));
    const check = validateSitemapXml(res.xml);
    assert.equal(check.valid, true, check.errors.join('; '));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Provider preflight, env diagnostics, skip-up-to-date limit, and fast auth-abort behave accurately', async () => {
  // 1. Env diagnostics flags partial Cloudflare config without leaking secret values
  const partialEnv = describeTranslationEnv(process.cwd(), {
    CLOUDFLARE_ACCOUNT_ID: 'secret-account-value',
    CLOUDFLARE_API_TOKEN: ''
  });
  assert.equal(partialEnv.secrets.CLOUDFLARE_ACCOUNT_ID, 'SET');
  assert.equal(partialEnv.secrets.CLOUDFLARE_API_TOKEN, 'MISSING');
  assert.ok(partialEnv.warnings.some((w) => w.includes('partially configured')));
  assert.ok(!JSON.stringify(partialEnv.secrets).includes('secret-account-value'));

  // 2. Cloudflare preflight reports auth errors cleanly
  const badAuthCf = new CloudflareWorkersAiTranslator({
    accountId: 'acc_123',
    apiToken: 'bad_tok',
    retryBaseDelayMs: 5,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }),
        { status: 401 }
      )
  });
  const badPf = await badAuthCf.preflight('en', { model: badAuthCf.indicModel, isIndic: true, targetCode: 'hin_Deva' });
  assert.equal(badPf.ok, false);
  assert.equal(badPf.isAuthError, true);
  assert.equal(badPf.httpStatus, 401);
  assert.ok(badPf.error.includes('10000'));

  // 3. translateLanguageBatch skips already-published pages when applying limit and fast-aborts on auth error
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-batch-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'languages.json'), path.join(tmpDir, 'translations', 'languages.json'));
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'glossary.json'), path.join(tmpDir, 'translations', 'glossary.json'));

    fs.writeFileSync(
      path.join(tmpDir, 'about.html'),
      '<!DOCTYPE html><html lang="en"><head><title>About</title><meta name="description" content="About" /><link rel="canonical" href="https://imagedownloader.org/about" /></head><body><h1>About</h1></body></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'contact.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Contact</title><meta name="description" content="Contact" /><link rel="canonical" href="https://imagedownloader.org/contact" /></head><body><h1>Contact</h1></body></html>'
    );

    const okProvider = {
      name: 'mock',
      version: 'mock-v1',
      dailyCharLimit: 5000,
      async translateSegment(text) {
        return { ok: true, translatedText: `HI:${text}`, match: 1, charsUsed: text.length };
      }
    };

    // Translate only 1 page (/contact comes after /about in ROOT_ROUTE_FILES)
    const first = await translateLanguageBatch(tmpDir, {
      targetLangCode: 'hi',
      limit: 1,
      publish: true,
      providerOverride: okProvider
    });
    assert.equal(first.results.length, 1);
    assert.equal(first.results[0].routePath, '/about');

    // Second batch with limit=1 must skip /about and translate /contact
    const second = await translateLanguageBatch(tmpDir, {
      targetLangCode: 'hi',
      limit: 1,
      publish: true,
      providerOverride: okProvider
    });
    assert.equal(second.skippedCount, 1);
    assert.equal(second.results.length, 1);
    assert.equal(second.results[0].routePath, '/contact');

    // Unchanged status report preserves generatedAt without dirtying disk
    const rep1 = generateStatusReport(tmpDir);
    await new Promise((r) => setTimeout(r, 20));
    const rep2 = generateStatusReport(tmpDir);
    assert.equal(rep2.generatedAt, rep1.generatedAt);

    // Auth failure on an untranslated page aborts immediately without retrying remaining segments
    fs.writeFileSync(
      path.join(tmpDir, 'pricing.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Pricing</title><meta name="description" content="Pricing" /><link rel="canonical" href="https://imagedownloader.org/pricing" /></head><body><h1>Pricing</h1><p>One</p><p>Two</p><p>Three</p></body></html>'
    );
    let authCalls = 0;
    const authFailProvider = {
      name: 'cloudflare',
      version: 'cf-ai-v1',
      dailyCharLimit: 5000,
      async translateSegment() {
        authCalls++;
        return { ok: false, failed: true, isAuthError: true, error: 'HTTP 401 Authentication error', charsUsed: 0 };
      }
    };
    await assert.rejects(
      () => translateLanguageBatch(tmpDir, { targetLangCode: 'hi', providerOverride: authFailProvider }),
      /401|Authentication/i
    );
    assert.equal(authCalls, 1, 'Auth error must abort on first failed segment');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Failed page is skipped, tracked in missing list, next page & next language proceed, and next run retries only missing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-recovery-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'glossary.json'), path.join(tmpDir, 'translations', 'glossary.json'));

    // Configure English -> French (enabled) -> German (disabled for auto-enable) -> Arabic (enabled)
    fs.writeFileSync(
      path.join(tmpDir, 'translations', 'languages.json'),
      JSON.stringify(
        {
          en: { order: 0, code: 'en', name: 'English', nativeName: 'English', hreflang: 'en', myMemoryCode: 'en', ogLocale: 'en_US', dir: 'ltr', urlPrefix: '', source: true, enabled: true },
          fr: { order: 1, code: 'fr', name: 'French', nativeName: 'Français', hreflang: 'fr', myMemoryCode: 'fr', ogLocale: 'fr_FR', dir: 'ltr', urlPrefix: '/fr', source: false, enabled: true },
          de: { order: 2, code: 'de', name: 'German', nativeName: 'Deutsch', hreflang: 'de', myMemoryCode: 'de', ogLocale: 'de_DE', dir: 'ltr', urlPrefix: '/de', source: false, enabled: false },
          ar: { order: 3, code: 'ar', name: 'Arabic', nativeName: 'العربية', hreflang: 'ar', myMemoryCode: 'ar', ogLocale: 'ar_AR', dir: 'rtl', urlPrefix: '/ar', source: false, enabled: true }
        },
        null,
        2
      ) + '\n'
    );

    fs.writeFileSync(
      path.join(tmpDir, 'about.html'),
      '<!DOCTYPE html><html lang="en"><head><title>About Page</title><meta name="description" content="About description" /><link rel="canonical" href="https://imagedownloader.org/about" /></head><body><h1>About Us</h1><p>FAIL_ME_PAGE_ONE</p></body></html>'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'contact.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Contact Page</title><meta name="description" content="Contact description" /><link rel="canonical" href="https://imagedownloader.org/contact" /></head><body><h1>Contact Us</h1><p>Reach out anytime</p></body></html>'
    );

    let failAboutInFrench = true;
    const callsByLangAndText = [];

    const mockProvider = {
      name: 'mock',
      version: 'mock-v1',
      dailyCharLimit: 50000,
      async translateSegment(text, _src, targetLang) {
        callsByLangAndText.push({ targetLang, text });
        if (targetLang === 'fr' && failAboutInFrench && text.includes('FAIL_ME_PAGE_ONE')) {
          return { ok: false, failed: true, error: 'Simulated French failure on about', charsUsed: 0 };
        }
        return { ok: true, translatedText: `[${targetLang}] ${text}`, match: 1, charsUsed: text.length };
      }
    };

    // RUN 1:
    // - /about fails in French (fr)
    // - /contact still succeeds & publishes in French
    // - autoEnableNext unlocks German (de) despite /about failing in French, and translates both German pages
    // - Arabic (ar) also continues processing both pages
    const run1 = await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: true, dryRun: false, skipPreflight: true },
      providerOverride: mockProvider
    });

    assert.ok(fs.existsSync(path.join(tmpDir, 'fr', 'contact.html')), 'Next French page must still be translated and published');
    assert.ok(!fs.existsSync(path.join(tmpDir, 'fr', 'about.html')), 'Failed French page must not be published');
    assert.ok(fs.existsSync(path.join(tmpDir, 'de', 'about.html')), 'Workflow must unlock & proceed to German');
    assert.ok(fs.existsSync(path.join(tmpDir, 'de', 'contact.html')), 'German second page must be translated');
    assert.ok(fs.existsSync(path.join(tmpDir, 'ar', 'about.html')), 'Other enabled languages (Arabic) must continue processing');
    assert.ok(fs.existsSync(path.join(tmpDir, 'ar', 'contact.html')), 'Other enabled languages (Arabic) must finish');

    const missingAfterRun1 = loadMissingTranslations(tmpDir);
    const frMissing = missingAfterRun1.items['fr:/about'];
    assert.ok(frMissing, 'Failed French page must be recorded in missing-translations.json');
    assert.equal(frMissing.routePath, '/about');
    assert.equal(frMissing.languageCode, 'fr');
    assert.equal(frMissing.status, 'failed');
    assert.ok(frMissing.failedSection, 'Failed section ID should be captured');
    assert.ok(frMissing.errorReason.includes('Simulated French failure'), 'Error reason should be recorded');
    assert.ok(frMissing.lastAttempt, 'Last attempt timestamp should be recorded');
    assert.equal(Object.keys(missingAfterRun1.items).length, 1, 'Only the failed French page should remain in missing list');
    assert.equal(run1.missingItems.length, 1);

    // RUN 2:
    // - Fix the French failure condition
    // - Track API calls during Run 2: previously completed translations (/contact in fr, all of de & ar, and already-succeeded segments of fr:/about) must NOT be repeated
    failAboutInFrench = false;
    const callsBeforeRun2 = callsByLangAndText.length;

    const run2 = await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: true, dryRun: false, skipPreflight: true },
      providerOverride: mockProvider
    });

    const run2Calls = callsByLangAndText.slice(callsBeforeRun2);
    assert.equal(run2Calls.length, 1, 'Only the 1 previously failed segment in fr:/about should be translated on retry');
    assert.equal(run2Calls[0].targetLang, 'fr');
    assert.ok(run2Calls[0].text.includes('FAIL_ME_PAGE_ONE'));

    assert.ok(fs.existsSync(path.join(tmpDir, 'fr', 'about.html')), 'Recovered French page must now be published');
    const missingAfterRun2 = loadMissingTranslations(tmpDir);
    assert.equal(Object.keys(missingAfterRun2.items).length, 0, 'Missing list must clear once page succeeds');
    assert.equal(run2.missingItems.length, 0);

    // RUN 3: 5+ consecutive non-auth failures or quota limit must not crash workflow; remaining pages/quota behave cleanly
    fs.writeFileSync(
      path.join(tmpDir, 'pricing.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Pricing</title><meta name="description" content="Pricing desc" /><link rel="canonical" href="https://imagedownloader.org/pricing" /></head><body><h1>Pricing</h1><p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p></body></html>'
    );
    const consecutiveFailProvider = {
      name: 'mock',
      version: 'mock-v1',
      dailyCharLimit: 50000,
      async translateSegment(text, _src, targetLang) {
        if (targetLang === 'fr') {
          return { ok: false, failed: true, error: 'HTTP 500 temporary page error', charsUsed: 0 };
        }
        return { ok: true, translatedText: `[${targetLang}] ${text}`, match: 1, charsUsed: text.length };
      }
    };
    const run3 = await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: true, dryRun: false, skipPreflight: true },
      providerOverride: consecutiveFailProvider
    });
    assert.ok(fs.existsSync(path.join(tmpDir, 'de', 'pricing.html')), 'German /pricing must still be translated when French /pricing fails consecutively');
    assert.ok(fs.existsSync(path.join(tmpDir, 'ar', 'pricing.html')), 'Arabic /pricing must still be translated');
    assert.equal(run3.missingItems.length, 1);
    assert.equal(run3.missingItems[0].routePath, '/pricing');
    assert.equal(run3.missingItems[0].languageCode, 'fr');
    assert.equal(run3.missingItems[0].status, 'failed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Smart daily limit, pre-check skip, protected-token recovery, and retry cap behave cleanly', async () => {
  // 1. parseDailyCharBudget & restoreTokens bracket normalization
  assert.equal(parseDailyCharBudget('unlimited'), Infinity);
  assert.equal(parseDailyCharBudget('0'), Infinity);
  assert.equal(parseDailyCharBudget('2000000'), 2000000);
  const spacedBracket = restoreTokens('हमसे [ [ 0 ] ] और 【1】 पर संपर्क करें', ['admin@imagedownloader.org', 'https://imagedownloader.org']);
  assert.equal(spacedBracket.missingTokens.length, 0);
  assert.ok(spacedBracket.text.includes('admin@imagedownloader.org'));
  assert.ok(spacedBracket.text.includes('https://imagedownloader.org'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-smart-limit-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'translations'), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), 'translations', 'glossary.json'), path.join(tmpDir, 'translations', 'glossary.json'));
    fs.writeFileSync(
      path.join(tmpDir, 'translations', 'languages.json'),
      JSON.stringify(
        {
          en: { order: 0, code: 'en', name: 'English', nativeName: 'English', hreflang: 'en', myMemoryCode: 'en', ogLocale: 'en_US', dir: 'ltr', urlPrefix: '', source: true, enabled: true },
          fr: { order: 1, code: 'fr', name: 'French', nativeName: 'Français', hreflang: 'fr', myMemoryCode: 'fr', ogLocale: 'fr_FR', dir: 'ltr', urlPrefix: '/fr', source: false, enabled: true }
        },
        null,
        2
      ) + '\n'
    );

    // Soft-cap exhaustion resets if budget increases; real API exhaustion remains locked today
    const q1 = QuotaTracker.load(tmpDir, { provider: 'cloudflare', dailyLimit: 260000, safetyReserve: 5000 });
    q1.recordUsage(255000);
    q1.markExhausted('Daily character limit / safety reserve reached');
    q1.save();
    const qRaised = QuotaTracker.load(tmpDir, { provider: 'cloudflare', dailyLimit: 1500000, safetyReserve: 5000 });
    assert.equal(qRaised.state.quotaExhausted, false);
    assert.equal(qRaised.canSpend(10000), true);

    qRaised.markExhausted('Daily Neuron limit exceeded');
    qRaised.save();
    const qRealExhausted = QuotaTracker.load(tmpDir, { provider: 'cloudflare', dailyLimit: 1500000, safetyReserve: 5000 });
    assert.equal(qRealExhausted.state.quotaExhausted, true);

    // 2. Protected-token recovery: MT drops [[0]] on masked call, succeeds on unmasked URL/email retry
    fs.rmSync(path.join(tmpDir, 'translations', 'quota.json'), { force: true });
    fs.writeFileSync(
      path.join(tmpDir, 'terms-of-service.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Terms</title><meta name="description" content="Terms" /><link rel="canonical" href="https://imagedownloader.org/terms-of-service" /></head><body><p>Email our agent at admin@imagedownloader.org. Thank you.</p><p>BROKEN_FOREVER_SEGMENT</p></body></html>'
    );

    let brokenCalls = 0;
    const tokenRecoveryProvider = {
      name: 'mock',
      version: 'mock-v1',
      dailyCharLimit: 50000,
      async translateSegment(text) {
        if (text.includes('BROKEN_FOREVER_SEGMENT')) {
          brokenCalls += 1;
          return { ok: false, failed: true, error: 'Chronic MT error', charsUsed: 0 };
        }
        // Simulate IndicTrans2 dropping [[0]] when masked, but keeping raw email when unmasked
        if (text.includes('[[0]]')) {
          return { ok: true, translatedText: text.replace('[[0]]', ''), match: 1, charsUsed: text.length };
        }
        return { ok: true, translatedText: `[FR] ${text}`, match: 1, charsUsed: text.length };
      }
    };

    // Run 1: admin@imagedownloader.org segment recovers automatically; BROKEN_FOREVER_SEGMENT fails (attempts=1)
    await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: false, dryRun: false, skipPreflight: true, retryFailed: false },
      providerOverride: tokenRecoveryProvider
    });
    const recAfter1 = JSON.parse(fs.readFileSync(path.join(tmpDir, 'translations', 'pages', 'fr', 'terms-of-service.json'), 'utf8'));
    assert.equal(recAfter1.segments['text:0'].status, 'needs_review', 'Token recovery should translate email paragraph cleanly');
    assert.ok(recAfter1.segments['text:0'].translatedText.includes('admin@imagedownloader.org'));
    assert.equal(recAfter1.failedAttempts, 1);

    // Run 2: attempts (1) < maxFailedRetries (2) -> retries BROKEN_FOREVER_SEGMENT (attempts becomes 2)
    await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: false, dryRun: false, skipPreflight: true, retryFailed: false },
      providerOverride: tokenRecoveryProvider
    });
    assert.equal(brokenCalls, 2);

    // Run 3: attempts (2) >= maxFailedRetries (2) -> defers chronic failure (0 API calls) while keeping missing-translations entry
    await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: false, dryRun: false, skipPreflight: true, retryFailed: false },
      providerOverride: tokenRecoveryProvider
    });
    assert.equal(brokenCalls, 2, 'Deferred chronic failure must not burn quota on Run 3 without --retry-failed');
    const missingItem = loadMissingTranslations(tmpDir).items['fr:/terms-of-service'];
    assert.ok(missingItem);
    assert.equal(missingItem.status, 'failed');
    assert.equal(missingItem.attempts, 2);

    // Run 4: --retry-failed forces retrying the deferred page
    await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: false, dryRun: false, skipPreflight: true, retryFailed: true },
      providerOverride: tokenRecoveryProvider
    });
    assert.equal(brokenCalls, 3, '--retry-failed must override retry cap');

    // Run 5: Quota pre-check skips preflight & API calls cleanly when today's quota is already exhausted
    const exhaustedQuota = QuotaTracker.load(tmpDir, { provider: 'mock', dailyLimit: 50000, safetyReserve: 250 });
    exhaustedQuota.markExhausted('Upstream 429 daily limit');
    exhaustedQuota.save();
    let apiCallsWhenExhausted = 0;
    const precheckResult = await runAutoTranslation({
      rootDir: tmpDir,
      args: { lang: null, concurrency: 1, limit: Infinity, timeBudgetMs: Infinity, autoEnableNext: false, dryRun: false, skipPreflight: false, retryFailed: false },
      providerOverride: {
        name: 'mock',
        version: 'mock-v1',
        dailyCharLimit: 50000,
        async preflight() {
          apiCallsWhenExhausted += 1;
          return { ok: true, provider: 'mock' };
        },
        async translateSegment() {
          apiCallsWhenExhausted += 1;
          return { ok: true, translatedText: 'x', charsUsed: 1 };
        }
      }
    });
    assert.equal(precheckResult.quotaExhausted, true);
    assert.equal(precheckResult.skippedPrecheck, true);
    assert.equal(apiCallsWhenExhausted, 0, 'Precheck must exit before making preflight/translation API calls');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
