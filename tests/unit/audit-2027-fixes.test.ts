// Regression tests for the January 2027 Moodsift code & security audit (Findings 1–9).
// Node 26 strip-only safe and Bun compatible.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createEngine } from '../../src/lib/ai-engine.ts';
import { resolveVerifiedWasmUrls, type RuntimeManifestShape } from '../../src/lib/ai-runtime-integrity.ts';
import {
  __resetInMemoryStateForTests,
  applyTasteMemoryImport,
  dismissTitle,
  EXPORT_FORMAT,
  getDismissedKeys,
  getProfile,
  handleProfileStorageEvent,
  isInWatchlist,
  isPersonalizationPaused,
  parseTasteMemoryImport,
  setPersonalizationPaused,
  subscribeTasteMemory,
  toggleWatchlist,
} from '../../src/lib/profile.ts';
import type { CatalogItem } from '../../src/lib/types.ts';
import { allowedModels, handleModelProxy, parseModelPath } from '../../worker/model-proxy.ts';
import { __resetOmdbGuardForTests, OmdbQuotaGuard, type OmdbGuardNamespace } from '../../worker/omdb-guard.ts';
import { handleOmdbProxy } from '../../worker/omdb-proxy.ts';
import { __resetRateLimitsForTests, checkRateLimit, normalizeClientIp, RELAY_LIMITS } from '../../worker/rate-limit.ts';
import { SERIES_GRAPH_GLOBAL_MAX_PER_SEC } from '../../worker/series-graph-limiter.ts';
import { handleTmdbProxy } from '../../worker/tmdb-proxy.ts';
import { mockLocalStorage, restoreLocalStorage } from './storage-mock-helper.ts';

const ORIGIN = 'https://moodsift.example';
const PROFILE_KEY = 'cinematch.profile.v2';
const MEMORY_KEY = 'cinematch.taste-memory:v1';
const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
  __resetInMemoryStateForTests();
  __resetRateLimitsForTests();
  __resetOmdbGuardForTests();
  restoreLocalStorage();
});

function makeItem(id: number, title: string, tmdbType: 'movie' | 'tv' = 'movie'): CatalogItem {
  return {
    id,
    title,
    year: 2024,
    type: tmdbType === 'movie' ? 'movie' : 'series',
    tmdbType,
    posterPath: null,
    backdropPath: null,
    genreIds: [18],
    genres: ['drama'],
    vibe: ['dark'],
    language: 'en',
    era: 'recent',
    voteAverage: 8.1,
    voteCount: 500,
    popularity: 50,
    overview: 'Test title',
  };
}

function makeFakeOmdbGuard(): OmdbGuardNamespace {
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
  const guardObj = new OmdbQuotaGuard(state);
  return {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: (input: string | URL | Request, init?: RequestInit) => guardObj.fetch(new Request(input, init)),
    }),
  };
}

