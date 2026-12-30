// Unit tests for Rust WASM ABI v5 parity, profile-catalog fix, watched[],
// half-star ratings, adaptive blend weight, YouTube/Meta/psych scoring,
// privacy-safe diagnostics JSON export, and determinism.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { keyOf } from '../../src/lib/media-key.ts';
import {
  __resetInMemoryStateForTests,
  clearRating,
  enrichProfileEntry,
  eraseTasteMemory,
  getProfileCatalogItems,
  getWatchedKeys,
  isWatched,
  markWatched,
  recordRating,
  toggleWatched,
} from '../../src/lib/profile.ts';
import {
  blendV3Score,
  calibrateMatchV3,
  computeAdaptiveBlendWeight,
  cosineBatchTs,
  EMBEDDING_MODEL,
  mmrSelectTs,
  multiInterestMaxSimTs,
  rankNormBatchTs,
  rocchioCentroidTs,
  zscoreBatchTs,
} from '../../src/lib/taste/embeddings.ts';
import { evaluateFullPoolWith, evaluateHoldoutWith, splitRatings } from '../../src/lib/taste/eval.ts';
import { rankCandidatesV2 } from '../../src/lib/taste/reference-v2.ts';
import { runShadowComparison } from '../../src/lib/taste/shadow.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { evaluateV3Shadow, formatShadowReportJson, runV3ShadowEvaluation } from '../../src/lib/taste/v3-client.ts';
import type { CatalogItem } from '../../src/lib/types.ts';
import { verifyWasmBytes } from '../../src/lib/wasm/verifiedWasm.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');

const makeItem = (over: Partial<CatalogItem> & { id: number }): CatalogItem => ({
  title: `Movie ${over.id}`,
  year: 2022,
  type: 'movie',
  tmdbType: 'movie',
  posterPath: null,
  backdropPath: null,
  genreIds: [878],
  genres: ['scifi'],
  vibe: ['intellectual'],
  language: 'en',
  era: 'recent',
  voteAverage: 8.0,
  voteCount: 1500,
  popularity: 80,
  overview: 'A tense sci-fi mystery about a time loop.',
  ...over,
});

const makeVec = (seed: number, dims = EMBEDDING_MODEL.dims): Float32Array => {
  const v = new Float32Array(dims);
  let s = 0;
  for (let i = 0; i < dims; i++) {
    v[i] = Math.sin(seed * 1.9 + i * 0.17);
    s += v[i]! * v[i]!;
  }
  const n = Math.sqrt(s) || 1;
  for (let i = 0; i < dims; i++) v[i] = (v[i] ?? 0) / n;
  return v;
};

