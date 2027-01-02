// Phase 1/2 tests: Taste Engine v2 determinism, expanded genres, Rocchio learning,
// MMR diversity, exploration slice labelling, holdout evaluation, shadow promotion,
// and Rust ≡ TS WASM ABI v3 batch kernel parity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { evaluateHoldout } from '../../src/lib/taste/eval.ts';
import {
  blendV3Score,
  buildEmbeddingText,
  buildProfileVector,
  cosineBatchTs,
  EMBEDDING_MODEL,
  explainNearestLiked,
} from '../../src/lib/taste/embeddings.ts';
import { bayesianQuality, extractExpandedGenres } from '../../src/lib/taste/features.ts';
import { calibrateMatchV2, rankCandidatesV2, seededHash } from '../../src/lib/taste/reference-v2.ts';
import { runShadowComparison, runShadowComparisonAsync } from '../../src/lib/taste/shadow.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';
import type { CatalogItem } from '../../src/lib/types.ts';
import { fuzzyMatchScoreTs, holdoutMetricsTs, scoreV2BatchTs } from '../../src/lib/wasm/coreBridge.ts';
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

test('Shadow mode comparator: v1/v2 holdout metrics and explicit fallback toggle', () => {
  const pool: CatalogItem[] = [];
  const ratings: RatingSignal[] = [];
  for (let i = 1; i <= 32; i++) {
    const isSciFi = i % 2 === 0;
    pool.push({
      id: i,
      title: `Title ${i}`,
      year: 2020,
      type: 'movie',
      tmdbType: 'movie',
      posterPath: null,
      backdropPath: null,
      genreIds: [isSciFi ? 878 : 27],
      genres: [isSciFi ? 'scifi' : 'horror'],
      vibe: [isSciFi ? 'intellectual' : 'dark'],
      language: 'en',
      era: 'recent',
      voteAverage: isSciFi ? 8.2 : 5.4,
      voteCount: 1500,
      popularity: 80,
      overview: 'Fixture.',
    });
    ratings.push({ key: `movie:${i}`, value: isSciFi ? 5 : 1, source: 'in-app' });
  }
  const shadowAuto = runShadowComparison(pool, { quiz: { mood: 'scifi', era: 'any' }, ratings }, 'auto', 10);
  const shadowV1 = runShadowComparison(pool, { quiz: { mood: 'scifi', era: 'any' }, ratings }, 'v1', 10);
  assert.equal(shadowV1.activeEngine, 'v1');
  assert.equal(shadowAuto.activeEngine, shadowAuto.v2BeatsV1 ? 'v2' : 'v1');
  assert.ok(shadowAuto.overlapAtK >= 0 && shadowAuto.overlapAtK <= 1);
  assert.ok(shadowAuto.v2Holdout.ndcgAtK >= 0);

  // Strict holdout gate: insufficient ratings (< 4 evaluated) must NOT auto-promote v2.
  const few = runShadowComparison(pool, { quiz: { mood: 'scifi', era: 'any' }, ratings: ratings.slice(0, 3) }, 'auto', 10);
  assert.equal(few.v2BeatsV1, false, 'fewer than 4 evaluated ratings must not promote v2');
  assert.equal(few.activeEngine, 'v1', 'auto mode must keep v1 when holdout is insufficient');
});

test('Taste Engine v3 embeddings helpers: text, profile vector, explanation, and blend', () => {
  assert.match(EMBEDDING_MODEL.revision, /^[0-9a-f]{40}$/);
  assert.equal(EMBEDDING_MODEL.dims, 384);
  const text = buildEmbeddingText({ key: 'movie:1', title: 'Heat', genres: ['crime', 'thriller'], keywords: ['heist'], overview: 'LA bank robbery.' });
  assert.ok(text.includes('Heat') && text.includes('heist'));
  const liked = [
    { key: 'movie:1', title: 'Heat', rating: 5, vector: new Float32Array([1, 0, 0]) },
    { key: 'movie:2', title: 'Zodiac', rating: 4, vector: new Float32Array([0.8, 0.2, 0]) },
    { key: 'movie:3', title: 'Skipped', rating: 2, vector: new Float32Array([0, 0, 1]) },
  ];
  const profile = buildProfileVector(liked, 3);
  assert.ok(profile !== null && profile[0]! > profile[1]! && profile[2] === 0);
  const reasons = explainNearestLiked(new Float32Array([0.95, 0.05, 0]), liked);
  assert.equal(reasons.length, 1);
  assert.ok(reasons[0]!.includes('Heat') && reasons[0]!.includes('Zodiac'));
  assert.ok(Math.abs(blendV3Score(0.8, 0.4, 0.25) - 0.7) < 1e-12);
});