test('Finding 1: cross-tab storage event reloads without writing back and prevents overwriting watchlist', () => {
  const store = new Map<string, string>();
  let writes = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes += 1;
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    },
  });

  // Tab B starts and loads initial profile.
  __resetInMemoryStateForTests();
  getProfile();
  const initialRecord = store.get(PROFILE_KEY)!;
  assert.ok(initialRecord);

  // Simulate Tab A adding movie:101 and writing to the shared localStorage.
  const tabAPayload = {
    ...JSON.parse(initialRecord.slice('MOODPROFILE|3|json|'.length)),
    watchlist: [{ id: 101, tmdbType: 'movie', title: 'Alpha', year: 2024, posterPath: null, addedAt: Date.now() }],
  };
  const tabARecord = `MOODPROFILE|3|json|${JSON.stringify(tabAPayload)}`;
  store.set(PROFILE_KEY, tabARecord);

  // Tab B receives the storage event: MUST reload WITHOUT writing back.
  let notifications = 0;
  const unsub = subscribeTasteMemory(() => {
    notifications += 1;
  });
  const writesBeforeEvent = writes;
  handleProfileStorageEvent({ key: PROFILE_KEY, newValue: tabARecord });
  assert.equal(writes, writesBeforeEvent, 'storage event reload must never write back to localStorage');
  assert.equal(notifications, 1, 'subscribers must be notified so UI refreshes');
  assert.equal(isInWatchlist({ id: 101, tmdbType: 'movie' }), true);

  // Tab B now adds movie:202: BOTH titles must survive.
  toggleWatchlist(makeItem(202, 'Beta'));
  assert.equal(isInWatchlist({ id: 101, tmdbType: 'movie' }), true);
  assert.equal(isInWatchlist({ id: 202, tmdbType: 'movie' }), true);

  // Cross-tab pause toggle propagates via KEY_MEMORY without writing back.
  const writesBeforePause = writes;
  store.set(MEMORY_KEY, JSON.stringify({ version: 1, paused: true }));
  handleProfileStorageEvent({ key: MEMORY_KEY, newValue: store.get(MEMORY_KEY)! });
  assert.equal(writes, writesBeforePause);
  assert.equal(isPersonalizationPaused(), true);
  setPersonalizationPaused(false);

  // Cross-tab erase (newValue === null) resets in-memory profile without resurrecting storage.
  const writesBeforeErase = writes;
  store.delete(PROFILE_KEY);
  handleProfileStorageEvent({ key: PROFILE_KEY, newValue: null });
  assert.equal(writes, writesBeforeErase, 'erased storage event must not write back');
  assert.equal(isInWatchlist({ id: 101, tmdbType: 'movie' }), false);

  unsub();
});

test('Finding 2: OmdbQuotaGuard caches hits and misses and enforces daily UTC quota cap', async () => {
  const guard = makeFakeOmdbGuard();
  const env = { OMDB_KEY: 'secret-omdb', OMDB_GUARD: guard, OMDB_DAILY_LIMIT: '2' };
  let upstreamCalls = 0;

  const okFetch = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ Response: 'True', Title: 'Heat', imdbRating: '8.3' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // First lookup hits upstream and caches (quota 1/2).
  const url1 = new URL(`${ORIGIN}/api/omdb?t=Heat&y=1995`);
  const r1 = await handleOmdbProxy(new Request(url1.toString()), url1, env, { fetchImpl: okFetch });
  assert.equal(r1.status, 200);
  assert.equal(upstreamCalls, 1);

  // Repeat lookup (even different casing/whitespace) hits guard cache without spending quota.
  const url1b = new URL(`${ORIGIN}/api/omdb?t=%20heat%20&y=1995`);
  const r1b = await handleOmdbProxy(new Request(url1b.toString()), url1b, env, { fetchImpl: okFetch });
  assert.equal(r1b.status, 200);
  assert.equal(upstreamCalls, 1, 'cached lookup must not hit upstream');

  // Negative lookup (Response: "False") caches internally while keeping browser Cache-Control no-store (quota 2/2).
  const missUrl = new URL(`${ORIGIN}/api/omdb?t=DoesNotExist&y=2099`);
  const missFetch = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ Response: 'False', Error: 'Movie not found!' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const m1 = await handleOmdbProxy(new Request(missUrl.toString()), missUrl, env, { fetchImpl: missFetch });
  assert.equal(m1.status, 200);
  assert.equal(m1.headers.get('Cache-Control'), 'no-store');
  assert.equal(upstreamCalls, 2);

  const m2 = await handleOmdbProxy(new Request(missUrl.toString()), missUrl, env, { fetchImpl: missFetch });
  assert.equal(m2.status, 200);
  assert.equal(m2.headers.get('Cache-Control'), 'no-store');
  assert.equal(upstreamCalls, 2, 'repeated negative lookup must hit guard cache');

  // Third distinct uncached title hits daily quota cap (429 + Retry-After).
  const url3 = new URL(`${ORIGIN}/api/omdb?t=Arrival&y=2016`);
  const r3 = await handleOmdbProxy(new Request(url3.toString()), url3, env, { fetchImpl: okFetch });
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get('Retry-After')) >= 1);
  assert.equal(upstreamCalls, 2);

  // Per-client OMDb limit cannot drain 1,000 requests in 21 minutes.
  const maxIn21Min = RELAY_LIMITS.omdb.capacity + RELAY_LIMITS.omdb.refillPerSec * (21 * 60);
  assert.ok(maxIn21Min < 200, `expected tight OMDb rate limit, got ${maxIn21Min} in 21 min`);
});

