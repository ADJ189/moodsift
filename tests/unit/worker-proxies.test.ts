// Unit tests for Worker CORS, TMDB proxy, OMDb proxy, and Image proxy relays.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkCorsOrigin, handleCorsPreflight } from '../../worker/cors.ts';
import { handleImageProxy, parseImagePath } from '../../worker/image-proxy.ts';
import { __resetOmdbGuardForTests } from '../../worker/omdb-guard.ts';
import { handleOmdbProxy } from '../../worker/omdb-proxy.ts';
import { handleSeriesGraphProxy, parseSeriesGraphRoute } from '../../worker/series-graph-proxy.ts';
import { handleTmdbProxy, parseTmdbRoute } from '../../worker/tmdb-proxy.ts';
import * as workerIndex from '../../worker/index.ts';

const ORIGIN = 'https://moodsift.example';

test('CORS: allows same-origin and explicit allowlisted origins, blocks unknown origins', () => {
  const sameOrigin = new Request(`${ORIGIN}/api/tmdb/trending/movie/week`, {
    headers: { Origin: ORIGIN },
  });
  assert.deepEqual(checkCorsOrigin(sameOrigin, {}), { allowed: true, crossOrigin: false, origin: ORIGIN });

  const allowedCross = new Request(`${ORIGIN}/api/tmdb/trending/movie/week`, {
    headers: { Origin: 'https://preview.example' },
  });
  assert.deepEqual(checkCorsOrigin(allowedCross, { ALLOWED_ORIGINS: 'https://preview.example, https://other.example' }), {
    allowed: true,
    crossOrigin: true,
    origin: 'https://preview.example',
  });

  const blockedCross = new Request(`${ORIGIN}/api/tmdb/trending/movie/week`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(checkCorsOrigin(blockedCross, { ALLOWED_ORIGINS: 'https://preview.example' }).allowed, false);
  assert.equal(handleCorsPreflight(blockedCross, { ALLOWED_ORIGINS: 'https://preview.example' }).status, 403);
  const okPreflight = handleCorsPreflight(allowedCross, { ALLOWED_ORIGINS: 'https://preview.example' });
  assert.equal(okPreflight.status, 204);
  assert.equal(okPreflight.headers.get('Access-Control-Allow-Origin'), 'https://preview.example');
});

test('TMDB route parser: accepts allowlisted paths and rejects traversal / unknown endpoints', () => {
  assert.deepEqual(parseTmdbRoute('/api/tmdb/discover/movie'), { ok: true, routePath: '/discover/movie' });
  assert.deepEqual(parseTmdbRoute('/api/tmdb/person/525/combined_credits'), { ok: true, routePath: '/person/525/combined_credits' });
  assert.deepEqual(parseTmdbRoute('/api/tmdb/movie/603/watch/providers'), { ok: true, routePath: '/movie/603/watch/providers' });
  assert.deepEqual(parseTmdbRoute('/api/tmdb/find/tt1375666'), { ok: true, routePath: '/find/tt1375666' });

  assert.equal(parseTmdbRoute('/api/tmdb/account/123').ok, false);
  assert.equal(parseTmdbRoute('/api/tmdb/movie/603/../account').ok, false);
  assert.equal(parseTmdbRoute('/api/tmdb/search/%2e%2e').ok, false);
  assert.equal(parseTmdbRoute('/api/tmdb/authentication/token/new').ok, false);
});

test('handleTmdbProxy: returns 503 when unconfigured, injects Bearer token, strips unknown params', async () => {
  const url = new URL(`${ORIGIN}/api/tmdb/search/person?query=Nolan&api_key=attacker&evil=1`);
  const req = new Request(url.toString());

  const missing = await handleTmdbProxy(req, url, {});
  assert.equal(missing.status, 503);

  let capturedUrl = '';
  let capturedAuth = '';
  const ok = await handleTmdbProxy(
    req,
    url,
    { TMDB_TOKEN: 'server-secret-token' },
    {
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        capturedAuth = new Headers(init?.headers).get('authorization') ?? '';
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }
  );
  assert.equal(ok.status, 200);
  assert.equal(capturedAuth, 'Bearer server-secret-token');
  assert.ok(capturedUrl.includes('query=Nolan'));
  assert.equal(capturedUrl.includes('attacker'), false);
  assert.equal(capturedUrl.includes('evil'), false);
  assert.equal(ok.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');

  // Legacy VITE_* runtime secret names are accepted as fallbacks for Workers
  // migrated from pre-proxy Build variables (never read in client bundles).
  let legacyAuth = '';
  const legacyRes = await handleTmdbProxy(
    req,
    url,
    { TMDB_TOKEN: '""', VITE_TMDB_TOKEN: '"Bearer legacy-token"' },
    {
      fetchImpl: async (_input, init) => {
        legacyAuth = new Headers(init?.headers).get('authorization') ?? '';
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }
  );
  assert.equal(legacyRes.status, 200);
  assert.equal(legacyAuth, 'Bearer legacy-token');

  // Legacy VITE_TMDB_KEY fallback also works when TMDB_KEY is absent.
  let legacyKeyUrl = '';
  const legacyKeyRes = await handleTmdbProxy(
    req,
    url,
    { VITE_TMDB_KEY: 'legacy-v3-key' },
    {
      fetchImpl: async (input) => {
        legacyKeyUrl = String(input);
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }
  );
  assert.equal(legacyKeyRes.status, 200);
  assert.ok(legacyKeyUrl.includes('api_key=legacy-v3-key'));

  // Quoted / accidental "Bearer " prefix is normalized cleanly.
  let normalizedAuth = '';
  const quotedRes = await handleTmdbProxy(
    req,
    url,
    { TMDB_TOKEN: '"Bearer server-secret-token"' },
    {
      fetchImpl: async (_input, init) => {
        normalizedAuth = new Headers(init?.headers).get('authorization') ?? '';
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }
  );
  assert.equal(quotedRes.status, 200);
  assert.equal(normalizedAuth, 'Bearer server-secret-token');
});

test('handleOmdbProxy: validates params, injects OMDB_KEY server-side, returns empty HEAD body', async () => {
  __resetOmdbGuardForTests();
  const badUrl = new URL(`${ORIGIN}/api/omdb?i=not-an-id`);
  assert.equal((await handleOmdbProxy(new Request(badUrl.toString()), badUrl, { OMDB_KEY: 'k' })).status, 400);

  const url = new URL(`${ORIGIN}/api/omdb?t=Arrival&y=2016`);
  assert.equal((await handleOmdbProxy(new Request(url.toString()), url, {})).status, 503);

  let captured = '';
  const headRes = await handleOmdbProxy(
    new Request(url.toString(), { method: 'HEAD' }),
    url,
    { OMDB_KEY: 'server-omdb-key' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response('{"Response":"True"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    }
  );
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');
  assert.ok(captured.includes('apikey=server-omdb-key'));

  let capturedLegacyOmdb = '';
  const legacyOmdb = await handleOmdbProxy(
    new Request(url.toString()),
    url,
    { OMDB_KEY: '""', VITE_OMDB_KEY: 'legacy-omdb-key' },
    {
      fetchImpl: async (input) => {
        capturedLegacyOmdb = String(input);
        return new Response('{"Response":"True"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    }
  );
  assert.equal(legacyOmdb.status, 200);
  assert.ok(capturedLegacyOmdb.includes('apikey=legacy-omdb-key'));

  let capturedQuotedOmdb = '';
  __resetOmdbGuardForTests();
  const quotedOmdb = await handleOmdbProxy(
    new Request(url.toString()),
    url,
    { OMDB_KEY: '"quoted-omdb-key"' },
    {
      fetchImpl: async (input) => {
        capturedQuotedOmdb = String(input);
        return new Response('{"Response":"True"}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    }
  );
  assert.equal(quotedOmdb.status, 200);
  assert.ok(capturedQuotedOmdb.includes('apikey=quoted-omdb-key'));
});

test('handleImageProxy: validates size/filename, enforces image/* and immutable cache headers', async () => {
  assert.deepEqual(parseImagePath('/api/img/w500/abc_123.jpg'), { ok: true, size: 'w500', filename: 'abc_123.jpg' });
  assert.deepEqual(parseImagePath('/api/img/w500/abc_123.JPG'), { ok: true, size: 'w500', filename: 'abc_123.JPG' });
  assert.equal(parseImagePath('/api/img/w999/abc.jpg').ok, false);
  assert.equal(parseImagePath('/api/img/w500/../../secret.jpg').ok, false);
  assert.equal(parseImagePath('/api/img/w500/abc.svg').ok, false);

  const url = new URL(`${ORIGIN}/api/img/w500/poster_1.jpg`);
  const htmlSpoof = await handleImageProxy(
    new Request(url.toString()),
    url,
    {},
    { fetchImpl: async () => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }) }
  );
  assert.equal(htmlSpoof.status, 502);

  const ok = await handleImageProxy(
    new Request(url.toString()),
    url,
    {},
    {
      fetchImpl: async () =>
        new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '3' },
        }),
    }
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
  assert.ok(ok.headers.get('Cache-Control')?.includes('immutable'));

  const encoded = await handleImageProxy(
    new Request(url.toString()),
    url,
    {},
    {
      fetchImpl: async () =>
        new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '1', 'Content-Encoding': 'gzip' },
        }),
    }
  );
  assert.equal(encoded.status, 200);
  assert.equal(encoded.headers.get('Content-Length'), null);
});

test('wrangler.jsonc enables fetch_redirect_error for compatibility dates before 2026-12-22', () => {
  const raw = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  // Strip single-line `//` comments outside string literals before JSON.parse.
  const stripped = raw.replace(/"(?:\\.|[^"\\])*"|\/\/.*$/gm, (match: string) => (match.startsWith('//') ? '' : match));
  const cfg = JSON.parse(stripped) as {
    compatibility_date?: string;
    compatibility_flags?: string[];
  };
  const compatibilityDate = cfg.compatibility_date;
  assert.ok(compatibilityDate, 'compatibility_date must be set');
  if (compatibilityDate && compatibilityDate < '2026-12-22') {
    assert.ok(
      Array.isArray(cfg.compatibility_flags) && cfg.compatibility_flags.includes('fetch_redirect_error'),
      `compatibility_date ${compatibilityDate} requires compatibility_flags to include "fetch_redirect_error" for redirect: "error"`
    );
  }
});

test('wrangler.jsonc mirrors every top-level durable_objects binding in previews', () => {
  const raw = readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
  const stripped = raw.replace(/"(?:\\.|[^"\\])*"|\/\/.*$/gm, (match: string) => (match.startsWith('//') ? '' : match));
  const cfg = JSON.parse(stripped) as {
    durable_objects?: { bindings?: Array<{ name: string; class_name: string }> };
    previews?: { durable_objects?: { bindings?: Array<{ name: string; class_name: string }> } };
  };
  const prodBindings = cfg.durable_objects?.bindings ?? [];
  const previewBindings = cfg.previews?.durable_objects?.bindings ?? [];
  assert.ok(prodBindings.length > 0, 'expected top-level durable_objects bindings');
  for (const binding of prodBindings) {
    assert.ok(
      previewBindings.some((p) => p.name === binding.name && p.class_name === binding.class_name),
      `previews.durable_objects.bindings is missing ${binding.name} (${binding.class_name})`
    );
  }
});

test('proxy handlers return 502 without leaking upstream error details on fetch rejection', async () => {
  __resetOmdbGuardForTests();
  const tmdbUrl = new URL(`${ORIGIN}/api/tmdb/discover/movie`);
  const omdbUrl = new URL(`${ORIGIN}/api/omdb?t=Arrival&y=2016`);
  const imgUrl = new URL(`${ORIGIN}/api/img/w500/poster_1.jpg`);
  const throwingFetch = async () => {
    throw new TypeError('Invalid redirect value: https://www.omdbapi.com/?apikey=super-secret');
  };

  const tmdbRes = await handleTmdbProxy(
    new Request(tmdbUrl.toString()),
    tmdbUrl,
    { TMDB_TOKEN: 'secret-token' },
    { fetchImpl: throwingFetch }
  );
  assert.equal(tmdbRes.status, 502);
  const tmdbBody = await tmdbRes.text();
  assert.equal(tmdbBody.includes('super-secret'), false);
  assert.equal(tmdbBody.includes('secret-token'), false);
  assert.deepEqual(JSON.parse(tmdbBody), { error: 'tmdb-upstream-failed' });

  const omdbRes = await handleOmdbProxy(
    new Request(omdbUrl.toString()),
    omdbUrl,
    { OMDB_KEY: 'super-secret' },
    { fetchImpl: throwingFetch }
  );
  assert.equal(omdbRes.status, 502);
  const omdbBody = await omdbRes.text();
  assert.equal(omdbBody.includes('super-secret'), false);
  assert.deepEqual(JSON.parse(omdbBody), { error: 'omdb-upstream-failed' });

  const imgRes = await handleImageProxy(
    new Request(imgUrl.toString()),
    imgUrl,
    {},
    { fetchImpl: throwingFetch }
  );
  assert.equal(imgRes.status, 502);
  assert.deepEqual(JSON.parse(await imgRes.text()), { error: 'image-upstream-failed' });
});

test('worker/index.ts only exports default handler, OmdbQuotaGuard, and SeriesGraphRateLimiter DO classes', () => {
  assert.deepEqual(Object.keys(workerIndex).sort(), ['OmdbQuotaGuard', 'SeriesGraphRateLimiter', 'default']);
});

test('worker blocks .map asset requests, rejects foreign /models Origin, enforces rate limits, and handles thrown errors', async () => {
  const { __resetRateLimitsForTests } = await import('../../worker/rate-limit.ts');
  __resetRateLimitsForTests();

  const assets = {
    fetch: async () => new Response('ok', { status: 200 }),
  };

  // H-01: .map files never served
  const mapRes = await workerIndex.default.fetch(new Request(`${ORIGIN}/assets/index-abc.js.map`), { ASSETS: assets });
  assert.equal(mapRes.status, 404);
  assert.equal(mapRes.headers.get('Cache-Control'), 'no-store');

  // H-02: foreign Origin rejected before model proxy fetch
  const foreignModel = await workerIndex.default.fetch(
    new Request(`${ORIGIN}/models/onnx-community/Qwen3-0.6B-ONNX/resolve/main/config.json`, {
      headers: { Origin: 'https://evil.example' },
    }),
    { ASSETS: assets }
  );
  assert.equal(foreignModel.status, 403);

  // H-02: rate limit returns 429 with Retry-After after exhausting bucket
  __resetRateLimitsForTests();
  let lastStatus = 0;
  let retryAfter: string | null = null;
  for (let i = 0; i < 32; i++) {
    const res = await workerIndex.default.fetch(
      new Request(`${ORIGIN}/models/invalid`, {
        headers: { 'cf-connecting-ip': '203.0.113.10' },
      }),
      { ASSETS: assets }
    );
    lastStatus = res.status;
    retryAfter = res.headers.get('Retry-After');
    if (lastStatus === 429) break;
  }
  assert.equal(lastStatus, 429);
  assert.ok(retryAfter && Number(retryAfter) >= 1);

  // M-20: top-level error boundary returns generic JSON 500 with security headers
  const boomRes = await workerIndex.default.fetch(new Request(`${ORIGIN}/`), {
    ASSETS: {
      fetch: async () => {
        throw new Error('boom-secret-detail');
      },
    },
  });
  assert.equal(boomRes.status, 500);
  assert.equal(boomRes.headers.get('Cache-Control'), 'no-store');
  assert.equal(boomRes.headers.get('X-Content-Type-Options'), 'nosniff');
  const boomBody = await boomRes.text();
  assert.equal(boomBody.includes('boom-secret-detail'), false);
  assert.deepEqual(JSON.parse(boomBody), { error: 'internal-error' });

  // L-01: unsupported /api/health method returns 405; unknown /api/* returns JSON 404
  const badMethod = await workerIndex.default.fetch(new Request(`${ORIGIN}/api/health`, { method: 'POST' }), { ASSETS: assets });
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.get('Allow'), 'GET, HEAD, OPTIONS');
  const unknownApi = await workerIndex.default.fetch(new Request(`${ORIGIN}/api/does-not-exist`), { ASSETS: assets });
  assert.equal(unknownApi.status, 404);

  // /api/health reports true when legacy VITE_* runtime secrets are bound
  const legacyHealth = await workerIndex.default.fetch(new Request(`${ORIGIN}/api/health`), {
    ASSETS: assets,
    VITE_TMDB_TOKEN: 'legacy-tmdb',
    VITE_OMDB_KEY: 'legacy-omdb',
  });
  assert.equal(legacyHealth.status, 200);
  assert.deepEqual(JSON.parse(await legacyHealth.text()), {
    ok: true,
    tmdbConfigured: true,
    omdbConfigured: true,
    seriesGraphConfigured: false,
  });
});

test('Series Graph proxy: allowlist, no VITE_ fallback, split cache, 429 Retry-After, body cap, TMDB season route', async () => {
  const { __resetSeriesGraphLimiterForTests } = await import('../../worker/series-graph-limiter.ts');
  __resetSeriesGraphLimiterForTests();

  assert.deepEqual(parseTmdbRoute('/api/tmdb/tv/1396/season/1'), { ok: true, routePath: '/tv/1396/season/1' });
  assert.equal(parseTmdbRoute('/api/tmdb/tv/1396/season/abc').ok, false);

  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396').ok, true);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/episodes').ok, true);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/comments').ok, true);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/seasons/1/episodes/2/comments').ok, true);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/films/27205').ok, true);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/films/27205/comments').ok, true);

  // Reject batch, traversal, OAuth/write paths, bad IDs
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows').ok, false);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/0').ok, false);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/../films/1').ok, false);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/%2e%2e').ok, false);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/shows/1396/seasons/1/episodes/2').ok, false);
  assert.equal(parseSeriesGraphRoute('/api/series-graph/me/ratings').ok, false);

  // Unconfigured & strictly ignores VITE_SERIES_GRAPH_KEY
  const showUrl = new URL(`${ORIGIN}/api/series-graph/shows/1396`);
  const unconf = await handleSeriesGraphProxy(
    new Request(showUrl.toString()),
    showUrl,
    { VITE_SERIES_GRAPH_KEY: 'ignored' } as never,
  );
  assert.equal(unconf.status, 503);

  // POST rejected
  const postRes = await handleSeriesGraphProxy(
    new Request(showUrl.toString(), { method: 'POST' }),
    showUrl,
    { SERIES_GRAPH_KEY: 'sg-secret' },
  );
  assert.equal(postRes.status, 405);

  // Ratings response: X-API-Key header injected, 6h edge cache
  let capturedKey = '';
  let capturedUrl = '';
  const showOk = await handleSeriesGraphProxy(
    new Request(showUrl.toString()),
    showUrl,
    { SERIES_GRAPH_KEY: 'sg-secret' },
    {
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        capturedKey = new Headers(init?.headers).get('x-api-key') ?? '';
        return new Response(JSON.stringify({ id: 1396, rating: 9.1, votes: 1200 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  );
  assert.equal(showOk.status, 200);
  assert.equal(capturedKey, 'sg-secret');
  assert.equal(capturedUrl, 'https://api.seriesgraph.com/v1/shows/1396');
  assert.equal(showOk.headers.get('Cache-Control'), 'public, max-age=3600, s-maxage=21600');
  assert.equal((await showOk.text()).includes('sg-secret'), false);

  // Comments response: always no-store, strict sort/limit param allowlist
  const commUrl = new URL(`${ORIGIN}/api/series-graph/films/27205/comments?sort=best&limit=20&evil=1`);
  let commUpstreamUrl = '';
  const commOk = await handleSeriesGraphProxy(
    new Request(commUrl.toString()),
    commUrl,
    { SERIES_GRAPH_KEY: 'sg-secret' },
    {
      fetchImpl: async (input) => {
        commUpstreamUrl = String(input);
        return new Response(JSON.stringify({ comments: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  );
  assert.equal(commOk.status, 200);
  assert.equal(commOk.headers.get('Cache-Control'), 'no-store');
  assert.equal(commUpstreamUrl, 'https://api.seriesgraph.com/v1/films/27205/comments?sort=best&limit=20');

  // Invalid sort / limit rejected
  const badSortUrl = new URL(`${ORIGIN}/api/series-graph/shows/1396/comments?sort=random`);
  assert.equal((await handleSeriesGraphProxy(new Request(badSortUrl.toString()), badSortUrl, { SERIES_GRAPH_KEY: 'k' })).status, 400);
  const badLimitUrl = new URL(`${ORIGIN}/api/series-graph/shows/1396/comments?limit=99`);
  assert.equal((await handleSeriesGraphProxy(new Request(badLimitUrl.toString()), badLimitUrl, { SERIES_GRAPH_KEY: 'k' })).status, 400);

  // 429 forwards sanitized Retry-After
  const rlRes = await handleSeriesGraphProxy(
    new Request(showUrl.toString()),
    showUrl,
    { SERIES_GRAPH_KEY: 'k' },
    {
      fetchImpl: async () => new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } }),
    },
  );
  assert.equal(rlRes.status, 429);
  assert.equal(rlRes.headers.get('Retry-After'), '7');

  // Oversized show body (> 32 KiB) rejected with 502
  const bigShow = await handleSeriesGraphProxy(
    new Request(showUrl.toString()),
    showUrl,
    { SERIES_GRAPH_KEY: 'k' },
    {
      fetchImpl: async () => new Response('x'.repeat(40 * 1024), { status: 200 }),
    },
  );
  assert.equal(bigShow.status, 502);
  assert.deepEqual(JSON.parse(await bigShow.text()), { error: 'series-graph-response-too-large' });

  // /api/health reports seriesGraphConfigured boolean only
  const healthRes = await workerIndex.default.fetch(new Request(`${ORIGIN}/api/health`), {
    ASSETS: { fetch: async () => new Response('ok') },
    SERIES_GRAPH_KEY: 'do-not-leak',
  });
  const healthText = await healthRes.text();
  assert.equal(healthText.includes('do-not-leak'), false);
  assert.equal(JSON.parse(healthText).seriesGraphConfigured, true);
});

test('SeriesGraphRateLimiter DO enforces <= 5 req/s across clients/isolates and fails closed on error', async () => {
  const { SeriesGraphRateLimiter, acquireSeriesGraphUpstreamSlot } = await import(
    '../../worker/series-graph-limiter.ts'
  );
  const store = new Map<string, unknown>();
  const state = {
    storage: {
      async get<T>(key: string): Promise<T | undefined> {
        return store.get(key) as T | undefined;
      },
      async put(key: string, value: unknown): Promise<void> {
        store.set(key, value);
      },
    },
    async blockConcurrencyWhile<T>(cb: () => Promise<T>): Promise<T> {
      return cb();
    },
  };
  const limiterObj = new SeriesGraphRateLimiter(state);
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (input: string | URL | Request, init?: RequestInit) => limiterObj.fetch(new Request(input, init)),
    }),
  };

  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await acquireSeriesGraphUpstreamSlot(namespace), { allowed: true, retryAfterSec: 0 });
  }
  const sixth = await acquireSeriesGraphUpstreamSlot(namespace);
  assert.equal(sixth.allowed, false);
  assert.ok(sixth.retryAfterSec >= 1);

  const failingNamespace = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () => {
        throw new Error('DO unavailable');
      },
    }),
  };
  const failed = await acquireSeriesGraphUpstreamSlot(failingNamespace);
  assert.equal(failed.allowed, false);
  assert.ok(failed.retryAfterSec >= 1);
});

