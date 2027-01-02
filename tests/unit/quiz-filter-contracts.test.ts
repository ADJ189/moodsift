// Wave 2 contract suite: verifies every quiz option measurably changes either
// TMDB discovery params or scoring output, every emitted TMDB route/param matches
// worker/tmdb-proxy.ts allowlists, movie vs. TV genre IDs stay separated, and
// family-safe fail-closed invariants hold under backfill.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUIZ_QUESTIONS } from '../../src/data/quiz-questions.ts';
import { isFamilySafe, mergeExactAndSimilarBackfill } from '../../src/lib/content-filters.ts';
import { RecommendationEngine } from '../../src/lib/engine.ts';
import { rankCandidatesV2 } from '../../src/lib/taste/reference-v2.ts';
import type { RichCatalogItem } from '../../src/lib/taste/spec.ts';
import {
  __resetTmdbCacheForTests,
  discoverByFacets,
  discoverCandidates,
  getTitleEnrichment,
  TV_HORROR_KEYWORD_ID,
} from '../../src/lib/tmdb.ts';
import type { CatalogItem, QuizAnswers } from '../../src/lib/types.ts';
import { ALLOWED_QUERY_PARAMS, ALLOWED_ROUTE_PATTERNS } from '../../worker/tmdb-proxy.ts';

function samplePool(): RichCatalogItem[] {
  const base = (id: number, over: Partial<RichCatalogItem>): RichCatalogItem => ({
    id,
    title: `Title ${id}`,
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
    voteCount: 1500,
    popularity: 60,
    overview: 'Contract fixture item.',
    certification: 'PG',
    ...over,
  });

  return [
    base(1, { genres: ['thriller'], vibe: ['dark'], genreIds: [53] }),
    base(2, { genres: ['comedy'], vibe: ['light', 'feelgood'], genreIds: [35] }),
    base(3, { genres: ['drama'], vibe: ['intellectual'], genreIds: [18], year: 1995, era: 'classic' }),
    base(4, { genres: ['scifi'], vibe: ['epic'], genreIds: [878], year: 2008, era: 'mid' }),
    base(5, { genres: ['horror'], vibe: ['dark'], genreIds: [27], certification: 'R' }),
    base(6, { genres: ['adventure'], vibe: ['epic', 'feelgood'], genreIds: [12] }),
    base(7, { genres: ['anime'], vibe: ['epic'], language: 'ja', genreIds: [16] }),
    base(8, { genres: ['cartoon'], vibe: ['light'], genreIds: [16] }),
    base(9, { tmdbType: 'tv', type: 'series', genres: ['sitcom', 'comedy'], vibe: ['light', 'feelgood'], genreIds: [35] }),
    base(10, { genres: ['drama'], vibe: ['intellectual'], language: 'ko', genreIds: [18] }),
    base(11, { genres: ['drama'], vibe: ['intellectual'], language: 'es', genreIds: [18] }),
    base(12, { tmdbType: 'tv', type: 'series', genres: ['thriller'], vibe: ['dark'], genreIds: [9648], certification: undefined }),
  ];
}