test('Rust WASM ABI v5 parity: zscore, rank_norm, rocchio, multi_interest, mmr match TS', async () => {
  const wasmBytes = new Uint8Array(readFileSync(resolve(ROOT, 'public/wasm/moodsift_core.wasm')));
  assert.equal(verifyWasmBytes('/wasm/moodsift_core.wasm', wasmBytes), true);
  const inst = await WebAssembly.instantiate(wasmBytes, {});
  const ex = inst.instance.exports as {
    memory: WebAssembly.Memory;
    moodsift_abi_version(): number;
    moodsift_alloc(len: number): number;
    moodsift_free(ptr: number, len: number): void;
    moodsift_zscore_batch(n: number, vp: number, op: number): void;
    moodsift_rank_norm_batch(n: number, vp: number, op: number): void;
    moodsift_rocchio_centroid(n: number, d: number, mp: number, pp: number, np: number, ns: number, op: number): void;
    moodsift_multi_interest_max_sim(nc: number, nl: number, d: number, cp: number, lp: number, lwp: number, k: number, op: number): void;
    moodsift_mmr_select(n: number, d: number, sp: number, mp: number, lam: number, k: number, op: number): number;
  };
  assert.equal(ex.moodsift_abi_version(), 5);

  const vals = new Float64Array([10, 20, 20, 30, Number.NaN]);
  const vp = ex.moodsift_alloc(vals.byteLength);
  const op = ex.moodsift_alloc(vals.byteLength);
  try {
    new Float64Array(ex.memory.buffer, vp, vals.length).set(vals);
    ex.moodsift_zscore_batch(vals.length, vp, op);
    const zWasm = new Float64Array(ex.memory.buffer, op, vals.length);
    const zTs = zscoreBatchTs(vals);
    for (let i = 0; i < vals.length; i++) assert.ok(Math.abs(zWasm[i]! - zTs[i]!) < 1e-12);

    ex.moodsift_rank_norm_batch(vals.length, vp, op);
    const rWasm = new Float64Array(ex.memory.buffer, op, vals.length);
    const rTs = rankNormBatchTs(vals);
    for (let i = 0; i < vals.length; i++) assert.ok(Math.abs(rWasm[i]! - rTs[i]!) < 1e-12);
  } finally {
    ex.moodsift_free(op, vals.byteLength);
    ex.moodsift_free(vp, vals.byteLength);
  }

  // Rocchio centroid parity
  const mat = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const pw = new Float64Array([1, 0.5, 0]);
  const nw = new Float64Array([0, 0, 1]);
  const mp = ex.moodsift_alloc(mat.byteLength);
  const pp = ex.moodsift_alloc(pw.byteLength);
  const np = ex.moodsift_alloc(nw.byteLength);
  const rp = ex.moodsift_alloc(3 * 8);
  try {
    new Float64Array(ex.memory.buffer, mp, mat.length).set(mat);
    new Float64Array(ex.memory.buffer, pp, pw.length).set(pw);
    new Float64Array(ex.memory.buffer, np, nw.length).set(nw);
    ex.moodsift_rocchio_centroid(3, 3, mp, pp, np, 0.45, rp);
    const cWasm = new Float64Array(ex.memory.buffer, rp, 3);
    const cTs = rocchioCentroidTs(3, 3, mat, pw, nw, 0.45);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(cWasm[i]! - cTs[i]!) < 1e-12);
  } finally {
    ex.moodsift_free(rp, 24);
    ex.moodsift_free(np, nw.byteLength);
    ex.moodsift_free(pp, pw.byteLength);
    ex.moodsift_free(mp, mat.byteLength);
  }

  // Multi-interest max-sim + MMR parity
  const cMat = new Float64Array([1, 0, 0, 1, 0.8, 0.6]);
  const lMat = new Float64Array([1, 0, 0, 1]);
  const lW = new Float64Array([1.5, 1.0]);
  const scores = new Float64Array([1.0, 0.9, 0.95]);
  const cp = ex.moodsift_alloc(cMat.byteLength);
  const lp = ex.moodsift_alloc(lMat.byteLength);
  const lwp = ex.moodsift_alloc(lW.byteLength);
  const sop = ex.moodsift_alloc(3 * 8);
  const sp = ex.moodsift_alloc(scores.byteLength);
  const iop = ex.moodsift_alloc(3 * 4);
  try {
    new Float64Array(ex.memory.buffer, cp, cMat.length).set(cMat);
    new Float64Array(ex.memory.buffer, lp, lMat.length).set(lMat);
    new Float64Array(ex.memory.buffer, lwp, lW.length).set(lW);
    ex.moodsift_multi_interest_max_sim(3, 2, 2, cp, lp, lwp, 1, sop);
    const miWasm = new Float64Array(ex.memory.buffer, sop, 3);
    const miTs = multiInterestMaxSimTs(3, 2, 2, cMat, lMat, lW, 1);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(miWasm[i]! - miTs[i]!) < 1e-12);

    new Float64Array(ex.memory.buffer, sp, scores.length).set(scores);
    const count = ex.moodsift_mmr_select(3, 2, sp, cp, 0.78, 3, iop);
    assert.equal(count, 3);
    const idxWasm = new Uint32Array(ex.memory.buffer, iop, 3);
    const idxTs = mmrSelectTs(3, 2, scores, cMat, 0.78, 3);
    assert.deepEqual([...idxWasm], [...idxTs]);
  } finally {
    ex.moodsift_free(iop, 12);
    ex.moodsift_free(sp, scores.byteLength);
    ex.moodsift_free(sop, 24);
    ex.moodsift_free(lwp, lW.byteLength);
    ex.moodsift_free(lp, lMat.byteLength);
    ex.moodsift_free(cp, cMat.byteLength);
  }
});

