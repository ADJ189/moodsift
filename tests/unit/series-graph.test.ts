// Unit tests for Series Graph / Films Graph client, comments normalizer,
// trajectory analyzer, heatmap matrix model, and `/title/tv/:id/episodes` router.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __resetHealthCacheForTests } from '../../src/lib/health.ts';
import { formatRoute, parseRoute } from '../../src/lib/router.ts';
import { normalizeCommentTree, tokenizeCommentText } from '../../src/lib/series-comments.ts';
import {
  __resetSeriesGraphCachesForTests,
  classifyConfidence,
  fetchFilmComments,
  fetchFilmSummary,
  fetchSeriesEpisodes,
  fetchSeriesShow,
  type SeriesGraphEpisode,
} from '../../src/lib/series-graph.ts';
import {
  analyzeSeriesTrajectory,
  buildHeatmapGrid,
  classifyBand,
  classifyRatingValue,
  formatBandLabel,
  HEATMAP_BANDS,
  isThinEpisode,
  pickDefaultSeason,
} from '../../src/lib/series-trajectory.ts';

const origFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = origFetch;
  __resetSeriesGraphCachesForTests();
  __resetHealthCacheForTests();
});

test('classifyConfidence respects settled/indicative/thin/missing boundaries', () => {
  assert.equal(classifyConfidence(null, 500), 'missing');
  assert.equal(classifyConfidence(8.5, 0), 'missing');
  assert.equal(classifyConfidence(0, 50), 'missing');
  assert.equal(classifyConfidence(8.0, 1), 'thin');
  assert.equal(classifyConfidence(8.0, 24), 'thin');
  assert.equal(classifyConfidence(8.0, 25), 'indicative');
  assert.equal(classifyConfidence(8.0, 99), 'indicative');
  assert.equal(classifyConfidence(8.0, 100), 'settled');
});

test('fetchSeriesShow & fetchFilmSummary validate fields, strip unsafe URLs, dedupe inflight, and fail soft', async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 10));
    return new Response(
      JSON.stringify({
        show: {
          tmdb_id: 1396,
          rating: 9.24,
          votes: 18500,
          url: 'javascript:alert(1)',
          seasons: [{ season_number: 1 }, { season_number: 2 }],
        },
        last_updated: '2026-12-30T10:00:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const [a, b] = await Promise.all([fetchSeriesShow(1396), fetchSeriesShow(1396)]);
  assert.equal(calls, 1, 'concurrent requests must dedupe');
  assert.ok(a && b);
  assert.equal(a.rating, 9.24);
  assert.equal(a.votes, 18500);
  assert.equal(a.confidence, 'settled');
  assert.equal(a.url, null, 'unsafe javascript: URL must be stripped');
  assert.equal(a.seasonCount, 2);

  // Film summary accepts valid https URL and rejects out-of-range rating (>10)
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ film: { id: 27205, rating: 11.5, votes: 400, url: 'https://filmsgraph.com/film/inception' } }),
      { status: 200 },
    )) as typeof fetch;
  const film = await fetchFilmSummary(27205);
  assert.ok(film);
  assert.equal(film.rating, null);
  assert.equal(film.confidence, 'missing');
  assert.equal(film.url, 'https://filmsgraph.com/film/inception');

  // 429 / 503 resolve to null without throwing
  globalThis.fetch = (async () => new Response('limit', { status: 429 })) as typeof fetch;
  assert.equal(await fetchSeriesShow(99999), null);
  assert.equal(await fetchSeriesEpisodes(99999), null);
});