test('Rust WASM parity & SHA-256 verification: ABI v4 scalars, batch scoring, 384-d cosine, and fuzzy search match TS', async () => {
  const wasmPath = resolve(ROOT, 'public/wasm/moodsift_core.wasm');
  const wasmBytes = new Uint8Array(readFileSync(wasmPath));

  assert.equal(verifyWasmBytes('/wasm/moodsift_core.wasm', wasmBytes), true, 'baseline WASM SHA-256 must match allowlist');

  // Tamper check must fail closed
  const tampered = wasmBytes.slice();
  tampered[tampered.length - 1]! ^= 0xff;
  assert.equal(verifyWasmBytes('/wasm/moodsift_core.wasm', tampered), false, 'tampered WASM must be rejected');

  const inst = await WebAssembly.instantiate(wasmBytes, {});
  const ex = inst.instance.exports as {
    memory: WebAssembly.Memory;
    moodsift_abi_version(): number;
    moodsift_alloc(len: number): number;
    moodsift_free(ptr: number, len: number): void;
    moodsift_calibrate_match(x: number): number;
    moodsift_bayesian_quality(avg: number, votes: number): number;
    moodsift_fuzzy_match(qp: number, ql: number, cp: number, cl: number): number;
    moodsift_score_batch(
      n: number, d: number, mp: number, sp: number, pp: number, conf: number, qp: number, bp: number, op: number
    ): void;
    moodsift_cosine_batch(n: number, d: number, mp: number, qp: number, op: number): void;
  };
  assert.equal(ex.moodsift_abi_version(), 6);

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

  // Fuzzy match parity
  const enc = new TextEncoder();
  const q = enc.encode('dune');
  const c = enc.encode('Dune: Part Two');
  const qp = ex.moodsift_alloc(q.byteLength);
  const cp = ex.moodsift_alloc(c.byteLength);
  try {
    new Uint8Array(ex.memory.buffer, qp, q.byteLength).set(q);
    new Uint8Array(ex.memory.buffer, cp, c.byteLength).set(c);
    assert.equal(ex.moodsift_fuzzy_match(qp, q.byteLength, cp, c.byteLength), fuzzyMatchScoreTs('dune', 'Dune: Part Two'));
  } finally {
    ex.moodsift_free(cp, c.byteLength);
    ex.moodsift_free(qp, q.byteLength);
  }

  // Batch score kernel check (2 items, 2 dims)
  const matrix = new Float64Array([1, 0, 0, 1]);
  const session = new Float64Array([1, 0]);
  const profile = new Float64Array([1, 0]);
  const quality = new Float64Array([0.8, 0.5]);
  const bonus = new Float64Array([0.1, 0.0]);
  const mp = ex.moodsift_alloc(matrix.byteLength);
  const sp = ex.moodsift_alloc(session.byteLength);
  const pp = ex.moodsift_alloc(profile.byteLength);
  const qap = ex.moodsift_alloc(quality.byteLength);
  const bp = ex.moodsift_alloc(bonus.byteLength);
  const op = ex.moodsift_alloc(2 * 8);
  try {
    new Float64Array(ex.memory.buffer, mp, 4).set(matrix);
    new Float64Array(ex.memory.buffer, sp, 2).set(session);
    new Float64Array(ex.memory.buffer, pp, 2).set(profile);
    new Float64Array(ex.memory.buffer, qap, 2).set(quality);
    new Float64Array(ex.memory.buffer, bp, 2).set(bonus);
    ex.moodsift_score_batch(2, 2, mp, sp, pp, 1.0, qap, bp, op);
    const out = new Float64Array(ex.memory.buffer, op, 2);
    assert.ok(out[0]! > out[1]!, 'matching genre vector must outscore orthogonal vector');
    assert.ok(Math.abs(out[0]! - (0.55 + 0.35 + (0.8 - 0.5) * 0.7 + 0.1)) < 1e-12);
  } finally {
    ex.moodsift_free(op, 16);
    ex.moodsift_free(bp, bonus.byteLength);
    ex.moodsift_free(qap, quality.byteLength);
    ex.moodsift_free(pp, profile.byteLength);
    ex.moodsift_free(sp, session.byteLength);
    ex.moodsift_free(mp, matrix.byteLength);
  }

  // 384-d cosine batch parity (Taste v3 bge-small-en-v1.5 dimensions > old 256 limit)
  const dims = 384;
  const nItems = 3;
  const embMatrix = new Float64Array(nItems * dims);
  const embQuery = new Float64Array(dims);
  for (let d = 0; d < dims; d++) {
    embQuery[d] = Math.sin(d * 0.13);
    embMatrix[d] = Math.sin(d * 0.13); // identical -> 1.0
    embMatrix[dims + d] = -Math.sin(d * 0.13); // opposite -> -1.0
    embMatrix[2 * dims + d] = Math.cos(d * 0.27); // mixed
  }
  const tsCos = cosineBatchTs(nItems, dims, embMatrix, embQuery);
  const emp = ex.moodsift_alloc(embMatrix.byteLength);
  const eqp = ex.moodsift_alloc(embQuery.byteLength);
  const eop = ex.moodsift_alloc(nItems * 8);
  try {
    new Float64Array(ex.memory.buffer, emp, embMatrix.length).set(embMatrix);
    new Float64Array(ex.memory.buffer, eqp, embQuery.length).set(embQuery);
    ex.moodsift_cosine_batch(nItems, dims, emp, eqp, eop);
    const wasmCos = new Float64Array(ex.memory.buffer, eop, nItems);
    assert.ok(Math.abs(wasmCos[0]! - 1.0) < 1e-12);
    assert.ok(Math.abs(wasmCos[1]! + 1.0) < 1e-12);
    for (let i = 0; i < nItems; i++) {
      assert.ok(Math.abs(wasmCos[i]! - tsCos[i]!) < 1e-12, `384-d cosine mismatch at ${i}`);
    }
  } finally {
    ex.moodsift_free(eop, nItems * 8);
    ex.moodsift_free(eqp, embQuery.byteLength);
    ex.moodsift_free(emp, embMatrix.byteLength);
  }

  assert.equal(seededHash(42, 'movie:123'), seededHash(42, 'movie:123'));
});