test('watched[], half-star ratings, metadata enrichment, and clearRating persist cleanly', () => {
  __resetInMemoryStateForTests();
  const a = makeItem({ id: 42, title: 'Arrival', overview: 'Linguist decodes alien language.' });
  const b = makeItem({ id: 43, title: 'Solaris', overview: '' });

  markWatched(b);
  assert.equal(isWatched(b), true);
  assert.ok(getWatchedKeys().includes('movie:43'));

  recordRating(a, 4.5, 'search');
  assert.equal(isWatched(a), true);
  enrichProfileEntry(a, { keywords: ['first contact', 'time'], peopleIds: [999] });

  const profileItems = getProfileCatalogItems();
  const arrival = profileItems.find((p) => p.id === 42);
  assert.ok(arrival && arrival.keywords?.includes('first contact'));
  assert.ok(arrival?.peopleIds?.includes(999));

  clearRating(a);
  assert.equal(isWatched(a), true, 'clearing rating keeps watched status intact');

  // Re-rate with sparse metadata: existing keywords/peopleIds must be preserved.
  recordRating(a, 5, 'result');
  recordRating(makeItem({ id: 42, title: 'Arrival', overview: '' }), 3.5, 'search');
  const arrivalAfter = getProfileCatalogItems().find((p) => p.id === 42);
  assert.ok(arrivalAfter?.keywords?.includes('first contact'));
  assert.ok(arrivalAfter?.peopleIds?.includes(999));

  // toggleWatched must refuse to unmark a rated title and report true truthfully.
  assert.equal(toggleWatched(a), true);
  assert.equal(isWatched(a), true);

  // blendV3Score allows unbounded z-scores when clampSim=false while clamping raw cosines.
  assert.equal(blendV3Score(0, 2.5, 0.5, false), 1.25);
  assert.equal(blendV3Score(0, 2.5, 0.5, true), 0.5);

  eraseTasteMemory();
  assert.equal(getWatchedKeys().length, 0);
});

test('profileCatalog eliminates starvation across v1, v2, and v3 with zero overlap', () => {
  const historyItems: RichCatalogItem[] = Array.from({ length: 12 }, (_, i) =>
    makeItem({
      id: 100 + i,
      genres: i % 2 === 0 ? ['scifi'] : ['horror'],
      vibe: i % 2 === 0 ? ['intellectual'] : ['dark'],
    }) as unknown as RichCatalogItem
  );
  const unratedPool: CatalogItem[] = Array.from({ length: 12 }, (_, i) =>
    makeItem({
      id: 200 + i,
      genres: i % 2 === 0 ? ['scifi'] : ['horror'],
      vibe: i % 2 === 0 ? ['intellectual'] : ['dark'],
    })
  );
  const ratings: RatingSignal[] = historyItems.map((h, i) => ({
    key: keyOf(h),
    value: i % 2 === 0 ? 4.5 : 1.5,
    source: 'in-app',
  }));

  const shadow = runShadowComparison(unratedPool, { quiz: { era: 'any' }, ratings, profileCatalog: historyItems }, 'auto', 10);
  assert.equal(shadow.profileCoverage.totalRatings, 12);
  assert.equal(shadow.profileCoverage.matchedRatings, 12);
  assert.ok(shadow.v1Holdout.evaluatedRatings >= 3);
  assert.ok(shadow.v2Holdout.evaluatedRatings >= 3);

  const vectors = new Map<string, Float32Array>();
  for (const it of [...historyItems, ...(unratedPool as unknown as RichCatalogItem[])]) {
    vectors.set(keyOf(it), makeVec(it.genres[0] === 'scifi' ? 1 : 99));
  }
  const evalOut = evaluateV3Shadow(unratedPool as unknown as RichCatalogItem[], vectors, ratings, { era: 'any' }, 10, 0.35, {
    profileCatalog: historyItems,
  });
  assert.ok(evalOut.v3Holdout.evaluatedRatings >= 3);
});

test('splitRatings prevents data leakage in temporal and kfold strategies', () => {
  const ratings: RatingSignal[] = Array.from({ length: 20 }, (_, i) => ({
    key: `movie:${i + 1}`,
    value: i % 2 === 0 ? 5 : 2,
    timestampMs: 1_000 + i * 100,
    source: 'in-app',
  }));
  const t = splitRatings(ratings, 'temporal');
  const maxTrainTs = Math.max(...t.train.map((x) => x.timestampMs!));
  const minHoldTs = Math.min(...t.holdout.map((x) => x.timestampMs!));
  assert.ok(maxTrainTs <= minHoldTs);

  const k = splitRatings(ratings, 'kfold', 0, 5);
  const trainSet = new Set(k.train.map((x) => x.key));
  assert.ok(k.holdout.every((h) => !trainSet.has(h.key)));
  assert.equal(k.train.length + k.holdout.length, ratings.length);
});