async function captureRequests(fn: () => Promise<unknown>): Promise<URL[]> {
  __resetTmdbCacheForTests();
  const captured: URL[] = [];
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = raw.startsWith('/') ? new URL(raw, 'https://moodsift.example') : new URL(raw);
    captured.push(url);
    return new Response(
      JSON.stringify({
        results: [
          {
            id: 1001,
            title: 'Captured',
            name: 'Captured TV',
            release_date: '2022-01-01',
            first_air_date: '2022-01-01',
            genre_ids: [18],
            original_language: 'en',
            vote_average: 7.4,
            vote_count: 800,
            popularity: 40,
            overview: 'Captured fixture.',
            poster_path: null,
            backdrop_path: null,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = prev;
  }
  return captured;
}

function sigOfUrls(urls: readonly URL[]): string {
  return [...new Set(urls.map((u) => `${u.pathname}?${u.searchParams.toString()}`))].sort().join('|');
}

function scoreSigV1(answers: QuizAnswers, pool: readonly RichCatalogItem[]): string {
  const engine = new RecommendationEngine();
  engine.processQuiz(answers);
  return engine
    .getResults(pool as unknown as CatalogItem[], {})
    .map((r) => `${r.tmdbType}:${r.id}=${r.score.toFixed(4)}`)
    .join(',');
}

function scoreSigV2(answers: QuizAnswers, pool: readonly RichCatalogItem[]): string {
  return rankCandidatesV2(pool, { quiz: answers, ratings: [], disableMmr: true })
    .map((r) => `${r.key}=${r.rawScore.toFixed(4)}`)
    .join(',');
}

const NEUTRAL_VALUES = new Set(['any', 'any_lang', 'both', 'live_action', 'solo', 'surprise']);

test('every non-neutral quiz option changes TMDB params or scoring output vs skipping', async () => {
  const pool = samplePool();
  const baseUrls = await captureRequests(() => discoverCandidates({}));
  const baseUrlSig = sigOfUrls(baseUrls);
  const baseV1 = scoreSigV1({}, pool);
  const baseV2 = scoreSigV2({}, pool);

  for (const q of QUIZ_QUESTIONS) {
    for (const opt of q.options) {
      if (NEUTRAL_VALUES.has(opt.value)) continue;
      const ans = { [q.id]: opt.value } as QuizAnswers;
      const optUrls = await captureRequests(() => discoverCandidates(ans));
      const urlChanged = sigOfUrls(optUrls) !== baseUrlSig;
      const v1Changed = scoreSigV1(ans, pool) !== baseV1;
      const v2Changed = scoreSigV2(ans, pool) !== baseV2;
      assert.equal(
        urlChanged || v1Changed || v2Changed,
        true,
        `Quiz option ${q.id}=${opt.value} had zero effect on TMDB URLs, v1 scores, or v2 scores`,
      );
    }
  }
});

test('all TMDB routes and query params emitted by discoverCandidates, discoverByFacets, and getTitleEnrichment match worker allowlists', async () => {
  const calls = [
    ...(await captureRequests(() => discoverCandidates({ mood: 'horror', vibe: 'dark', era: 'recent', language: 'english', contentType: 'anime' }))),
    ...(await captureRequests(() => discoverCandidates({ mood: 'scifi', format: 'series', language: 'subtitles', contentType: 'sitcom' }))),
    ...(await captureRequests(() =>
      discoverByFacets({
        format: 'both',
        genreIdsByType: { movie: [28], tv: [10759] },
        excludeGenreIdsByType: { movie: [27], tv: [] },
        keywordsByType: { movie: ['4565'], tv: [TV_HORROR_KEYWORD_ID] },
        familySafe: true,
        yearFrom: 2010,
        yearTo: 2025,
        minRating: 7,
        minVotes: 200,
        maxRuntimeMin: 120,
        language: 'en',
        sort: 'rating',
      }),
    )),
    ...(await captureRequests(() => getTitleEnrichment(603, 'movie'))),
    ...(await captureRequests(() => getTitleEnrichment(1396, 'tv'))),
  ];

  assert.ok(calls.length > 0);
  for (const url of calls) {
    assert.ok(url.pathname.startsWith('/api/tmdb/'), `Unexpected path prefix: ${url.pathname}`);
    const routePath = url.pathname.slice('/api/tmdb'.length);
    assert.equal(
      ALLOWED_ROUTE_PATTERNS.some((re) => re.test(routePath)),
      true,
      `Route ${routePath} is not allowlisted in worker/tmdb-proxy.ts`,
    );
    for (const key of url.searchParams.keys()) {
      assert.equal(
        ALLOWED_QUERY_PARAMS.has(key),
        true,
        `Query param "${key}" on ${routePath} is not allowlisted in worker/tmdb-proxy.ts`,
      );
    }
  }
});

test('movie vs TV genre separation: mood=horror uses genre 27 on movies and keyword 315058 on TV', async () => {
  const urls = await captureRequests(() => discoverCandidates({ mood: 'horror', format: 'both' }));
  const movieUrls = urls.filter((u) => u.pathname.endsWith('/discover/movie'));
  const tvUrls = urls.filter((u) => u.pathname.endsWith('/discover/tv'));
  assert.ok(movieUrls.length > 0 && tvUrls.length > 0);
  assert.ok(movieUrls.some((u) => u.searchParams.get('with_genres')?.split(',').includes('27')));
  for (const u of tvUrls) {
    assert.equal(
      u.searchParams.get('with_genres')?.split(',').includes('27') ?? false,
      false,
      'TMDB TV discover must never send movie-only genre 27',
    );
  }
  assert.ok(tvUrls.some((u) => u.searchParams.get('with_keywords')?.split('|').includes(TV_HORROR_KEYWORD_ID)));
});

test('family safety contract: unrated TV, R, NC-17, TV-MA, and horror never pass isFamilySafe or safe backfill', () => {
  const base = (id: number, over: Partial<RichCatalogItem>): RichCatalogItem => ({
    id,
    title: `T${id}`,
    year: 2022,
    type: 'movie',
    tmdbType: 'movie',
    posterPath: null,
    backdropPath: null,
    genreIds: [12],
    genres: ['adventure'],
    vibe: ['feelgood'],
    language: 'en',
    era: 'recent',
    voteAverage: 7.5,
    voteCount: 500,
    popularity: 40,
    overview: 'Family contract fixture.',
    ...over,
  });

  const unsafe: RichCatalogItem[] = [
    base(1, { tmdbType: 'tv', type: 'series', certification: undefined }),
    base(2, { certification: 'R' }),
    base(3, { certification: 'NC-17' }),
    base(4, { tmdbType: 'tv', type: 'series', certification: 'TV-MA' }),
    base(5, { certification: 'PG', genres: ['horror'] }),
  ];
  const safe = base(6, { certification: 'PG' });

  for (const item of unsafe) {
    assert.equal(isFamilySafe(item), false, `Expected unsafe item ${item.id} (${item.certification ?? 'unrated'}) to fail closed`);
  }
  assert.equal(isFamilySafe(safe), true);

  const merged = mergeExactAndSimilarBackfill([safe], unsafe, { familySafeOnly: true });
  assert.deepEqual(merged.items.map((x) => x.item.id), [6]);
});

test('Wave 3: miniseries sends with_type=2, romance TV uses keyword 9840, reality is TV-only 10764, and regional languages map ISO codes', async () => {
  const miniUrls = await captureRequests(() => discoverCandidates({ format: 'miniseries' }));
  assert.ok(miniUrls.length > 0);
  assert.ok(miniUrls.every((u) => u.pathname.endsWith('/discover/tv')));
  assert.ok(miniUrls.some((u) => u.searchParams.get('with_type') === '2'));

  const romanceUrls = await captureRequests(() => discoverCandidates({ mood: 'romance', format: 'both' }));
  assert.ok(romanceUrls.some((u) => u.pathname.endsWith('/discover/movie') && u.searchParams.get('with_genres')?.split(',').includes('10749')));
  assert.ok(romanceUrls.some((u) => u.pathname.endsWith('/discover/tv') && u.searchParams.get('with_keywords')?.split('|').includes('9840')));

  const fantasyUrls = await captureRequests(() => discoverCandidates({ mood: 'fantasy', format: 'movie' }));
  assert.ok(fantasyUrls.some((u) => u.searchParams.get('with_genres')?.split(',').includes('14')));

  const crimeUrls = await captureRequests(() => discoverCandidates({ mood: 'crime', format: 'both' }));
  assert.ok(crimeUrls.some((u) => u.pathname.endsWith('/discover/movie') && u.searchParams.get('with_genres')?.split(',').includes('80')));
  assert.ok(crimeUrls.some((u) => u.pathname.endsWith('/discover/tv') && u.searchParams.get('with_genres')?.split(',').includes('80')));

  const trueStoryUrls = await captureRequests(() => discoverCandidates({ mood: 'true_story', format: 'movie' }));
  assert.ok(trueStoryUrls.some((u) => u.searchParams.get('with_keywords')?.split('|').includes('9672')));

  const standupUrls = await captureRequests(() => discoverCandidates({ mood: 'standup', format: 'movie' }));
  assert.ok(standupUrls.some((u) => u.searchParams.get('with_keywords')?.split('|').includes('9716')));

  const heroUrls = await captureRequests(() => discoverCandidates({ mood: 'superhero', format: 'movie' }));
  assert.ok(heroUrls.some((u) => u.searchParams.get('with_keywords')?.split('|').includes('9715')));

  const realityUrls = await captureRequests(() => discoverCandidates({ mood: 'reality', format: 'movie' }));
  assert.ok(realityUrls.length > 0);
  assert.ok(realityUrls.every((u) => u.pathname.endsWith('/discover/tv')));
  assert.ok(realityUrls.some((u) => u.searchParams.get('with_genres')?.split(',').includes('10764')));

  for (const code of ['hi', 'es', 'ko', 'ja', 'fr', 'pt', 'de', 'it', 'ar', 'ta', 'te', 'ml', 'bn', 'zh', 'tr', 'ru', 'th', 'id', 'pl', 'en'] as const) {
    const langUrls = await captureRequests(() => discoverCandidates({ language: code, format: 'movie' }));
    assert.ok(langUrls.some((u) => u.searchParams.get('with_original_language') === code), `Expected with_original_language=${code}`);
  }
});

test('Wave 3: age-rating tiers enforce fail-closed certification ceilings', async () => {
  const { ageTierOf, matchesAgeTier, shouldAutoEnableFamilySafe } = await import('../../src/lib/content-filters.ts');
  assert.equal(shouldAutoEnableFamilySafe({ company: 'young_kids' }), true);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'teens' }), true);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'family' }), true);
  assert.equal(shouldAutoEnableFamilySafe({ company: 'parents' }), false);

  assert.equal(ageTierOf({ company: 'young_kids' }), 'young_kids');
  assert.equal(ageTierOf({ company: 'teens' }), 'teens');
  assert.equal(ageTierOf({ company: 'family' }), 'family');
  assert.equal(ageTierOf({ company: 'parents' }), 'parents');
  assert.equal(ageTierOf({ company: 'solo' }), null);

  const mk = (cert: string | undefined, genres: string[] = ['adventure']): RichCatalogItem => ({
    id: 1,
    title: 'T',
    year: 2022,
    type: 'movie',
    tmdbType: 'movie',
    posterPath: null,
    backdropPath: null,
    genreIds: [],
    genres,
    vibe: [],
    language: 'en',
    era: 'recent',
    voteAverage: 7,
    voteCount: 500,
    popularity: 20,
    overview: 'o',
    certification: cert,
  });

  assert.equal(matchesAgeTier(mk('G'), 'young_kids'), true);
  assert.equal(matchesAgeTier(mk('TV-G'), 'young_kids'), true);
  assert.equal(matchesAgeTier(mk('PG'), 'young_kids'), false);
  assert.equal(matchesAgeTier(mk(undefined), 'young_kids'), false);

  assert.equal(matchesAgeTier(mk('PG-13'), 'teens'), true);
  assert.equal(matchesAgeTier(mk('TV-14'), 'teens'), true);
  assert.equal(matchesAgeTier(mk('R'), 'teens'), false);
  assert.equal(matchesAgeTier(mk(undefined), 'teens'), false);

  assert.equal(matchesAgeTier(mk('R'), 'parents'), true);
  assert.equal(matchesAgeTier(mk('NC-17'), 'parents'), false);
  assert.equal(matchesAgeTier(mk('TV-MA'), 'parents'), false);
  assert.equal(matchesAgeTier(mk(undefined), 'parents'), false);
});