test('Series Graph proxy edge cache stores CORS-free ratings only, skips comments, and applies CORS per request', async () => {
  const { __resetSeriesGraphLimiterForTests } = await import('../../worker/series-graph-limiter.ts');
  __resetSeriesGraphLimiterForTests();

  const cacheMap = new Map<string, Response>();
  const fakeCache = {
    async match(req: RequestInfo | URL): Promise<Response | undefined> {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      return cacheMap.get(key)?.clone();
    },
    async put(req: RequestInfo | URL, res: Response): Promise<void> {
      const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      cacheMap.set(key, res.clone());
    },
  } as unknown as Cache;

  let upstreamCalls = 0;
  const fetchImpl = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ id: 1396, rating: 9.5, votes: 2000 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const env = { SERIES_GRAPH_KEY: 'sg-secret', ALLOWED_ORIGINS: 'https://a.example, https://b.example' };
  const showUrl = new URL(`${ORIGIN}/api/series-graph/shows/1396`);

  const r1 = await handleSeriesGraphProxy(
    new Request(showUrl.toString(), { headers: { Origin: 'https://a.example' } }),
    showUrl,
    env,
    { fetchImpl, edgeCache: fakeCache },
  );
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('Access-Control-Allow-Origin'), 'https://a.example');
  assert.equal(upstreamCalls, 1);

  const stored = [...cacheMap.values()][0];
  assert.ok(stored, 'ratings response must be stored in edge cache');
  assert.equal(stored.headers.get('Access-Control-Allow-Origin'), null, 'cached copy must not include CORS header');

  // Second request from a different allowed origin hits cache and receives its own CORS header
  const r2 = await handleSeriesGraphProxy(
    new Request(showUrl.toString(), { headers: { Origin: 'https://b.example' } }),
    showUrl,
    env,
    { fetchImpl, edgeCache: fakeCache },
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('Access-Control-Allow-Origin'), 'https://b.example');
  assert.equal(upstreamCalls, 1, 'cache hit must not hit upstream');

  // Comments must never populate edge cache
  const commUrl = new URL(`${ORIGIN}/api/series-graph/shows/1396/comments?sort=best&limit=5`);
  const beforeSize = cacheMap.size;
  const rc = await handleSeriesGraphProxy(new Request(commUrl.toString()), commUrl, env, {
    fetchImpl: async () => new Response(JSON.stringify({ comments: [] }), { status: 200 }),
    edgeCache: fakeCache,
  });
  assert.equal(rc.status, 200);
  assert.equal(rc.headers.get('Cache-Control'), 'no-store');
  assert.equal(cacheMap.size, beforeSize, 'comments must never enter edge cache');
});