test('Rust WASM ABI v6 parity: score_v2_batch and holdout_metrics match TS within 1e-12', async () => {
  const wasmBytes = new Uint8Array(readFileSync(resolve(ROOT, 'public/wasm/moodsift_core.wasm')));
  const inst = await WebAssembly.instantiate(wasmBytes, {});
  const ex = inst.instance.exports as {
    memory: WebAssembly.Memory;
    moodsift_abi_version(): number;
    moodsift_alloc(len: number): number;
    moodsift_free(ptr: number, len: number): void;
    moodsift_score_v2_batch(
      n: number, d: number, mp: number, sp: number, pp: number, qp: number,
      kwp: number, dp: number, ap: number, decp: number, rtp: number, popp: number,
      bp: number, wp: number, op: number
    ): void;
    moodsift_holdout_metrics(n: number, predPtr: number, truthPtr: number, k: number, outPtr: number): void;
  };
  assert.equal(ex.moodsift_abi_version(), 6);

  const payload = {
    nItems: 4,
    dims: 2,
    matrix: new Float64Array([1, 0, 1, 0, 1, 0, 0, 1]),
    session: new Float64Array([1, 0]),
    profile: new Float64Array([0.8, 0.2]),
    quality: new Float64Array([0.75, 0.75, 0.75, 0.6]),
    keywordSim: new Float64Array([0, 0, 0.75, 0.2]),
    directorHit: new Float64Array([1, 0, 0, 0]),
    actorHit: new Float64Array([0, 1, 0, 0]),
    decadeNorm: new Float64Array([0.9, 0.8, 0.7, 0.5]),
    runtimeNorm: new Float64Array([0.5, 0.5, 0.4, 0.6]),
    popularityNorm: new Float64Array([0.8, 0.7, 0.6, 0.4]),
    bonus: new Float64Array([0.1, 0.1, 0.05, 0]),
    weights: new Float64Array([0.6, 0.22, 0.28, 0.14, 0.05, 0.02, 0.03]),
  };
  const tsScores = scoreV2BatchTs(payload);
  assert.ok(tsScores[0]! > tsScores[1]!, 'director match must outscore actor match');

  const arrays = [
    payload.matrix, payload.session, payload.profile, payload.quality,
    payload.keywordSim, payload.directorHit, payload.actorHit,
    payload.decadeNorm, payload.runtimeNorm, payload.popularityNorm,
    payload.bonus, payload.weights,
  ];
  const ptrs = arrays.map((a) => ex.moodsift_alloc(a.byteLength));
  const outPtr = ex.moodsift_alloc(payload.nItems * 8);
  try {
    arrays.forEach((a, idx) => new Float64Array(ex.memory.buffer, ptrs[idx]!, a.length).set(a));
    ex.moodsift_score_v2_batch(
      payload.nItems, payload.dims,
      ptrs[0]!, ptrs[1]!, ptrs[2]!, ptrs[3]!, ptrs[4]!, ptrs[5]!,
      ptrs[6]!, ptrs[7]!, ptrs[8]!, ptrs[9]!, ptrs[10]!, ptrs[11]!,
      outPtr
    );
    const wasmScores = new Float64Array(ex.memory.buffer, outPtr, payload.nItems);
    for (let i = 0; i < payload.nItems; i++) {
      assert.ok(Math.abs(wasmScores[i]! - tsScores[i]!) < 1e-12, `score_v2_batch mismatch at ${i}`);
    }
  } finally {
    ex.moodsift_free(outPtr, payload.nItems * 8);
    for (let i = arrays.length - 1; i >= 0; i--) ex.moodsift_free(ptrs[i]!, arrays[i]!.byteLength);
  }

  const preds = new Float64Array([0.65, 0.65, 0.15, 0.9]);
  const truth = new Float64Array([4.5, 2.0, 3.0, 5.0]);
  const tsMetrics = holdoutMetricsTs(preds, truth, 3);
  const pp = ex.moodsift_alloc(preds.byteLength);
  const tp = ex.moodsift_alloc(truth.byteLength);
  const mp = ex.moodsift_alloc(3 * 8);
  try {
    new Float64Array(ex.memory.buffer, pp, preds.length).set(preds);
    new Float64Array(ex.memory.buffer, tp, truth.length).set(truth);
    ex.moodsift_holdout_metrics(preds.length, pp, tp, 3, mp);
    const wasmMetrics = new Float64Array(ex.memory.buffer, mp, 3);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(wasmMetrics[i]! - tsMetrics[i]!) < 1e-12, `holdout_metrics mismatch at ${i}`);
    }
  } finally {
    ex.moodsift_free(mp, 24);
    ex.moodsift_free(tp, truth.byteLength);
    ex.moodsift_free(pp, preds.length);
  }
});

