import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DATAFORSEO_LIVE_BASE,
  DATAFORSEO_SANDBOX_BASE,
  DataForSeoClient,
  DataForSeoError,
  getDataForSeoConfig,
  normalizeDomainTarget
} from '../lib/seo/dataforseo-client.js';

test('getDataForSeoConfig rejects placeholders and switches sandbox vs live base URLs', () => {
  const unconfigured = getDataForSeoConfig(process.cwd(), {
    DATAFORSEO_LOGIN: 'your-dataforseo-login',
    DATAFORSEO_PASSWORD: 'your-dataforseo-password'
  });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.baseUrl, DATAFORSEO_LIVE_BASE);

  const sandboxCfg = getDataForSeoConfig(process.cwd(), {
    DATAFORSEO_LOGIN: 'user@example.com',
    DATAFORSEO_PASSWORD: 'secret-password',
    DATAFORSEO_USE_SANDBOX: 'true',
    DATAFORSEO_LOCATION_CODE: '2356',
    DATAFORSEO_LANGUAGE_CODE: 'en'
  });
  assert.equal(sandboxCfg.configured, true);
  assert.equal(sandboxCfg.useSandbox, true);
  assert.equal(sandboxCfg.baseUrl, DATAFORSEO_SANDBOX_BASE);
  assert.equal(sandboxCfg.locationCode, 2356);
});

test('normalizeDomainTarget strips protocol, www, and path', () => {
  assert.equal(normalizeDomainTarget('https://www.imagedownloader.org/chrome-extension'), 'imagedownloader.org');
  assert.equal(normalizeDomainTarget('http://imagedownloader.org/'), 'imagedownloader.org');
});

test('DataForSeoClient sends Basic Auth header and expected v3 payloads', async () => {
  const calls = [];
  const client = new DataForSeoClient({
    login: 'seo@example.com',
    password: 'my-api-password',
    baseUrl: DATAFORSEO_SANDBOX_BASE,
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      return new Response(
        JSON.stringify({
          status_code: 20000,
          cost: 0.01,
          tasks: [{ status_code: 20000, cost: 0.01, result: [{ ok: true }] }]
        }),
        { status: 200 }
      );
    }
  });

  await client.getUserData();
  await client.getDomainOverview({ target: 'https://imagedownloader.org/' });
  await client.getRankedKeywords({ target: 'imagedownloader.org', limit: 25 });
  await client.getBacklinksSummary({ target: 'imagedownloader.org' });
  await client.auditPageInstant({ url: 'https://imagedownloader.org/chrome-extension' });
  await client.getKeywordIdeas({ keywords: ['image downloader'], limit: 10 });
  await client.getSearchVolume({ keywords: ['bulk image downloader'] });

  assert.equal(calls.length, 7);
  const expectedAuth = 'Basic ' + Buffer.from('seo@example.com:my-api-password', 'utf8').toString('base64');
  for (const call of calls) {
    assert.equal(call.headers.Authorization, expectedAuth);
  }

  assert.equal(calls[0].url, 'https://sandbox.dataforseo.com/v3/appendix/user_data');
  assert.equal(calls[0].method, 'GET');

  assert.equal(calls[1].url, 'https://sandbox.dataforseo.com/v3/dataforseo_labs/google/domain_rank_overview/live');
  assert.equal(calls[1].body[0].target, 'imagedownloader.org');

  assert.equal(calls[2].url, 'https://sandbox.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live');
  assert.equal(calls[2].body[0].limit, 25);

  assert.equal(calls[3].url, 'https://sandbox.dataforseo.com/v3/backlinks/summary/live');
  assert.equal(calls[3].body[0].include_subdomains, true);

  assert.equal(calls[4].url, 'https://sandbox.dataforseo.com/v3/on_page/instant_pages');
  assert.equal(calls[4].body[0].url, 'https://imagedownloader.org/chrome-extension');

  assert.equal(calls[5].url, 'https://sandbox.dataforseo.com/v3/dataforseo_labs/google/keyword_ideas/live');
  assert.deepEqual(calls[5].body[0].keywords, ['image downloader']);

  assert.equal(calls[6].url, 'https://sandbox.dataforseo.com/v3/keywords_data/google_ads/search_volume/live');
  assert.deepEqual(calls[6].body[0].keywords, ['bulk image downloader']);
});

test('DataForSeoClient throws DataForSeoError on missing credentials or task failure', async () => {
  const unconfigured = new DataForSeoClient({ login: '', password: '' });
  await assert.rejects(() => unconfigured.getUserData(), DataForSeoError);

  const failing = new DataForSeoClient({
    login: 'seo@example.com',
    password: 'pw',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          status_code: 20000,
          tasks: [{ status_code: 40200, status_message: 'Payment Required.' }]
        }),
        { status: 200 }
      )
  });

  await assert.rejects(
    () => failing.getBacklinksSummary(),
    (err) => err instanceof DataForSeoError && err.apiCode === 40200
  );
});
