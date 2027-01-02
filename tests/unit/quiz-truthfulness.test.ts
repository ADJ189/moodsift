// Wave 1 unit tests: quiz truthfulness, family-safe bridge, vibe/subtitles recall,
// and dry-pool similar-titles backfill (strictly fail-closed on family safety).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countUnratedFamilyFiltered,
  mergeExactAndSimilarBackfill,
  shouldAutoEnableFamilySafe,
} from '../../src/lib/content-filters.ts';
import { RecommendationEngine } from '../../src/lib/engine.ts';
import { rankCandidatesV2 } from '../../src/lib/taste/reference-v2.ts';
import type { RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { __resetTmdbCacheForTests, discoverCandidates, getEraDateRange, VIBE_KEYWORD_MAP } from '../../src/lib/tmdb.ts';
import type { CatalogItem } from '../../src/lib/types.ts';

function makeRichItem(over: Partial<RichCatalogItem> & { id: number }): RichCatalogItem {
  return {
    title: `Title ${over.id}`,
    year: 2022,
    type: 'movie',
    tmdbType: 'movie',
    posterPath: null,
    backdropPath: null,
    genreIds: [18],
    genres: ['drama'],
    vibe: ['intellectual'],
    language: 'en',
    era: 'recent',
    voteAverage: 7.5,
    voteCount: 1200,
    popularity: 60,
    overview: 'Fixture overview.',
    certification: 'PG',
    ...over,
  };
}

function makeRawTmdb(id: number, over: Record<string, unknown> = {}) {
  return {
    id,
    title: `Movie ${id}`,
    release_date: '2023-05-01',
    poster_path: null,
    backdrop_path: null,
    genre_ids: [18],
    original_language: 'en',
    vote_average: 7.5,
    vote_count: 1000,
    popularity: 50,
    overview: 'A fixture movie.',
    ...over,
  };
}

async function withMockFetch(
  handler: (url: URL) => Response,
  fn: () => Promise<void>,
): Promise<void> {
  __resetTmdbCacheForTests();
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = raw.startsWith('/') ? new URL(raw, 'https://moodsift.example') : new URL(raw);
    return handler(url);
  }) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = prev;
  }
}

test('skipped quiz answers never throw in RecommendationEngine or rankCandidatesV2', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ mood: undefined, format: undefined, era: undefined, vibe: undefined, language: undefined, contentType: undefined, company: undefined });
  const cands = [makeRichItem({ id: 1 })] as unknown as CatalogItem[];
  const v1 = engine.getResults(cands, {});
  assert.equal(v1.length, 1);

  const v2 = rankCandidatesV2([makeRichItem({ id: 1 })], {
    quiz: {},
    ratings: [],
  });
  assert.equal(v2.length, 1);
  assert.equal(Number.isFinite(v2[0]!.rawScore), true);
});

test('shouldAutoEnableFamilySafe auto-enables for family company only', () => {
  assert.equal(shouldAutoEnableFamilySafe({ company: 'family' }), true);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'solo' }), false);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'date' }), false);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'friends' }), false);
  assert.equal(shouldAutoEnableFamilySafe({}), false);
});

test('countUnratedFamilyFiltered counts only TV titles missing certifications', () => {
  const items: RichCatalogItem[] = [
    makeRichItem({ id: 1, tmdbType: 'tv', type: 'series', certification: undefined }),
    makeRichItem({ id: 2, tmdbType: 'tv', type: 'series', certification: '' }),
    makeRichItem({ id: 3, tmdbType: 'tv', type: 'series', certification: 'TV-PG' }),
    makeRichItem({ id: 4, tmdbType: 'movie', type: 'movie', certification: undefined }),
  ];
  assert.equal(countUnratedFamilyFiltered(items), 2);
});