test('comments tokenizer & normalizer: safe plain-text tokens, deleted placeholders, depth-3 cap, spoiler defaults', async () => {
  const tokens = tokenizeCommentText('Loved @[42:Alice] and <script>x</script>');
  assert.deepEqual(tokens, [
    { kind: 'text', value: 'Loved ' },
    { kind: 'mention', label: '@Alice' },
    { kind: 'text', value: ' and <script>x</script>' },
  ]);

  const nested = {
    id: 'r0',
    author: { name: 'Root', profile_url: 'https://seriesgraph.com/u/root' },
    content: 'Top level @[7:Bob]',
    likes: 12,
    is_review: true,
    review_rating: 9.0,
    replies: [
      {
        id: 'r1',
        author: { name: 'D1', profile_url: 'http://insecure.example/u/1' },
        content: 'Level 1',
        replies: [
          {
            id: 'r2',
            deleted: true,
            replies: [
              {
                id: 'r3',
                author: { name: 'D3' },
                content: 'Level 3',
                replies: [{ id: 'r4', author: { name: 'D4' }, content: 'Must be trimmed' }],
              },
            ],
          },
        ],
      },
    ],
  };

  // Episode defaultSpoiler = true
  const epTree = normalizeCommentTree({ comments: [nested] }, { defaultSpoiler: true });
  assert.equal(epTree.length, 1);
  assert.equal(epTree[0]!.isSpoiler, true);
  assert.equal(epTree[0]!.authorUrl, 'https://seriesgraph.com/u/root');
  assert.equal(epTree[0]!.replies[0]!.authorUrl, null, 'http:// profile URL must be stripped');
  const d2 = epTree[0]!.replies[0]!.replies[0]!;
  assert.equal(d2.deleted, true);
  assert.equal(d2.tokens.length, 0);
  const d3 = d2.replies[0]!;
  assert.equal(d3.id, 'r3');
  assert.equal(d3.replies.length, 0, 'depth > 3 must be capped');

  // Film comments respect explicit is_spoiler flag and default false when absent
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        comments: [
          { id: 'f1', author: { name: 'A' }, content: 'No spoiler', is_spoiler: false },
          { id: 'f2', author: { name: 'B' }, content: 'Ending twist', is_spoiler: true },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;
  const filmComments = await fetchFilmComments(27205);
  assert.ok(filmComments && filmComments.length === 2);
  assert.equal(filmComments[0]!.isSpoiler, false);
  assert.equal(filmComments[1]!.isSpoiler, true);
});

test('trajectory analyzer: dip-recovery, improving, flat, thin exclusion, Season 0 separation, heatmap invert', () => {
  const mk = (season: number, episode: number, rating: number | null, votes = 150): SeriesGraphEpisode => ({
    season,
    episode,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
  });

  // Dip in season 2 then recovery in season 3 + Season 0 special + thin episode
  const dipShow = analyzeSeriesTrajectory([
    mk(0, 1, 9.9, 500),
    mk(1, 1, 8.2),
    mk(1, 2, 8.4),
    mk(2, 1, 7.1),
    mk(2, 2, 7.2),
    mk(2, 3, 2.0, 5), // thin — must be excluded
    mk(3, 1, 8.8),
    mk(3, 2, 9.1),
  ]);
  assert.equal(dipShow.specials.length, 1);
  assert.equal(dipShow.seasons.length, 3);
  assert.equal(dipShow.dipSeason?.season, 2);
  assert.equal(dipShow.bestSeason?.season, 3);
  assert.equal(dipShow.bestEpisode?.season, 3);
  assert.equal(dipShow.bestEpisode?.episode, 2);
  assert.equal(dipShow.weakestEpisode?.rating, 7.1, 'thin 2.0 episode must not become weakestEpisode');
  assert.ok(dipShow.verdict?.includes('Season 2 dips'));
  assert.equal(dipShow.finaleDelta, 0.9);
  assert.equal(classifyBand(mk(3, 2, 9.1)), 'awesome');
  assert.equal(classifyBand(mk(2, 3, 2.0, 5)), 'weak');
  assert.equal(isThinEpisode(mk(2, 3, 2.0, 5)), true);
  assert.equal(isThinEpisode(mk(3, 2, 9.1)), false);
  assert.equal(classifyBand(mk(2, 4, null, 0)), 'missing');
  assert.equal(dipShow.seasons[1]?.minEpisode?.rating, 7.1, 'thin 2.0 excluded from season minEpisode');
  assert.equal(dipShow.seasons[1]?.maxEpisode?.rating, 7.2);
  assert.equal(dipShow.overallAverage, 8.13);
  assert.equal(dipShow.topRatedEpisodes.length, 6);
  assert.equal(dipShow.topRatedEpisodes[0]?.rating, 9.1);
  assert.equal(dipShow.topRatedEpisodes.some((e) => e.votes < 25), false);

  // Default grid: seasons as columns (top row S1, S2, S3)
  const colGrid = buildHeatmapGrid(dipShow, 'seasons-columns');
  assert.deepEqual(colGrid.columnHeaders, ['S1', 'S2', 'S3']);
  assert.deepEqual(colGrid.rowHeaders, ['E1', 'E2', 'E3']);
  assert.equal(colGrid.cells[0]![0]?.rating, 8.2);
  assert.equal(colGrid.cells[1]![2]?.rating, 9.1);
  assert.equal(colGrid.cells[2]![0], null);

  // Inverted grid: seasons as rows
  const rowGrid = buildHeatmapGrid(dipShow, 'seasons-rows');
  assert.deepEqual(rowGrid.rowHeaders, ['S1', 'S2', 'S3']);
  assert.deepEqual(rowGrid.columnHeaders, ['E1', 'E2', 'E3']);
  assert.equal(rowGrid.cells[2]![1]?.rating, 9.1);

  // Single-season filter & threshold suggestion
  const longEps = Array.from({ length: 26 }, (_, i) => mk(1, i + 1, 7.8));
  const longShow = analyzeSeriesTrajectory(longEps);
  assert.equal(longShow.suggestSingleSeason, true);
  assert.equal(longShow.verdict, 'Steady single-season run');

  // Thin-only series returns null verdict
  const thinOnly = analyzeSeriesTrajectory([mk(1, 1, 9.0, 3), mk(1, 2, 8.0, 10)]);
  assert.equal(thinOnly.verdict, null);
});

test('router: parses and formats /title/tv/:id/episodes strictly', () => {
  assert.deepEqual(parseRoute('/title/tv/1396/episodes'), { name: 'episodes', id: 1396 });
  assert.equal(formatRoute({ name: 'episodes', id: 1396 }), '/title/tv/1396/episodes');
  assert.deepEqual(parseRoute('/title/movie/550/episodes'), { name: 'landing' });
  assert.deepEqual(parseRoute('/title/tv/0/episodes'), { name: 'landing' });
  assert.deepEqual(parseRoute('/title/tv/abc/episodes'), { name: 'landing' });
  assert.deepEqual(parseRoute('/title/tv/1396'), { name: 'title', mediaType: 'tv', id: 1396 });
});

test('inflight dedup isolates caller aborts so live callers still receive the response', async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return new Response(JSON.stringify({ show: { tmdb_id: 42, rating: 8.7, votes: 500 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const c1 = new AbortController();
  const p1 = fetchSeriesShow(42, c1.signal);
  const p2 = fetchSeriesShow(42);
  c1.abort();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.equal(r1, null, 'aborted caller resolves null');
  assert.ok(r2 && r2.rating === 8.7, 'live caller receives shared response');
});

test('trajectory suppresses single-season wording when other seasons lack usable episodes and exposes delta endpoints', () => {
  const mk = (season: number, episode: number, rating: number | null, votes = 150): SeriesGraphEpisode => ({
    season,
    episode,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
  });

  // 2 seasons exist, only season 1 has usable episodes -> must NOT emit single-season verdict
  const multiUnrated = analyzeSeriesTrajectory([
    mk(1, 1, 8.0),
    mk(1, 2, 8.1),
    mk(1, 3, 8.2),
    mk(2, 1, 9.0, 5), // thin
    mk(2, 2, null, 0),
  ]);
  assert.equal(multiUnrated.seasons.length, 2);
  assert.equal(multiUnrated.verdict, null);

  // Pilot (S1E1) is thin -> finaleDeltaFrom points to actual first usable episode (S1E2)
  const missingPilot = analyzeSeriesTrajectory([
    mk(1, 1, 9.0, 5),
    mk(1, 2, 7.5, 100),
    mk(1, 3, 8.5, 100),
  ]);
  assert.equal(missingPilot.finaleDelta, 1.0);
  assert.equal(missingPilot.finaleDeltaFrom?.season, 1);
  assert.equal(missingPilot.finaleDeltaFrom?.episode, 2);
  assert.equal(missingPilot.finaleDeltaTo?.episode, 3);
});

test('7-band scale boundaries, thin preservation, labels, and top-6 tie breaking', () => {
  const mk = (season: number, episode: number, rating: number | null, votes = 150): SeriesGraphEpisode => ({
    season,
    episode,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
  });

  assert.deepEqual(
    HEATMAP_BANDS.map((b) => [b.id, b.label, b.rangeLabel]),
    [
      ['peak', 'Peak', '9.7–10'],
      ['awesome', 'Awesome', '9.0–< 9.7'],
      ['great', 'Great', '8.0–< 9.0'],
      ['good', 'Good', '7.0–< 8.0'],
      ['average', 'Average', '6.0–< 7.0'],
      ['bad', 'Bad', '5.0–< 6.0'],
      ['weak', 'Weak', '< 5.0'],
    ],
  );

  const pairs: Array<[number | null, string]> = [
    [9.7, 'peak'],
    [9.6, 'awesome'],
    [9.0, 'awesome'],
    [8.9, 'great'],
    [8.0, 'great'],
    [7.9, 'good'],
    [7.0, 'good'],
    [6.9, 'average'],
    [6.0, 'average'],
    [5.9, 'bad'],
    [5.0, 'bad'],
    [4.9, 'weak'],
    [null, 'missing'],
  ];
  for (const [val, expected] of pairs) {
    assert.equal(classifyRatingValue(val), expected, `value ${val}`);
    if (val !== null) assert.equal(classifyBand(mk(1, 1, val)), expected, `band ${val}`);
  }

  // Thin extreme episodes keep their true rating band colour while flagged thin
  const thinPeak = mk(2, 1, 9.9, 5);
  assert.equal(classifyBand(thinPeak), 'peak');
  assert.equal(isThinEpisode(thinPeak), true);
  assert.equal(formatBandLabel('awesome'), 'Awesome');

  const tieShow = analyzeSeriesTrajectory([
    thinPeak,
    mk(1, 1, 9.2, 80),
    mk(1, 2, 9.2, 300),
    mk(1, 3, 9.5, 100),
    mk(1, 4, 8.8, 120),
    mk(1, 5, 8.4, 200),
    mk(1, 6, 8.1, 150),
    mk(1, 7, 7.9, 500),
  ]);
  assert.equal(tieShow.topRatedEpisodes.length, 6);
  assert.equal(tieShow.topRatedEpisodes[0]?.episode, 3);
  assert.equal(tieShow.topRatedEpisodes[1]?.episode, 2, 'higher votes wins tie');
  assert.equal(tieShow.topRatedEpisodes[2]?.episode, 1);
  assert.equal(tieShow.topRatedEpisodes.some((e) => e.season === 2), false, 'thin excluded from topRatedEpisodes');
});

test('data chaos: extreme shapes, hostile values, gaps, duplicates, and out-of-order rows', async () => {
  const mk = (season: number, episode: number, rating: number | null, votes = 150): SeriesGraphEpisode => ({
    season,
    episode,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
  });

  // 0 episodes and 1 episode
  const empty = analyzeSeriesTrajectory([]);
  assert.equal(empty.seasons.length, 0);
  assert.equal(empty.totalCells, 0);
  assert.equal(empty.shouldDefaultSingleSeason, false);
  assert.deepEqual(buildHeatmapGrid(empty, 'seasons-columns'), { columnHeaders: [], rowHeaders: [], cells: [] });

  const one = analyzeSeriesTrajectory([mk(1, 1, 10.0, 1_000_000_000)]);
  assert.equal(one.seasons.length, 1);
  assert.equal(one.overallAverage, 10);
  assert.equal(one.shouldDefaultSingleSeason, false);

  // Supernatural 15x23 (345 cells) stays open by default
  const snEps: SeriesGraphEpisode[] = [];
  for (let s = 1; s <= 15; s++) {
    for (let e = 1; e <= 23; e++) snEps.push(mk(s, e, 7.5 + ((s + e) % 20) / 10));
  }
  const sn = analyzeSeriesTrajectory(snEps);
  assert.equal(sn.totalCells, 345);
  assert.equal(sn.suggestSingleSeason, true);
  assert.equal(sn.shouldDefaultSingleSeason, false);

  // Massive shows default to single season with highest usableCount (tie -> latest)
  const longAnime = analyzeSeriesTrajectory(Array.from({ length: 1000 }, (_, i) => mk(1, i + 1, 8.2)));
  assert.equal(longAnime.shouldDefaultSingleSeason, true);
  assert.equal(pickDefaultSeason(longAnime.seasons), 1);

  const unevenEps: SeriesGraphEpisode[] = [
    ...Array.from({ length: 500 }, (_, i) => mk(1, i + 1, 7.9)),
    mk(2, 1, 8.5),
    mk(3, 1, 9.0, 5), // thin only
  ];
  const uneven = analyzeSeriesTrajectory(unevenEps);
  assert.equal(uneven.shouldDefaultSingleSeason, true);
  assert.equal(pickDefaultSeason(uneven.seasons), 1, 'picks highest usableCount season');

  // Tie in usableCount breaks toward latest season
  const tieDefault = analyzeSeriesTrajectory([
    mk(1, 1, 8.0), mk(1, 2, 8.0),
    mk(3, 1, 8.5), mk(3, 2, 8.5),
    mk(7, 1, 9.0, 5), // thin only
  ]);
  assert.equal(pickDefaultSeason(tieDefault.seasons), 3);

  // 50x100 (5000 cells) & Season 0 with 500 specials
  const big50: SeriesGraphEpisode[] = [];
  for (let s = 0; s <= 50; s++) {
    const cap = s === 0 ? 500 : 100;
    for (let e = 1; e <= cap; e++) big50.push(mk(s, e, 6.5 + (e % 30) / 10));
  }
  const bigSummary = analyzeSeriesTrajectory(big50);
  assert.equal(bigSummary.specials.length, 500);
  assert.equal(bigSummary.seasons.length, 50);
  assert.equal(bigSummary.totalCells, 5000);
  assert.equal(bigSummary.shouldDefaultSingleSeason, true);

  // Exact band boundaries incl. 0, 0.1, 4.99, 5.0, 6.0, 7.0, 8.0, 9.0, 9.69, 9.7, 10.0
  assert.equal(classifyRatingValue(0), 'weak');
  assert.equal(classifyRatingValue(0.1), 'weak');
  assert.equal(classifyRatingValue(4.99), 'weak');
  assert.equal(classifyRatingValue(5.0), 'bad');
  assert.equal(classifyRatingValue(6.0), 'average');
  assert.equal(classifyRatingValue(7.0), 'good');
  assert.equal(classifyRatingValue(8.0), 'great');
  assert.equal(classifyRatingValue(9.0), 'awesome');
  assert.equal(classifyRatingValue(9.69), 'awesome');
  assert.equal(classifyRatingValue(9.7), 'peak');
  assert.equal(classifyRatingValue(10.0), 'peak');
  assert.equal(classifyRatingValue(Number.NaN), 'missing');
  assert.equal(classifyRatingValue(Number.POSITIVE_INFINITY), 'missing');

  // Hostile parser payload: duplicates, out-of-order, negative/above-10, NaN, Infinity, numeric strings, episode 5000/5001
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        episodes: [
          { season: 3, episode: 2, rating: '9.4', votes: '250' },
          { season: 3, episode: 2, rating: 1.0, votes: 999 }, // duplicate ignored
          { season: 1, episode: 5, rating: 12.0, votes: 100 }, // >10 -> null
          { season: 1, episode: 6, rating: -2.0, votes: 100 }, // <0 -> null
          { season: 1, episode: 7, rating: 'NaN', votes: 100 },
          { season: 1, episode: 8, rating: 'Infinity', votes: 100 },
          { season: 1, episode: 5000, rating: 8.0, votes: 25 },
          { season: 1, episode: 5001, rating: 8.0, votes: 25 }, // over cap dropped
          { season: 7, episode: 1, rating: 7.0, votes: 24 }, // thin
          { season: 7, episode: 2, rating: 7.0, votes: 0 }, // missing
          { season: 2, episode: 1, rating: 0, votes: 50 }, // rating 0 -> missing
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const parsed = await fetchSeriesEpisodes(777);
  assert.ok(parsed);
  assert.equal(parsed.some((e) => e.episode === 5001), false);
  const s3e2 = parsed.find((e) => e.season === 3 && e.episode === 2)!;
  assert.equal(s3e2.rating, 9.4, 'first duplicate kept');
  assert.equal(parsed.find((e) => e.season === 1 && e.episode === 5)?.rating, null);
  assert.equal(parsed.find((e) => e.season === 1 && e.episode === 6)?.rating, null);
  assert.equal(parsed.find((e) => e.season === 1 && e.episode === 7)?.rating, null);
  assert.equal(parsed.find((e) => e.season === 1 && e.episode === 8)?.rating, null);
  assert.equal(parsed.find((e) => e.season === 1 && e.episode === 5000)?.confidence, 'indicative');
  assert.equal(parsed.find((e) => e.season === 7 && e.episode === 1)?.confidence, 'thin');
  assert.equal(parsed.find((e) => e.season === 7 && e.episode === 2)?.confidence, 'missing');
  assert.equal(parsed.find((e) => e.season === 2 && e.episode === 1)?.confidence, 'missing');
});

test('property tests: seeded random grids preserve exact coordinates, counts, and filtered subset', () => {
  let s = 987654321;
  const rng = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let trial = 0; trial < 20; trial++) {
    const eps: SeriesGraphEpisode[] = [];
    const seasonCount = 1 + Math.floor(rng() * 8);
    const chosenSeasons = new Set<number>();
    while (chosenSeasons.size < seasonCount) chosenSeasons.add(1 + Math.floor(rng() * 12));
    const expectedKeys = new Set<string>();

    for (const season of chosenSeasons) {
      const epCount = 1 + Math.floor(rng() * 15);
      for (let k = 0; k < epCount; k++) {
        const episode = 1 + Math.floor(rng() * 20);
        const key = `${season}:${episode}`;
        if (expectedKeys.has(key)) continue;
        expectedKeys.add(key);
        const rating = Number((1 + rng() * 9).toFixed(1));
        const votes = 1 + Math.floor(rng() * 500);
        eps.push({ season, episode, rating, votes, confidence: classifyConfidence(rating, votes) });
      }
    }

    const summary = analyzeSeriesTrajectory(eps);
    const colsGrid = buildHeatmapGrid(summary, 'seasons-columns');
    const rowsGrid = buildHeatmapGrid(summary, 'seasons-rows');

    assert.equal(colsGrid.cells.length, colsGrid.rowHeaders.length);
    for (const row of colsGrid.cells) assert.equal(row.length, colsGrid.columnHeaders.length);
    assert.equal(rowsGrid.cells.length, colsGrid.columnHeaders.length);
    assert.equal(rowsGrid.columnHeaders.length, colsGrid.rowHeaders.length);

    const seenCols = new Set<string>();
    for (let r = 0; r < colsGrid.cells.length; r++) {
      for (let c = 0; c < colsGrid.cells[r]!.length; c++) {
        const cell = colsGrid.cells[r]![c];
        if (!cell) continue;
        assert.equal(colsGrid.columnHeaders[c], `S${cell.season}`);
        assert.equal(colsGrid.rowHeaders[r], `E${cell.episode}`);
        const key = `${cell.season}:${cell.episode}`;
        assert.equal(seenCols.has(key), false);
        seenCols.add(key);
      }
    }
    assert.equal(seenCols.size, expectedKeys.size);

    const targetSeason = summary.seasons[0]!.season;
    const filtered = buildHeatmapGrid(summary, 'seasons-columns', targetSeason);
    assert.deepEqual(filtered.columnHeaders, [`S${targetSeason}`]);
    const filteredCount = filtered.cells.flat().filter(Boolean).length;
    assert.equal(filteredCount, summary.seasons[0]!.episodes.length);
    assert.ok(filteredCount <= expectedKeys.size);
  }
});