test('Taste Engine v2: director beats actor, keywords boost, and async shadow cancels when stale', async () => {
  const history = [makeItem({ id: 1, genres: ['thriller'], directorIds: [10], actorIds: [20], keywords: ['heist', 'noir', 'rain'] })];
  const cands = [
    makeItem({ id: 2, genres: ['thriller'], directorIds: [10], keywords: [] }),
    makeItem({ id: 3, genres: ['thriller'], actorIds: [20], keywords: [] }),
    makeItem({ id: 4, genres: ['thriller'], keywords: ['heist', 'noir'] }),
    makeItem({ id: 5, genres: ['thriller'], keywords: [] }),
  ];
  const ranked = rankCandidatesV2(cands, {
    quiz: { mood: 'thriller', era: 'any' },
    ratings: [{ key: 'movie:1', value: 5, source: 'in-app' }],
    profileCatalog: history,
    explorationCount: 0,
  });
  const scoreById = new Map(ranked.map((r) => [r.key, r.rawScore]));
  assert.ok(scoreById.get('movie:2')! > scoreById.get('movie:3')!, 'liked director must outscore liked actor');
  assert.ok(scoreById.get('movie:4')! > scoreById.get('movie:5')!, 'matching keywords must boost score');

  const stale = await runShadowComparisonAsync(
    cands as unknown as CatalogItem[],
    { quiz: { mood: 'thriller', era: 'any' }, ratings: [] },
    'auto',
    4,
    { isStale: () => true }
  );
  assert.equal(stale, null, 'stale async shadow comparison must return null');
});

test('discoverMultiSourceCandidates includes quality-sorted recall lane and deduplicates', async () => {
  const { discoverMultiSourceCandidates, __resetTmdbCacheForTests } = await import('../../src/lib/tmdb.ts');
  __resetTmdbCacheForTests();
  const seenUrls: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seenUrls.push(url);
    return new Response(
      JSON.stringify({
        results: [
          { id: 101, title: 'Shared Movie', release_date: '2022-05-01', genre_ids: [53], original_language: 'en', vote_average: 8.5, vote_count: 900, popularity: 50, overview: 'Ok.' },
          { id: url.includes('vote_average.desc') ? 202 : 101, title: 'Quality Pick', release_date: '2021-03-01', genre_ids: [53], original_language: 'en', vote_average: 8.9, vote_count: 1500, popularity: 30, overview: 'Great.' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;
  try {
    const items = await discoverMultiSourceCandidates({ mood: 'thriller', format: 'movie', era: 'recent' });
    assert.ok(seenUrls.some((u) => u.includes('sort_by=vote_average.desc')), 'expected quality-sorted recall lane');
    assert.ok(seenUrls.some((u) => u.includes('vote_count.gte=500')), 'expected raised vote floor on movie quality lane');
    assert.deepEqual(items.map((i) => i.id).sort((a, b) => a - b), [101, 202]);
  } finally {
    globalThis.fetch = origFetch;
  }
});
