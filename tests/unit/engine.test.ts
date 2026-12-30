// Unit test (Node `node --test` / Bun `bun test`): the scoring engine stays
// deterministic, era is a hard filter, de-duplication uses media keys, and
// AI-style text never reorders.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calibratedMatch, RecommendationEngine } from '../../src/lib/engine.ts';
import type { CatalogItem, ScoredItem } from '../../src/lib/types.ts';

const item = (over: Partial<CatalogItem> & { id: number }): CatalogItem => ({
  title: `Title ${over.id}`,
  year: 2015,
  type: 'movie',
  tmdbType: 'movie',
  posterPath: null,
  backdropPath: null,
  genreIds: [],
  genres: ['thriller'],
  vibe: ['dark'],
  language: 'en',
  era: 'recent',
  voteAverage: 7.5,
  voteCount: 1200,
  popularity: 60,
  overview: 'A deterministic fixture.',
  ...over,
});

const ids = (list: ScoredItem[]) => list.map((i) => `${i.tmdbType}:${i.id}`);

test('calibratedMatch is monotonic, clamped and deterministic', () => {
  assert.equal(calibratedMatch(0), calibratedMatch(0));
  const samples = [-100, -5, 0, 5, 20, 60, 200].map(calibratedMatch);
  for (let i = 1; i < samples.length; i++) assert.equal(samples[i]! >= samples[i - 1]!, true, `sample ${i}`);
  for (const v of samples) assert.equal(v >= 1 && v <= 99, true, String(v));
});

test('era is a hard filter, not a scoring nudge', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ mood: 'thriller', era: 'recent' });
  const out = engine.getResults(
    [item({ id: 1, era: 'recent' }), item({ id: 2, era: 'classic', genres: ['thriller'], voteAverage: 9.9 })],
    {}
  );
  assert.deepEqual(ids(out), ['movie:1']);
});

test('colliding movie/TV ids are both kept; duplicate keys are dropped', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ era: 'any' });
  const out = engine.getResults(
    [
      item({ id: 7, tmdbType: 'movie' }),
      item({ id: 7, tmdbType: 'tv', type: 'series' }),
      item({ id: 7, tmdbType: 'movie', title: 'Duplicate movie' }),
    ],
    {}
  );
  assert.deepEqual(ids(out).sort(), ['movie:7', 'tv:7']);
});

test('identical input yields identical ranking (no randomness)', () => {
  const candidates = Array.from({ length: 12 }, (_, i) => item({ id: i + 1, voteAverage: 6 + (i % 4), popularity: 20 + i }));
  const run = () => {
    const engine = new RecommendationEngine();
    engine.processQuiz({ mood: 'thriller', vibe: 'dark', language: 'english' });
    return engine.getResults(candidates, {});
  };
  assert.deepEqual(ids(run()), ids(run()));
});

test('language preference penalises the mismatch without hiding it', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ era: 'any', language: 'english' });
  const results = engine.getResults(
    [item({ id: 1, language: 'en' }), item({ id: 2, language: 'fr' })],
    {}
  );
  const [en, foreign] = results;
  assert.equal(results[0]!.id, 1);
  assert.equal(en!.score > foreign!.score, true);
  assert.equal(engine.getResults([item({ id: 2, language: 'fr' })], {}).length, 1);
});

test('reasons explain the match and never exceed three', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ mood: 'thriller', vibe: 'dark', contentType: 'live_action' });
  const out = engine.getResults([item({ id: 1, voteAverage: 8.7, genres: ['thriller'], vibe: ['dark'] })], {});
  assert.equal(out[0]!.reasons.length <= 3, true);
  assert.equal(out[0]!.reasons.length > 0, true);
  assert.equal(out[0]!.reasons.some((r) => r.includes('thriller')), true);
});

test('rated titles nudge affinity in the expected direction', () => {
  const engine = new RecommendationEngine();
  engine.processQuiz({ era: 'any' });
  engine.processResultRating(item({ id: 99, genres: ['comedy'], vibe: ['feelgood'] }), 5);
  const results = engine.getResults(
    [item({ id: 1, genres: ['comedy'], vibe: ['feelgood'] }), item({ id: 2, genres: ['horror'], vibe: ['dark'] })],
    {}
  );
  const [liked, other] = results;
  assert.equal(results[0]!.id, 1);
  assert.equal(liked!.score > other!.score, true);
  assert.equal(liked!.matchedTags.includes('comedy'), true);
});

test('H-05: non-finite TMDB/OMDb values never produce NaN scores or non-deterministic order', () => {
  assert.equal(calibratedMatch(Number.NaN), 50);
  assert.equal(calibratedMatch(Number.POSITIVE_INFINITY), 50);
  assert.equal(calibratedMatch(Number.NEGATIVE_INFINITY), 50);

  const engine = new RecommendationEngine();
  engine.processQuiz({ era: 'any' });
  const out = engine.getResults(
    [
      item({ id: 2, voteAverage: Number.NaN, popularity: Number.POSITIVE_INFINITY, externalRatings: { rottenTomatoes: Number.NaN, metacritic: Number.NEGATIVE_INFINITY } }),
      item({ id: 1, voteAverage: Number.NEGATIVE_INFINITY, popularity: -50 }),
    ],
    {}
  );
  assert.equal(out.length, 2);
  for (const r of out) {
    assert.equal(Number.isFinite(r.score), true);
    assert.equal(Number.isFinite(r.matchPct), true);
    assert.ok(r.matchPct >= 1 && r.matchPct <= 99);
  }
  // Equal normalized scores break ties deterministically by media key.
  assert.deepEqual(ids(out), ['movie:1', 'movie:2']);
});

test('M-14: repeated processQuiz/processResultRating calls are idempotent and prioritize personalized reasons', () => {
  const once = new RecommendationEngine();
  once.processQuiz({ mood: 'thriller', vibe: 'dark', era: 'any' });
  once.processResultRating(item({ id: 50, title: 'Zodiac', genres: ['thriller'], vibe: ['dark'] }), 5);

  const twice = new RecommendationEngine();
  twice.processQuiz({ mood: 'thriller', vibe: 'dark', era: 'any' });
  twice.processQuiz({ mood: 'thriller', vibe: 'dark', era: 'any' });
  twice.processResultRating(item({ id: 50, title: 'Zodiac', genres: ['thriller'], vibe: ['dark'] }), 5);
  twice.processResultRating(item({ id: 50, title: 'Zodiac', genres: ['thriller'], vibe: ['dark'] }), 5);

  const cand = [item({ id: 1, genres: ['thriller'], vibe: ['dark'], voteAverage: 8.6 })];
  const r1 = once.getResults(cand, {});
  const r2 = twice.getResults(cand, {});
  assert.equal(r1[0]!.score, r2[0]!.score);
  assert.equal(r1[0]!.matchPct, r2[0]!.matchPct);
  assert.ok(r1[0]!.reasons.some((r) => r.includes('Zodiac')), 'personalized result-rating reason must survive 3-reason cap');
});