test('worker blocks percent-encoded %2emap, omdb-proxy caps streaming bodies at 64 KiB, and rate-limit ignores x-forwarded-for', async () => {
  __resetOmdbGuardForTests();
  const assets = { fetch: async () => new Response('ok', { status: 200 }) };
  const encMap = await workerIndex.default.fetch(new Request(`${ORIGIN}/assets/index%2emap`), { ASSETS: assets });
  assert.equal(encMap.status, 404);
  assert.equal(encMap.headers.get('Cache-Control'), 'no-store');

  const bigUrl = new URL(`${ORIGIN}/api/omdb?t=Arrival&y=2016`);
  const oversized = new Response('x'.repeat(70 * 1024), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const bigRes = await handleOmdbProxy(
    new Request(bigUrl.toString()),
    bigUrl,
    { OMDB_KEY: 'k' },
    { fetchImpl: async () => oversized }
  );
  assert.equal(bigRes.status, 502);
  assert.deepEqual(JSON.parse(await bigRes.text()), { error: 'omdb-response-too-large' });

  // Spoofing x-forwarded-for without cf-connecting-ip shares the 'local' bucket instead of bypassing limits.
  const { __resetRateLimitsForTests, checkRateLimit } = await import('../../worker/rate-limit.ts');
  __resetRateLimitsForTests();
  const tinyRule = { name: 'test-xff', capacity: 1, refillPerSec: 0.01 };
  const r1 = checkRateLimit(new Request(ORIGIN, { headers: { 'x-forwarded-for': '1.2.3.4' } }), tinyRule, 1000);
  const r2 = checkRateLimit(new Request(ORIGIN, { headers: { 'x-forwarded-for': '5.6.7.8' } }), tinyRule, 1000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, false);
});

test('TMDB proxy allowlists with_type (0..6 only) and strips invalid with_type values', async () => {
  const validUrl = new URL(`${ORIGIN}/api/tmdb/discover/tv?with_type=2`);
  let captured = '';
  const ok = await handleTmdbProxy(
    new Request(validUrl.toString()),
    validUrl,
    { TMDB_TOKEN: 'tok' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      },
    },
  );
  assert.equal(ok.status, 200);
  assert.ok(captured.includes('with_type=2'), `Expected with_type=2 in ${captured}`);

  const invalidUrl = new URL(`${ORIGIN}/api/tmdb/discover/tv?with_type=99`);
  let capturedBad = '';
  const okBad = await handleTmdbProxy(
    new Request(invalidUrl.toString()),
    invalidUrl,
    { TMDB_TOKEN: 'tok' },
    {
      fetchImpl: async (input) => {
        capturedBad = String(input);
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      },
    },
  );
  assert.equal(okBad.status, 200);
  assert.equal(capturedBad.includes('with_type'), false, `Invalid with_type should be stripped: ${capturedBad}`);
});