test('Finding 3: Series Graph per-client limit stays well below global 5 req/s quota', () => {
  assert.ok(RELAY_LIMITS.seriesGraph.capacity < SERIES_GRAPH_GLOBAL_MAX_PER_SEC);
  assert.ok(RELAY_LIMITS.seriesGraph.refillPerSec * 4 < SERIES_GRAPH_GLOBAL_MAX_PER_SEC);
});

test('Finding 4: IPv6 addresses share /64 prefix buckets and IPv4-mapped IPv6 normalizes to IPv4', () => {
  assert.equal(normalizeClientIp('2001:0db8:0001:0002::1'), '2001:db8:1:2::/64');
  assert.equal(normalizeClientIp('2001:db8:1:2:ffff:aaaa:bbbb:cccc'), '2001:db8:1:2::/64');
  assert.equal(normalizeClientIp('[2001:db8:1:2::99]'), '2001:db8:1:2::/64');
  assert.equal(normalizeClientIp('::ffff:203.0.113.5'), '203.0.113.5');
  assert.equal(normalizeClientIp('203.0.113.5'), '203.0.113.5');

  __resetRateLimitsForTests();
  let allowed = 0;
  for (let i = 1; i <= 500; i++) {
    const res = checkRateLimit(
      new Request(ORIGIN, { headers: { 'cf-connecting-ip': `2001:db8:abcd:1234::${i.toString(16)}` } }),
      RELAY_LIMITS.tmdb,
      1_000_000,
    );
    if (res.allowed) allowed += 1;
  }
  assert.equal(allowed, RELAY_LIMITS.tmdb.capacity, 'rotating inside one /64 must share one bucket');

  // A different /64 gets its own bucket.
  const other = checkRateLimit(
    new Request(ORIGIN, { headers: { 'cf-connecting-ip': '2001:db8:abcd:9999::1' } }),
    RELAY_LIMITS.tmdb,
    1_000_000,
  );
  assert.equal(other.allowed, true);
});