test('adaptive blend weight & privacy-safe diagnostics JSON export', async () => {
  const genresByKey = new Map<string, readonly string[]>([
    ['movie:1', ['thriller']],
    ['movie:2', ['thriller']],
    ['movie:3', ['thriller']],
    ['movie:4', ['thriller']],
  ]);
  const polarized = computeAdaptiveBlendWeight(
    [
      { key: 'movie:1', value: 5 },
      { key: 'movie:2', value: 1 },
      { key: 'movie:3', value: 5 },
      { key: 'movie:4', value: 1 },
    ],
    genresByKey
  );
  const consistent = computeAdaptiveBlendWeight(
    [
      { key: 'movie:1', value: 4.5 },
      { key: 'movie:2', value: 4.5 },
      { key: 'movie:3', value: 4.5 },
      { key: 'movie:4', value: 4.5 },
    ],
    genresByKey
  );
  assert.ok(polarized > consistent, 'polarized within-genre ratings must raise v3 blend weight');

  const catalog = Array.from({ length: 8 }, (_, i) =>
    makeItem({ id: i + 1, title: `SECRET_TITLE_${i + 1}`, overview: `SECRET_OVERVIEW_${i + 1}` })
  );
  const ratings: RatingSignal[] = catalog.map((c, i) => ({ key: keyOf(c), value: i % 2 === 0 ? 5 : 1.5 }));
  const summary = await runV3ShadowEvaluation(catalog, ratings, { era: 'any' }, {
    deps: {
      getMode: () => 'balanced',
      readCache: async (k) => makeVec(Number(k.split(':')[1]) % 2 === 0 ? 1 : 99),
      writeCache: async () => {},
      embedTexts: async () => null,
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });
  assert.ok(summary !== null);
  const json = formatShadowReportJson(summary);
  assert.equal(json.includes('SECRET_TITLE_'), false);
  assert.equal(json.includes('SECRET_OVERVIEW_'), false);
  assert.equal(JSON.parse(json).format, 'moodsift-taste-diagnostics');
  assert.ok(calibrateMatchV3(0, 'zscore') >= 1 && calibrateMatchV3(0, 'zscore') <= 99);
});

test('impression fatigue penalty gently lowers repeatedly shown unclicked items', () => {
  const pool: RichCatalogItem[] = [
    makeItem({ id: 1, title: 'Fresh Pick', voteAverage: 7.5 }) as unknown as RichCatalogItem,
    makeItem({ id: 2, title: 'Shown Often', voteAverage: 7.5 }) as unknown as RichCatalogItem,
  ];
  const control = rankCandidatesV2(pool, {
    quiz: { mood: 'scifi', era: 'any' },
    ratings: [],
    explorationCount: 0,
  });
  const fatigued = rankCandidatesV2(pool, {
    quiz: { mood: 'scifi', era: 'any' },
    ratings: [],
    explorationCount: 0,
    shownCounts: { 'movie:1': 4 },
  });
  const controlItem1 = control.find((x) => x.key === 'movie:1')!;
  const fatiguedItem1 = fatigued.find((x) => x.key === 'movie:1')!;
  assert.equal(fatigued[0]!.key, 'movie:2');
  assert.ok(fatiguedItem1.rawScore < controlItem1.rawScore);
});

// ---- Full-pool evaluator hand-computed fixtures -------------------------
// Stride split on 8 ratings: indices 3 and 7 are holdout (movie:1 = 4.5,
// movie:2 = 3.5); the other six are training keys. Full-pool ranking must
// include unrated negatives and exclude training keys.

const fullPoolRatings: RatingSignal[] = [
  { key: 'movie:10', value: 4, source: 'in-app' },
  { key: 'movie:11', value: 2, source: 'in-app' },
  { key: 'movie:12', value: 5, source: 'in-app' },
  { key: 'movie:1', value: 4.5, source: 'in-app' },
  { key: 'movie:13', value: 3, source: 'in-app' },
  { key: 'movie:14', value: 1, source: 'in-app' },
  { key: 'movie:15', value: 4, source: 'in-app' },
  { key: 'movie:2', value: 3.5, source: 'in-app' },
];

const pred = (key: string, matchPct: number) => ({ key, matchPct });

test('full-pool evaluator: perfect discovery ranking, hand-computed metrics', () => {
  // Ranked pool: h1, n1, h2, n2, n3, plus a training key that must be ignored.
  // k=2 top-2 = [h1, n1] -> 1 relevant hit.
  // P@2 = 1/2 = 0.5; R@2 = 1/2 = 0.5.
  // DCG@2 = (2^(4.5-2.5)-1)/log2(2) = 3.
  // IDCG@2 = 3 + (2^(3.5-2.5)-1)/log2(3) = 3 + 1/log2(3).
  // NDCG@2 = 3 / (3 + 1/log2(3)).
  // NDCG@24: h2 sits at index 2 (log2(4)=2): (3 + 1/2) / (3 + 1/log2(3)).
  // MAE: h1 predicted 5 vs 4.5 (0.5); h2 predicted 3 vs 3.5 (0.5) -> 0.5.
  // Pairwise: h1 before h2 and 4.5 > 3.5 -> 1.
  // ILD: top-2 vectors [1,0] and [0,1] -> cosine 0 -> 1.
  // Coverage: 2 distinct top-2 keys / 5 pool keys = 0.4.
  const vectors = new Map<string, Float32Array>([
    ['movie:1', new Float32Array([1, 0])],
    ['movie:101', new Float32Array([0, 1])],
  ]);
  const out = evaluateFullPoolWith(
    fullPoolRatings,
    2,
    () => [
      pred('movie:1', 100),
      pred('movie:101', 90),
      pred('movie:2', 50),
      pred('movie:102', 40),
      pred('movie:103', 30),
      pred('movie:10', 99), // training key: must be filtered
    ],
    { strategy: 'stride', vectorsByKey: vectors }
  );
  const idcg2 = 3 + 1 / Math.log2(3);
  assert.equal(out.poolSize, 5);
  assert.equal(out.evaluatedRatings, 2);
  assert.equal(out.relevantCount, 2);
  assert.equal(out.precisionAtK, 0.5);
  assert.equal(out.recallAtK, 0.5);
  assert.ok(Math.abs(out.ndcgAtK - 3 / idcg2) < 1e-12);
  assert.ok(Math.abs(out.ndcgAt24 - (3 + 0.5) / idcg2) < 1e-12);
  assert.ok(Math.abs(out.mae - 0.5) < 1e-12);
  assert.equal(out.pairwiseAccuracy, 1);
  assert.equal(out.ild, 1);
  assert.ok(Math.abs(out.catalogueCoverage - 0.4) < 1e-12);
});

test('full-pool evaluator: reversed ranking, ties, no relevant titles, short holdout', () => {
  // Reversed top-2 = [n1, n2] -> zero hits, NDCG@2=0, pairwise=0.
  const reversed = evaluateFullPoolWith(
    fullPoolRatings,
    2,
    () => [
      pred('movie:101', 90),
      pred('movie:102', 80),
      pred('movie:2', 50),
      pred('movie:1', 100),
      pred('movie:103', 30),
    ],
    { strategy: 'stride' }
  );
  assert.equal(reversed.precisionAtK, 0);
  assert.equal(reversed.recallAtK, 0);
  assert.equal(reversed.ndcgAtK, 0);
  assert.equal(reversed.pairwiseAccuracy, 0);
  assert.ok(Math.abs(reversed.mae - 0.5) < 1e-12);
  assert.equal(reversed.ild, 0, 'missing vectors produce 0 ILD, never NaN');

  // Tied holdout ratings produce no comparable pair -> neutral 0.5 pairwise.
  const tiedRatings = fullPoolRatings.map((r) => (r.key === 'movie:1' || r.key === 'movie:2' ? { ...r, value: 4 } : r));
  const tied = evaluateFullPoolWith(tiedRatings, 2, () => [pred('movie:1', 80), pred('movie:2', 80)], {
    strategy: 'stride',
  });
  assert.equal(tied.pairwiseAccuracy, 0.5);

  // No relevant holdout titles -> P/R/NDCG are 0, MAE remains finite.
  const noRelevant = fullPoolRatings.map((r) =>
    r.key === 'movie:1' || r.key === 'movie:2' ? { ...r, value: 2 } : r
  );
  const none = evaluateFullPoolWith(noRelevant, 2, () => [pred('movie:1', 100), pred('movie:2', 50)], {
    strategy: 'stride',
  });
  assert.equal(none.relevantCount, 0);
  assert.equal(none.precisionAtK, 0);
  assert.equal(none.recallAtK, 0);
  assert.equal(none.ndcgAtK, 0);
  assert.ok(Number.isFinite(none.mae));

  // Four ratings -> one holdout title; k=10. Full-pool P@10 divides by 10
  // (0.1), while recall is 1/1 = 1. Existing within-holdout H-P@10 keeps /10.
  const shortRatings: RatingSignal[] = [
    { key: 'movie:20', value: 3, source: 'in-app' },
    { key: 'movie:21', value: 4, source: 'in-app' },
    { key: 'movie:22', value: 2, source: 'in-app' },
    { key: 'movie:1', value: 5, source: 'in-app' },
  ];
  const short = evaluateFullPoolWith(shortRatings, 10, () => [pred('movie:1', 100), pred('movie:99', 50)], {
    strategy: 'stride',
  });
  assert.equal(short.poolSize, 2);
  assert.equal(short.relevantCount, 1);
  assert.equal(short.precisionAtK, 0.1);
  assert.equal(short.recallAtK, 1);
  assert.equal(short.ndcgAtK, 1);
  assert.equal(short.catalogueCoverage, 1);
  const oldShort = evaluateHoldoutWith(shortRatings, 10, () => [pred('movie:1', 100), pred('movie:99', 50)], 'stride');
  assert.equal(oldShort.precisionAtK, 0.1);
});

test('full-pool evaluator: duplicate keys, movie/TV collision, bounds and determinism', () => {
  // Duplicate top-1 entry is collapsed; top-2 is [movie:1, movie:101].
  const dup = evaluateFullPoolWith(
    fullPoolRatings,
    2,
    () => [pred('movie:1', 100), pred('movie:1', 100), pred('movie:101', 90), pred('movie:2', 50)],
    { strategy: 'stride' }
  );
  assert.equal(dup.poolSize, 3);
  assert.equal(dup.precisionAtK, 0.5);

  // Colliding numeric IDs are distinct media keys.
  const collisionRatings: RatingSignal[] = [
    { key: 'movie:30', value: 4, source: 'in-app' },
    { key: 'tv:30', value: 2, source: 'in-app' },
    { key: 'movie:31', value: 5, source: 'in-app' },
    { key: 'movie:1', value: 4.5, source: 'in-app' },
    { key: 'tv:32', value: 1, source: 'in-app' },
    { key: 'tv:31', value: 1, source: 'in-app' },
    { key: 'movie:32', value: 3, source: 'in-app' },
    { key: 'tv:1', value: 4, source: 'in-app' },
  ];
  const collision = evaluateFullPoolWith(collisionRatings, 2, () => [pred('movie:1', 100), pred('tv:1', 100)], {
    strategy: 'stride',
  });
  assert.equal(collision.relevantCount, 2);
  assert.equal(collision.precisionAtK, 1);
  assert.equal(collision.recallAtK, 1);
  assert.equal(collision.poolSize, 2);

  // Property checks: all ratio metrics are within [0,1] and identical input
  // produces identical output.
  const run = () =>
    evaluateFullPoolWith(fullPoolRatings, 2, () => [pred('movie:1', 100), pred('movie:101', 90), pred('movie:2', 50)], {
      strategy: 'stride',
    });
  const a = run();
  const b = run();
  assert.deepEqual(a, b);
  for (const value of [
    a.precisionAtK,
    a.recallAtK,
    a.ndcgAtK,
    a.ndcgAt24,
    a.pairwiseAccuracy,
    a.ild,
    a.catalogueCoverage,
  ]) {
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }

  // Permuting unrated negatives must not change within-holdout relative order
  // or the legacy within-holdout metrics.
  const baseRank = () => [pred('movie:1', 100), pred('movie:101', 90), pred('movie:2', 50), pred('movie:102', 40)];
  const permutedRank = () => [pred('movie:102', 40), pred('movie:1', 100), pred('movie:101', 90), pred('movie:2', 50)];
  assert.deepEqual(
    evaluateHoldoutWith(fullPoolRatings, 10, baseRank, 'stride'),
    evaluateHoldoutWith(fullPoolRatings, 10, permutedRank, 'stride')
  );
});