test('TMDB proxy allowlists /watch/providers/{movie|tv} and validated with_watch_monetization_types', async () => {
  assert.deepEqual(parseTmdbRoute('/api/tmdb/watch/providers/movie'), { ok: true, routePath: '/watch/providers/movie' });
  assert.deepEqual(parseTmdbRoute('/api/tmdb/watch/providers/tv'), { ok: true, routePath: '/watch/providers/tv' });
  assert.equal(parseTmdbRoute('/api/tmdb/watch/providers/person').ok, false);

  const validUrl = new URL(`${ORIGIN}/api/tmdb/discover/movie?with_watch_providers=8|337&watch_region=US&with_watch_monetization_types=flatrate`);
  let captured = '';
  const ok = await handleTmdbProxy(
    new Request(validUrl.toString()),
    validUrl,
    { TMDB_TOKEN: 'tok' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      },
    },
  );
  assert.equal(ok.status, 200);
  assert.ok(captured.includes('with_watch_monetization_types=flatrate'), captured);

  const badUrl = new URL(`${ORIGIN}/api/tmdb/discover/movie?with_watch_monetization_types=flatrate|pirate`);
  let capturedBad = '';
  const okBad = await handleTmdbProxy(
    new Request(badUrl.toString()),
    badUrl,
    { TMDB_TOKEN: 'tok' },
    {
      fetchImpl: async (input) => {
        capturedBad = String(input);
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      },
    },
  );
  assert.equal(okBad.status, 200);
  assert.ok(capturedBad.includes('with_watch_monetization_types=flatrate'), capturedBad);
  assert.equal(capturedBad.includes('pirate'), false, capturedBad);
});
