// Performance budget tests (Phase 5):
//   - Score + rank 5,000 candidates under generous CI budget (target < 10ms on phone)
//   - Holdout evaluation over 1,000 ratings fast
//   - 10,000-row CSV parse fast
//   - Core WASM gzipped size < 150 KB
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { parseLetterboxdCsv } from '../../src/lib/letterboxd.ts';
import { evaluateHoldout } from '../../src/lib/taste/eval.ts';
import { rankCandidatesV2 } from '../../src/lib/taste/reference-v2.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');

test('perf budget: rank 5,000 candidates deterministically and fast', () => {
  const genres = ['thriller', 'comedy', 'drama', 'scifi', 'romance', 'crime', 'horror', 'adventure', 'fantasy', 'documentary'];
  const pool: RichCatalogItem[] = Array.from({ length: 5000 }, (_, i) => ({
    id: i + 1,
    title: `Title ${i + 1}`,
    year: 1970 + (i % 55),
    type: i % 4 === 0 ? 'series' : 'movie',
    tmdbType: i % 4 === 0 ? 'tv' : 'movie',
    posterPath: null,
    backdropPath: null,
    genreIds: [],
    genres: [genres[i % genres.length]!, genres[(i + 3) % genres.length]!],
    vibe: ['dark'],
    language: 'en',
    era: i % 3 === 0 ? 'classic' : i % 3 === 1 ? 'mid' : 'recent',
    voteAverage: 5 + (i % 50) / 10,
    voteCount: 100 + (i % 5000),
    popularity: 10 + (i % 200),
    overview: '',
  }));

  const t0 = performance.now();
  const ranked = rankCandidatesV2(pool, { quiz: { mood: 'thriller', era: 'any' }, ratings: [], sliceSize: 24, explorationCount: 2 });
  const elapsed = performance.now() - t0;
  assert.equal(ranked.length, 24);
  assert.ok(elapsed < 500, `5k candidate rank took ${elapsed.toFixed(1)} ms`);
});

test('perf budget: 1,000-rating holdout evaluation fast', () => {
  const pool: RichCatalogItem[] = [];
  const ratings: RatingSignal[] = [];
  for (let i = 1; i <= 1000; i++) {
    pool.push({
      id: i, title: `T${i}`, year: 2015, type: 'movie', tmdbType: 'movie',
      posterPath: null, backdropPath: null, genreIds: [], genres: [i % 2 === 0 ? 'scifi' : 'drama'], vibe: [],
      language: 'en', era: 'recent', voteAverage: 7.5, voteCount: 1000, popularity: 50, overview: '',
    });
    ratings.push({ key: `movie:${i}`, value: i % 2 === 0 ? 5 : 2 });
  }
  const t0 = performance.now();
  const metrics = evaluateHoldout(pool, ratings, { era: 'any' }, 10);
  const elapsed = performance.now() - t0;
  assert.equal(metrics.evaluatedRatings, 250);
  assert.ok(elapsed < 500, `1k holdout eval took ${elapsed.toFixed(1)} ms`);
});

test('perf budget: 10,000-row Letterboxd CSV parses cleanly and fast', () => {
  const rows = ['Date,Name,Year,Letterboxd URI,Rating'];
  for (let i = 1; i <= 10_000; i++) {
    rows.push(`2025-01-01,"Film ${i}",${1980 + (i % 45)},https://boxd.it/${i},${((i % 9) + 1) / 2}`);
  }
  const csv = rows.join('\n');
  const t0 = performance.now();
  const parsed = parseLetterboxdCsv(csv);
  const elapsed = performance.now() - t0;
  assert.equal(parsed.length, 10_000);
  assert.ok(elapsed < 1000, `10k CSV parse took ${elapsed.toFixed(1)} ms`);
});

test('perf budget: core WASM binaries stay well under 150 KB gzipped', () => {
  for (const name of ['moodsift_core.wasm', 'moodsift_core_simd.wasm']) {
    const gz = gzipSync(readFileSync(resolve(ROOT, 'public/wasm', name)));
    assert.ok(gz.byteLength < 150 * 1024, `${name} gz ${gz.byteLength} bytes exceeded 150 KB budget`);
  }
});