test('mood surprise omits with_genres and does not pollute scoring affinities', async () => {
  const requested: URL[] = [];
  await withMockFetch(
    (url) => {
      requested.push(url);
      return new Response(JSON.stringify({ results: [makeRawTmdb(501)] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async () => {
      const items = await discoverCandidates({ mood: 'surprise', format: 'movie' });
      assert.ok(items.length > 0);
    },
  );
  assert.ok(requested.length > 0);
  for (const url of requested) {
    assert.equal(url.searchParams.has('with_genres'), false, `surprise should omit with_genres: ${url.toString()}`);
  }

  const engine = new RecommendationEngine();
  engine.processQuiz({ mood: 'surprise' });
  const cands = [makeRichItem({ id: 1, genres: ['comedy'] })] as unknown as CatalogItem[];
  const out = engine.getResults(cands, {});
  assert.equal(out.length, 1);
  assert.equal(out[0]!.reasons.some((r) => r.includes('surprise')), false);
});

test('getEraDateRange returns bounded recent ranges including recent_3y', () => {
  assert.deepEqual(getEraDateRange('classic', 2027), ['1900-01-01', '1999-12-31']);
  assert.deepEqual(getEraDateRange('mid', 2027), ['2000-01-01', '2015-12-31']);
  const recent = getEraDateRange('recent', 2027);
  assert.ok(recent !== null && recent[0] === '2016-01-01');
  const recent3y = getEraDateRange('recent_3y', 2027);
  assert.ok(recent3y !== null && recent3y[0] === '2025-01-01');
  assert.equal(getEraDateRange('any', 2027), null);
});

test('discoverCandidates adds vibe keyword recall without emptying strict queries', async () => {
  assert.ok(VIBE_KEYWORD_MAP.dark.movie.length > 0);
  const requested: URL[] = [];
  await withMockFetch(
    (url) => {
      requested.push(url);
      if (url.searchParams.has('with_keywords')) {
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ results: [makeRawTmdb(701)] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async () => {
      const items = await discoverCandidates({ vibe: 'dark', format: 'movie' });
      assert.ok(items.some((i) => i.id === 701));
    },
  );
  assert.equal(
    requested.some((u) => u.searchParams.has('with_keywords')),
    true,
    'expected additive with_keywords request for vibe=dark',
  );
});

test('discoverCandidates adds non-English recall lane for language=subtitles', async () => {
  const requested: URL[] = [];
  await withMockFetch(
    (url) => {
      requested.push(url);
      const lang = url.searchParams.get('with_original_language');
      return new Response(
        JSON.stringify({
          results: [
            makeRawTmdb(lang ? 801 : 802, {
              original_language: lang ?? 'en',
            }),
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async () => {
      const items = await discoverCandidates({ language: 'subtitles', format: 'movie' });
      assert.ok(items.some((i) => i.language !== 'en'));
    },
  );
  assert.equal(
    requested.some((u) => {
      const lang = u.searchParams.get('with_original_language');
      return Boolean(lang && lang !== 'en');
    }),
    true,
    'expected additive non-English with_original_language request for subtitles',
  );
});

test('mergeExactAndSimilarBackfill puts exact first and never relaxes family safety', () => {
  const exact = [makeRichItem({ id: 1, certification: 'PG' })];
  const similar = [
    makeRichItem({ id: 1, certification: 'PG' }), // duplicate
    makeRichItem({ id: 2, certification: 'PG' }), // safe backfill
    makeRichItem({ id: 3, certification: 'R' }), // mature -> must drop when familySafeOnly
    makeRichItem({ id: 4, tmdbType: 'tv', type: 'series', certification: undefined }), // unrated TV -> must drop when familySafeOnly
    makeRichItem({ id: 5, certification: 'PG', genres: ['horror'] }), // horror -> must drop when familySafeOnly
  ];

  const safeResult = mergeExactAndSimilarBackfill(exact, similar, { familySafeOnly: true });
  assert.equal(safeResult.exactCount, 1);
  assert.deepEqual(
    safeResult.items.map((x) => x.item.id),
    [1, 2],
  );
  assert.equal(safeResult.items[0]!.isBackfill, false);
  assert.equal(safeResult.items[1]!.isBackfill, true);

  const openResult = mergeExactAndSimilarBackfill(exact, similar, { familySafeOnly: false });
  assert.equal(openResult.exactCount, 1);
  assert.deepEqual(
    openResult.items.map((x) => x.item.id),
    [1, 2, 3, 4, 5],
  );
  assert.equal(openResult.items[0]!.isBackfill, false);
  assert.equal(openResult.items[4]!.isBackfill, true);
});