test('Finding 5: merge restore preserves and deduplicates dismissedKeys', () => {
  mockLocalStorage(new Map<string, string>());
  __resetInMemoryStateForTests();
  dismissTitle({ id: 100, tmdbType: 'movie' });

  const parsed = parseTasteMemoryImport(
    JSON.stringify({
      format: EXPORT_FORMAT,
      formatVersion: 1,
      profile: {
        version: 1,
        id: 'backup',
        displayName: 'Backup',
        avatarColor: '#a78bfa',
        createdAt: 1,
        lastVisitAt: 1,
        history: [],
        watchlist: [],
        dismissedKeys: ['movie:100', 'movie:550', 'tv:1396'],
      },
    }),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  applyTasteMemoryImport(parsed.preview.profile, 'merge');
  assert.deepEqual(getDismissedKeys(), ['movie:100', 'movie:550', 'tv:1396']);
});

test('Finding 7: TMDB proxy restricts append_to_response and forces include_adult=false', async () => {
  let captured = '';
  const url = new URL(
    `${ORIGIN}/api/tmdb/movie/550?append_to_response=keywords,reviews,lists,credits,images,videos&include_adult=true`,
  );
  const res = await handleTmdbProxy(
    new Request(url.toString()),
    url,
    { TMDB_TOKEN: 'secret' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  );
  assert.equal(res.status, 200);
  const parsed = new URL(captured);
  assert.equal(parsed.searchParams.get('append_to_response'), 'keywords,credits');
  assert.equal(parsed.searchParams.get('include_adult'), 'false');

  // Disallowed-only append_to_response is dropped completely.
  const badUrl = new URL(`${ORIGIN}/api/tmdb/movie/550?append_to_response=reviews,lists`);
  await handleTmdbProxy(
    new Request(badUrl.toString()),
    badUrl,
    { TMDB_TOKEN: 'secret' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  );
  assert.equal(new URL(captured).searchParams.get('append_to_response'), null);
});

test('Finding 8: model proxy rejects non-manifest files and sets sandbox CSP header', async () => {
  const [repo, sha] = [...allowedModels().entries()][0]!;
  assert.equal(parseModelPath(`/models/${repo}/resolve/${sha}/onnx/model.onnx`).ok, false);
  assert.equal(parseModelPath(`/models/${repo}/resolve/${sha}/README.md`).ok, false);
  assert.equal(parseModelPath(`/models/${repo}/resolve/${sha}/config.json`).ok, true);
  assert.equal(parseModelPath(`/models/${repo}/resolve/${sha}/special_tokens_map.json`).ok, true);

  const okRes = await handleModelProxy(
    new Request(`${ORIGIN}/models/${repo}/resolve/${sha}/config.json`),
    undefined,
    { fetchImpl: async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }) },
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");

  const deniedRes = await handleModelProxy(new Request(`${ORIGIN}/models/${repo}/resolve/${sha}/onnx/model.onnx`));
  assert.equal(deniedRes.status, 404);
  assert.equal(deniedRes.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
});

test('Finding 9: ONNX version mismatch fails closed in resolver and createEngine', async () => {
  const manifest: RuntimeManifestShape = {
    schema: 1,
    transformers: {
      package: '@huggingface/transformers',
      version: '4.4.0',
      file: 'dist/transformers.min.js',
      size: 10,
      sha256: '0'.repeat(64),
      urls: [],
    },
    onnxruntimeWeb: {
      package: 'onnxruntime-web',
      version: '1.31.1',
      baseUrls: ['https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'],
      files: {},
    },
  };

  const mismatchPaths = {
    mjs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@9.9.9/dist/ort.mjs',
    wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@9.9.9/dist/ort.wasm',
  };
  const resolved = await resolveVerifiedWasmUrls(mismatchPaths, manifest, {
    fetchImpl: async () => {
      throw new Error('must not fetch mismatched version');
    },
    createObjectUrl: () => 'blob:unused',
    revokeObjectUrl: () => {},
  });
  assert.equal(resolved.matched, false);
  if (!resolved.matched) {
    assert.ok(resolved.failures.length === 1);
    assert.match(resolved.failures[0]!.message, /version mismatch/i);
  }

  let fetchCalls = 0;
  const posts: Array<{ type: string; result?: { attempts?: Array<{ stage?: string; kind?: string }> } }> = [];
  const engine = createEngine({
    post: (msg) => posts.push(msg as { type: string; result?: { attempts?: Array<{ stage?: string; kind?: string }> } }),
    detect: async () => ({ deviceMemoryGb: 8, cores: 8, mobile: false, webgpuAdapter: false, crossOriginIsolated: false, webgpuApi: false }),
    importRuntime: async () => ({
      pipeline: async () => [],
      env: { backends: { onnx: { wasm: { wasmPaths: mismatchPaths } } } },
    }),
    baseFetch: async () => {
      fetchCalls += 1;
      throw new Error('must not fetch unverified host');
    },
    cacheStorage: undefined,
    manifest: { schema: 1, generatedAt: null, models: {} },
    runtimeManifest: manifest,
    createObjectUrl: () => 'blob:unused',
    revokeObjectUrl: () => {},
    modelHost: `${ORIGIN}/models/`,
    now: () => Date.now(),
    isOffline: () => false,
  });
  await engine.handle({ type: 'load', mode: 'balanced' });
  assert.equal(fetchCalls, 0);
  const last = posts.at(-1);
  assert.equal(last?.type, 'error');
  assert.equal(last?.result?.attempts?.[0]?.stage, 'integrity');
  assert.equal(last?.result?.attempts?.[0]?.kind, 'integrity');
});

test('Findings 10 & 11: family-safe and runtime filters fail closed when metadata is missing', async () => {
  const { applyContentFilters, isFamilySafe } = await import('../../src/lib/content-filters.ts');
  const unknown = { ...makeItem(1, 'Unknown Meta'), genres: ['thriller'] };
  const pg = { ...makeItem(2, 'PG Short'), genres: ['comedy'], certification: 'PG', runtimeMin: 95 };
  const rRated = { ...makeItem(3, 'R Movie'), genres: ['drama'], certification: 'R', runtimeMin: 100 };
  const pgLong = { ...makeItem(4, 'PG Long'), genres: ['drama'], certification: 'PG', runtimeMin: 145 };

  assert.equal(isFamilySafe(unknown), false, 'missing certification must fail closed in family-safe mode');
  assert.equal(isFamilySafe(pg), true);
  assert.equal(isFamilySafe(rRated), false);

  assert.deepEqual(
    applyContentFilters([unknown, pg, rRated, pgLong], { familySafeOnly: true }).map((i) => i.id),
    [2, 4],
  );
  assert.deepEqual(
    applyContentFilters([unknown, pg, rRated, pgLong], { maxRuntimeMin: 120 }).map((i) => i.id),
    [2, 3],
  );
});

test('Findings 13 & 15: resolveGenreIdsForType maps TV aliases and TMDB proxy allows with_keywords + cert append', async () => {
  const { resolveGenreIdsForType, TV_HORROR_KEYWORD_ID } = await import('../../src/lib/tmdb.ts');
  const tvList = [
    { id: 10765, name: 'Sci-Fi & Fantasy' },
    { id: 10759, name: 'Action & Adventure' },
    { id: 9648, name: 'Mystery' },
  ];
  assert.deepEqual(resolveGenreIdsForType(['scifi', 'adventure'], tvList), [10765, 10759]);
  assert.equal(TV_HORROR_KEYWORD_ID, '315058');

  let captured = '';
  const url = new URL(
    `${ORIGIN}/api/tmdb/discover/tv?with_keywords=315058&include_adult=true`,
  );
  const res = await handleTmdbProxy(
    new Request(url.toString()),
    url,
    { TMDB_TOKEN: 'secret' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response('{"results":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(new URL(captured).searchParams.get('with_keywords'), '315058');
  assert.equal(new URL(captured).searchParams.get('include_adult'), 'false');

  // release_dates / content_ratings are allowlisted while reviews/lists remain blocked.
  const detailUrl = new URL(`${ORIGIN}/api/tmdb/movie/550?append_to_response=keywords,credits,release_dates,reviews`);
  await handleTmdbProxy(
    new Request(detailUrl.toString()),
    detailUrl,
    { TMDB_TOKEN: 'secret' },
    {
      fetchImpl: async (input) => {
        captured = String(input);
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  );
  assert.equal(new URL(captured).searchParams.get('append_to_response'), 'keywords,credits,release_dates');
});

test('Finding 14: discoverByFacets uses combined_credits (Director only) and sorts merged movie + TV list', async () => {
  const { discoverByFacets } = await import('../../src/lib/tmdb.ts');
  const seenUrls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const u = String(input);
    seenUrls.push(u);
    if (u.includes('/person/525/combined_credits')) {
      return new Response(
        JSON.stringify({
          cast: [],
          crew: [
            { id: 1, media_type: 'movie', job: 'Director', title: 'Movie Low', release_date: '2020-01-01', genre_ids: [18], original_language: 'en', vote_average: 7.0, vote_count: 1000, popularity: 20, overview: '' },
            { id: 2, media_type: 'tv', job: 'Director', name: 'TV Top', first_air_date: '2022-01-01', genre_ids: [18], original_language: 'en', vote_average: 9.0, vote_count: 1000, popularity: 30, overview: '' },
            { id: 3, media_type: 'movie', job: 'Producer', title: 'Producer Only', release_date: '2023-01-01', genre_ids: [18], original_language: 'en', vote_average: 9.5, vote_count: 1000, popularity: 90, overview: '' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{"results":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const items = await discoverByFacets({ format: 'both', directorId: 525, sort: 'rating' });
  assert.ok(seenUrls.some((u) => u.includes('/person/525/combined_credits')));
  assert.equal(seenUrls.some((u) => u.includes('/discover/tv')), false);
  assert.deepEqual(items.map((i) => i.title), ['TV Top', 'Movie Low']);
});

test('Finding 16: Taste Engine v2 scores the quiz vibe answer', async () => {
  const { rankCandidatesV2 } = await import('../../src/lib/taste/reference-v2.ts');
  const pool = [
    { ...makeItem(1, 'Dark Pick'), genres: ['drama'], vibe: ['dark'] },
    { ...makeItem(2, 'Feelgood Pick'), genres: ['drama'], vibe: ['feelgood'] },
  ];
  const darkOut = rankCandidatesV2(pool, { quiz: { mood: 'drama', vibe: 'dark', era: 'any' }, ratings: [], explorationCount: 0 });
  const feelgoodOut = rankCandidatesV2(pool, { quiz: { mood: 'drama', vibe: 'feelgood', era: 'any' }, ratings: [], explorationCount: 0 });
  assert.equal(darkOut[0]?.item.id, 1);
  assert.equal(feelgoodOut[0]?.item.id, 2);
});

test('Finding 17: runShadowComparison reuses cachedHoldout without re-evaluating holdout splits', async () => {
  const { runShadowComparison } = await import('../../src/lib/taste/shadow.ts');
  const pool = Array.from({ length: 12 }, (_, i) => ({
    ...makeItem(i + 1, `Item ${i + 1}`),
    genres: [i % 2 === 0 ? 'drama' : 'comedy'] as CatalogItem['genres'],
  }));
  const ratings = pool.map((p, i) => ({ key: `movie:${p.id}`, value: i % 2 === 0 ? 5 : 2, source: 'in-app' as const }));
  const cached = {
    v1Holdout: { evaluatedRatings: 6, precisionAtK: 0.5, ndcgAtK: 0.6, mae: 0.8, k: 10 },
    v2Holdout: { evaluatedRatings: 6, precisionAtK: 0.7, ndcgAtK: 0.8, mae: 0.5, k: 10 },
    v2BeatsV1: true,
  };
  const out = runShadowComparison(pool, { quiz: { era: 'any' }, ratings }, 'auto', 10, { cachedHoldout: cached });
  assert.equal(out.activeEngine, 'v2');
  assert.deepEqual(out.v2Holdout, cached.v2Holdout);
});

test('Finding 25: shouldSkipAutomaticAiDownload respects Data Saver and cellular connections', async () => {
  const { shouldSkipAutomaticAiDownload } = await import('../../src/lib/ai-policy.ts');
  assert.equal(shouldSkipAutomaticAiDownload(null), false);
  assert.equal(shouldSkipAutomaticAiDownload({ saveData: true, effectiveType: '4g' }), true);
  assert.equal(shouldSkipAutomaticAiDownload({ type: 'cellular', effectiveType: '4g' }), true);
  assert.equal(shouldSkipAutomaticAiDownload({ effectiveType: '3g' }), true);
  assert.equal(shouldSkipAutomaticAiDownload({ saveData: false, type: 'wifi', effectiveType: '4g' }), false);
});

test('Findings 26 & 27: Worker returns 404 for missing /assets/* and caches valid /assets/* immutably', async () => {
  const workerMod = await import('../../worker/index.ts');
  const assets = {
    fetch: async (req: Request) => {
      const p = new URL(req.url).pathname;
      if (p === '/assets/app-abc123.js') {
        return new Response('console.log(1)', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
      }
      // Simulate Cloudflare SPA fallback returning index.html with 200 for missing asset.
      return new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
  };

  const okAsset = await workerMod.default.fetch(new Request(`${ORIGIN}/assets/app-abc123.js`), { ASSETS: assets });
  assert.equal(okAsset.status, 200);
  assert.equal(okAsset.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');

  const missingAsset = await workerMod.default.fetch(new Request(`${ORIGIN}/assets/stale-xyz999.js`), { ASSETS: assets });
  assert.equal(missingAsset.status, 404);
  assert.equal(missingAsset.headers.get('Cache-Control'), 'no-store');
});
