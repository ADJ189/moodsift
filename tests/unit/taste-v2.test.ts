// Phase 1 tests: Taste Engine v2 determinism, expanded genres, Rocchio learning,
// MMR diversity, exploration slice labelling, holdout evaluation, and Rust ≡ TS WASM parity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { evaluateHoldout } from '../../src/lib/taste/eval.ts';
import { bayesianQuality, extractExpandedGenres } from '../../src/lib/taste/features.ts';
import { calibrateMatchV2, rankCandidatesV2, seededHash } from '../../src/lib/taste/reference-v2.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { verifyWasmBytes } from '../../src/lib/wasm/verifiedWasm.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');

const makeItem = (over: Partial<RichCatalogItem> & { id: number }): RichCatalogItem => ({
  title: `Title ${over.id}`,
  year: 2020,
  type: 'movie',
  tmdbType: 'movie',
  posterPath: null,
  backdropPath: null,
  genreIds: [],
  genres: ['drama'],
  vibe: ['moving'],
  language: 'en',
  era: 'recent',
  voteAverage: 7.5,
  voteCount: 1200,
  popularity: 80,
  overview: 'Fixture.',
  ...over,
});

test('Taste Engine v2: era is a hard filter and movie/TV collisions stay separate', () => {
  const pool = [
    makeItem({ id: 7, tmdbType: 'movie', era: 'recent', genres: ['thriller'] }),
    makeItem({ id: 7, tmdbType: 'tv', type: 'series', era: 'recent', genres: ['thriller'] }),
    makeItem({ id: 8, tmdbType: 'movie', era: 'classic', genres: ['thriller'], voteAverage: 9.8 }),
  ];
  const out = rankCandidatesV2(pool, {
    quiz: { mood: 'thriller', era: 'recent' },
    ratings: [],
    explorationCount: 0,
  });
  assert.deepEqual(out.map((r) => r.key).sort(), ['movie:7', 'tv:7']);
});

test('Taste Engine v2: deterministic seeded exploration slice (~2 of 24) is explicitly labelled', () => {
  const pool: RichCatalogItem[] = [];
  const genres = ['thriller', 'comedy', 'drama', 'scifi', 'romance', 'crime', 'documentary', 'fantasy'];
  for (let i = 1; i <= 40; i++) {
    pool.push(makeItem({ id: i, genres: [genres[i % genres.length]!], voteCount: 400 + i * 20 }));
  }
  const a = rankCandidatesV2(pool, { quiz: { mood: 'thriller', era: 'any' }, ratings: [], sessionSeed: 99, sliceSize: 24, explorationCount: 2 });
  const b = rankCandidatesV2(pool, { quiz: { mood: 'thriller', era: 'any' }, ratings: [], sessionSeed: 99, sliceSize: 24, explorationCount: 2 });
  assert.deepEqual(a.map((x) => x.key), b.map((x) => x.key));
  const explore = a.filter((x) => x.isExploration);
  assert.equal(explore.length, 2);
  assert.ok(explore.every((x) => x.bucketLabel === 'Something different'));
});

test('Taste Engine v2: expanded genres restore romance/crime/family/documentary/history/music/western', () => {
  const item = makeItem({ id: 99, genreIds: [10749, 80, 10751, 99, 36, 10402, 37, 14, 10752, 9648] });
  const g = extractExpandedGenres(item);
  for (const expected of ['romance', 'crime', 'family', 'documentary', 'history', 'music', 'western', 'fantasy', 'war', 'mystery']) {
    assert.ok(g.includes(expected as never), `missing expanded genre: ${expected}`);
  }
});

test('Taste Engine v2: Rocchio online learning & holdout evaluation run deterministically', () => {
  const pool: RichCatalogItem[] = [];
  const ratings: RatingSignal[] = [];
  for (let i = 1; i <= 32; i++) {
    const isSciFi = i % 2 === 0;
    pool.push(makeItem({ id: i, genres: [isSciFi ? 'scifi' : 'horror'], voteAverage: isSciFi ? 8.2 : 5.4, voteCount: 1500 }));
    ratings.push({ key: `movie:${i}`, value: isSciFi ? 5 : 1, source: 'in-app' });
  }
  const metrics = evaluateHoldout(pool, ratings, { era: 'any' }, 8);
  assert.equal(metrics.evaluatedRatings, 8);
  assert.ok(metrics.precisionAtK >= 0.5, `expected precisionAtK >= 0.5, got ${metrics.precisionAtK}`);
  assert.ok(metrics.ndcgAtK >= 0.5, `expected ndcgAtK >= 0.5, got ${metrics.ndcgAtK}`);
});

test('Rust WASM parity & SHA-256 verification: moodsift_core.wasm matches TS reference exactly', async () => {
  const wasmPath = resolve(ROOT, 'public/wasm/moodsift_core.wasm');
  const simdPath = resolve(ROOT, 'public/wasm/moodsift_core_simd.wasm');
  const wasmBytes = new Uint8Array(readFileSync(wasmPath));
  const simdBytes = new Uint8Array(readFileSync(simdPath));

  assert.equal(verifyWasmBytes('/wasm/moodsift_core.wasm', wasmBytes), true, 'baseline WASM SHA-256 must match allowlist');
  assert.equal(verifyWasmBytes('/wasm/moodsift_core_simd.wasm', simdBytes), true, 'SIMD WASM SHA-256 must match allowlist');

  // Tamper check must fail closed
  const tampered = wasmBytes.slice();
  tampered[tampered.length - 1]! ^= 0xff;
  assert.equal(verifyWasmBytes('/wasm/moodsift_core.wasm', tampered), false, 'tampered WASM must be rejected');

  const inst = await WebAssembly.instantiate(wasmBytes, {});
  const ex = inst.instance.exports as {
    moodsift_abi_version(): number;
    moodsift_calibrate_match(x: number): number;
    moodsift_bayesian_quality(avg: number, votes: number): number;
  };
  assert.equal(ex.moodsift_abi_version(), 2);

  for (const s of [-5, -1, 0, 0.2, 0.5, 1.0, 3.0, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(ex.moodsift_calibrate_match(s), calibrateMatchV2(s), `calibration mismatch for ${s}`);
  }
  for (const [avg, votes] of [
    [9.5, 2],
    [7.8, 1200],
    [0, 0],
    [Number.NaN, 500],
    [12, 10000],
  ] as const) {
    assert.ok(Math.abs(ex.moodsift_bayesian_quality(avg, votes) - bayesianQuality(avg, votes)) < 1e-12);
  }
  assert.equal(seededHash(42, 'movie:123'), seededHash(42, 'movie:123'));
});
