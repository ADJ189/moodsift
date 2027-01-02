// src/lib/wasm/coreBridge.ts
//
// Lazy, fail-safe bridge to `moodsift-core` WASM (ABI v5) with seamless TS
// fallback, shared ResourceGuard scheduling, and idle worker termination.

import { createIdleTimer, defaultResourceGuard } from '../resource-guard.ts';
import {
  cosineBatchTs,
  mmrSelectTs,
  multiInterestMaxSimTs,
  rankNormBatchTs,
  rocchioCentroidTs,
  zscoreBatchTs,
} from '../taste/embeddings.ts';
import { bayesianQuality } from '../taste/features.ts';
import { calibrateMatchV2 } from '../taste/reference-v2.ts';
import { createMoodsiftCoreAbi6Loader, type SharedCoreExports } from './verifiedWasm.ts';

interface CoreExports extends SharedCoreExports {
  moodsift_calibrate_match(rawScore: number): number;
  moodsift_bayesian_quality(voteAverage: number, voteCount: number): number;
}

const WORKER_IDLE_MS = 60_000;

let worker: Worker | null = null;
let nextReqId = 1;
const pending = new Map<number, (data: Record<string, unknown>) => void>();

const idleUnload = createIdleTimer(WORKER_IDLE_MS, () => {
  if (pending.size === 0 && worker) {
    worker.terminate();
    worker = null;
  }
});

/** Terminates the WASM batch worker immediately (safe to call when idle). */
export function terminateWasmWorker(): void {
  idleUnload.clear();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const resolve of pending.values()) resolve({ ok: false, error: 'worker-terminated' });
  pending.clear();
}

const REQUIRED_CORE_FNS = [
  'moodsift_calibrate_match',
  'moodsift_bayesian_quality',
  'moodsift_cosine_batch',
] as const satisfies readonly (keyof CoreExports & string)[];

const coreLoader = createMoodsiftCoreAbi6Loader<CoreExports>(
  '/wasm/moodsift_core.wasm',
  REQUIRED_CORE_FNS
);

export function getLoadedCoreExports(): CoreExports | null {
  return coreLoader.getLoaded();
}

export async function initMoodsiftCore(): Promise<boolean> {
  return (await coreLoader.load()) !== null;
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined' || typeof location === 'undefined') return null;
  idleUnload.clear();
  if (!worker) {
    try {
      worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event: MessageEvent<Record<string, unknown>>) => {
        const id = event.data?.id;
        if (typeof id !== 'number') return;
        const resolve = pending.get(id);
        if (resolve) {
          pending.delete(id);
          resolve(event.data);
          if (pending.size === 0) idleUnload.schedule();
        }
      });
      worker.addEventListener('error', () => {
        idleUnload.clear();
        for (const resolve of pending.values()) resolve({ ok: false, error: 'worker-error' });
        pending.clear();
        worker = null;
      });
    } catch {
      return null;
    }
  }
  return worker;
}

export function calibrateMatchFast(rawScore: number): number {
  const core = coreLoader.getLoaded();
  return core ? core.moodsift_calibrate_match(rawScore) : calibrateMatchV2(rawScore);
}

export function bayesianQualityFast(voteAverage: number, voteCount: number): number {
  const core = coreLoader.getLoaded();
  return core
    ? core.moodsift_bayesian_quality(voteAverage, voteCount)
    : bayesianQuality(voteAverage, voteCount);
}

/** Pure-TS fallback matching `crates/moodsift-core/src/search.rs`. */
export function fuzzyMatchScoreTs(query: string, candidate: string): number {
  if (!query) return 0;
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let ci = 0; ci < c.length; ci++) {
    if (c.charCodeAt(ci) === q.charCodeAt(qi)) {
      streak += 1;
      score += 10 + streak * 4 + (ci === 0 ? 15 : 0);
      qi += 1;
      if (qi === q.length) return score;
    } else {
      streak = 0;
    }
  }
  return 0;
}

async function callWasmWorker<T>(
  msg: Record<string, unknown>,
  timeoutMs: number,
  extract: (data: Record<string, unknown>) => T | undefined,
  fallback: () => T
): Promise<T> {
  return defaultResourceGuard
    .run(
      'light',
      'wasm',
      async () => {
        const w = getWorker();
        if (!w) return fallback();
        const id = nextReqId++;
        return new Promise<T>((resolve) => {
          const timer = setTimeout(() => {
            pending.delete(id);
            if (pending.size === 0) idleUnload.schedule();
            resolve(fallback());
          }, timeoutMs);
          pending.set(id, (data) => {
            clearTimeout(timer);
            const value = data.ok ? extract(data) : undefined;
            resolve(value !== undefined ? value : fallback());
          });
          w.postMessage({ id, ...msg });
        });
      },
      { timeoutMs: timeoutMs + 1000 }
    )
    .catch(fallback);
}

/** Batch local fuzzy search via WASM Worker with instant TS fallback. */
export async function fuzzyMatchBatch(query: string, candidates: readonly string[]): Promise<number[]> {
  if (!query || candidates.length === 0) return candidates.map(() => 0);
  return callWasmWorker(
    { kind: 'fuzzy-batch', query, candidates: [...candidates] },
    1500,
    (data) => (data.scores instanceof Uint32Array ? [...data.scores] : undefined),
    () => candidates.map((c) => fuzzyMatchScoreTs(query, c))
  );
}

/** Batch raw scoring via WASM Worker (typed-array transfer), TS fallback on error. */
export async function scoreBatchWasm(payload: {
  nItems: number;
  dims: number;
  matrix: Float64Array;
  session: Float64Array;
  profile: Float64Array;
  profileConf: number;
  quality: Float64Array;
  bonus: Float64Array;
}): Promise<Float64Array | null> {
  if (payload.nItems === 0) return null;
  return callWasmWorker<Float64Array | null>(
    { kind: 'score-batch', ...payload },
    2500,
    (data) => (data.scores instanceof Float64Array ? data.scores : undefined),
    () => null
  );
}

/** Batch cosine similarity via WASM Worker (ABI v4 `moodsift_cosine_batch`)
 * with instant `cosineBatchTs` fallback when workers or WASM are unavailable. */
export async function cosineBatchWasm(
  nItems: number,
  dims: number,
  matrix: Float64Array,
  query: Float64Array
): Promise<Float64Array> {
  if (nItems <= 0 || dims <= 0) return new Float64Array(0);
  if (matrix.length !== nItems * dims || query.length !== dims) {
    return cosineBatchTs(nItems, dims, matrix, query);
  }
  return callWasmWorker(
    { kind: 'cosine-batch', nItems, dims, matrix, query },
    2500,
    (data) => (data.scores instanceof Float64Array && data.scores.length === nItems ? data.scores : undefined),
    () => cosineBatchTs(nItems, dims, matrix, query)
  );
}

function runNormWasm(kind: 'zscore-batch' | 'rank-norm-batch', values: Float64Array): Promise<Float64Array> {
  if (values.length === 0) return Promise.resolve(new Float64Array(0));
  return callWasmWorker(
    { kind, values },
    2000,
    (data) => (data.values instanceof Float64Array && data.values.length === values.length ? data.values : undefined),
    () => (kind === 'zscore-batch' ? zscoreBatchTs(values) : rankNormBatchTs(values))
  );
}

/** ABI v5 z-score normalization via WASM worker with TS fallback. */
export function zscoreBatchWasm(values: Float64Array): Promise<Float64Array> {
  return runNormWasm('zscore-batch', values);
}

/** ABI v5 fractional average-tie rank normalization via WASM worker with TS fallback. */
export function rankNormBatchWasm(values: Float64Array): Promise<Float64Array> {
  return runNormWasm('rank-norm-batch', values);
}

/** ABI v5 Rocchio positive/negative centroid via WASM worker with TS fallback. */
export async function rocchioCentroidWasm(
  nItems: number,
  dims: number,
  matrix: Float64Array,
  posWeights: Float64Array,
  negWeights: Float64Array,
  negScale: number
): Promise<Float64Array> {
  if (nItems <= 0 || dims <= 0) return new Float64Array(Math.max(0, dims));
  return callWasmWorker(
    { kind: 'rocchio-centroid', nItems, dims, matrix, posWeights, negWeights, negScale },
    2500,
    (data) => (data.centroid instanceof Float64Array && data.centroid.length === dims ? data.centroid : undefined),
    () => rocchioCentroidTs(nItems, dims, matrix, posWeights, negWeights, negScale)
  );
}

/** ABI v5 multi-interest soft max-sim via WASM worker with TS fallback. */
export async function multiInterestMaxSimWasm(
  nCands: number,
  nLiked: number,
  dims: number,
  candMatrix: Float64Array,
  likedMatrix: Float64Array,
  likedWeights: Float64Array,
  topK = 3
): Promise<Float64Array> {
  if (nCands <= 0 || nLiked <= 0 || dims <= 0 || topK <= 0) return new Float64Array(Math.max(0, nCands));
  return callWasmWorker(
    { kind: 'multi-interest-max-sim', nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK },
    2500,
    (data) => (data.scores instanceof Float64Array && data.scores.length === nCands ? data.scores : undefined),
    () => multiInterestMaxSimTs(nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK)
  );
}

/** ABI v5 deterministic MMR selection via WASM worker with TS fallback. */
export async function mmrSelectWasm(
  nItems: number,
  dims: number,
  scores: Float64Array,
  matrix: Float64Array,
  lambda = 0.78,
  selectK = nItems
): Promise<Uint32Array> {
  if (nItems <= 0 || dims <= 0 || selectK <= 0) return new Uint32Array(0);
  return callWasmWorker(
    { kind: 'mmr-select', nItems, dims, scores, matrix, lambda, selectK },
    2500,
    (data) => (data.indices instanceof Uint32Array ? data.indices : undefined),
    () => mmrSelectTs(nItems, dims, scores, matrix, lambda, selectK)
  );
}

const finiteOrZero = (v: number): number => (Number.isFinite(v) ? v : 0);

export interface ScoreV2BatchPayload {
  nItems: number;
  dims: number;
  matrix: Float64Array;
  session: Float64Array;
  profile: Float64Array;
  quality: Float64Array;
  keywordSim: Float64Array;
  directorHit: Float64Array;
  actorHit: Float64Array;
  decadeNorm: Float64Array;
  runtimeNorm: Float64Array;
  popularityNorm: Float64Array;
  bonus: Float64Array;
  /** Layout: [profileConf, wKeyword, wDirector, wActor, wDecade, wRuntime, wPopularity]. */
  weights: Float64Array;
}

/** Pure-TS fallback matching `crates/moodsift-core/src/v2.rs#score_v2_batch`. */
export function scoreV2BatchTs(p: ScoreV2BatchPayload): Float64Array {
  const { nItems, dims, matrix, session, profile, quality, keywordSim, directorHit, actorHit, decadeNorm, runtimeNorm, popularityNorm, bonus, weights } = p;
  const out = new Float64Array(Math.max(0, nItems));
  if (nItems <= 0 || dims <= 0) return out;
  const profileConf = Math.max(0, Math.min(1, finiteOrZero(weights[0] ?? 0)));
  const wKeyword = finiteOrZero(weights[1] ?? 0);
  const wDirector = finiteOrZero(weights[2] ?? 0);
  const wActor = finiteOrZero(weights[3] ?? 0);
  const wDecade = finiteOrZero(weights[4] ?? 0);
  const wRuntime = finiteOrZero(weights[5] ?? 0);
  const wPopularity = finiteOrZero(weights[6] ?? 0);

  let sNormSq = 0;
  let pNormSq = 0;
  for (let d = 0; d < dims; d++) {
    const sv = finiteOrZero(session[d] ?? 0);
    const pv = finiteOrZero(profile[d] ?? 0);
    sNormSq += sv * sv;
    pNormSq += pv * pv;
  }
  const sNorm = Math.sqrt(sNormSq);
  const pNorm = Math.sqrt(pNormSq);
  const useSession = sNorm > 1e-6;
  const useProfile = pNorm > 1e-6 && profileConf > 0;

  for (let i = 0; i < nItems; i++) {
    const base = i * dims;
    let rNormSq = 0;
    let dotS = 0;
    let dotP = 0;
    for (let d = 0; d < dims; d++) {
      const rv = finiteOrZero(matrix[base + d] ?? 0);
      rNormSq += rv * rv;
      dotS += rv * finiteOrZero(session[d] ?? 0);
      dotP += rv * finiteOrZero(profile[d] ?? 0);
    }
    const rNorm = Math.sqrt(rNormSq);
    const sScore = useSession && rNorm > 0 ? dotS / (rNorm * sNorm) : 0;
    const pScore = useProfile && rNorm > 0 ? (dotP / (rNorm * pNorm)) * profileConf : 0;
    const q = (finiteOrZero(quality[i] ?? 0) - 0.5) * 0.7;
    const kw = finiteOrZero(keywordSim[i] ?? 0) * wKeyword;
    const role = finiteOrZero(directorHit[i] ?? 0) * wDirector + finiteOrZero(actorHit[i] ?? 0) * wActor;
    const meta =
      finiteOrZero(decadeNorm[i] ?? 0) * wDecade +
      finiteOrZero(runtimeNorm[i] ?? 0) * wRuntime +
      finiteOrZero(popularityNorm[i] ?? 0) * wPopularity;
    out[i] = sScore * 0.55 + pScore * 0.35 + q + kw + role + meta + finiteOrZero(bonus[i] ?? 0);
  }
  return out;
}

/** Pure-TS fallback matching `crates/moodsift-core/src/v2.rs#holdout_metrics`. */
export function holdoutMetricsTs(predScores: Float64Array, truthStars: Float64Array, k: number): Float64Array {
  const n = Math.min(predScores.length, truthStars.length);
  const safeK = Math.max(1, Math.min(50, Math.trunc(k)));
  if (n === 0) return new Float64Array([0, 0, 0]);
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => {
    const sa = finiteOrZero(predScores[a] ?? 0);
    const sb = finiteOrZero(predScores[b] ?? 0);
    return Math.abs(sb - sa) > 1e-12 ? sb - sa : a - b;
  });
  const topN = Math.min(safeK, n);
  let relevant = 0;
  let dcg = 0;
  for (let rank = 0; rank < topN; rank++) {
    const actual = finiteOrZero(truthStars[order[rank]!] ?? 0);
    if (actual >= 3.5) relevant += 1;
    const rel = Math.max(0, actual - 2.5);
    dcg += (Math.pow(2, rel) - 1) / Math.log2(rank + 2);
  }
  const idealRels = Array.from({ length: n }, (_, i) => Math.max(0, finiteOrZero(truthStars[i] ?? 0) - 2.5))
    .sort((a, b) => b - a)
    .slice(0, topN);
  let idcg = 0;
  for (let rank = 0; rank < idealRels.length; rank++) {
    idcg += (Math.pow(2, idealRels[rank]!) - 1) / Math.log2(rank + 2);
  }
  let absErrSum = 0;
  for (const idx of order) {
    const actual = finiteOrZero(truthStars[idx] ?? 0);
    const predicted = 1 + (calibrateMatchV2(predScores[idx] ?? 0) / 100) * 4;
    absErrSum += Math.abs(predicted - actual);
  }
  return new Float64Array([relevant / safeK, idcg > 0 ? dcg / idcg : 0, absErrSum / n]);
}

/** ABI v6 Taste v2 batch scoring via WASM Worker with exact TS fallback. */
export async function scoreV2BatchWasm(payload: ScoreV2BatchPayload): Promise<Float64Array> {
  if (payload.nItems <= 0 || payload.dims <= 0) return new Float64Array(0);
  return callWasmWorker(
    { kind: 'score-v2-batch', ...payload },
    2500,
    (data) => (data.scores instanceof Float64Array && data.scores.length === payload.nItems ? data.scores : undefined),
    () => scoreV2BatchTs(payload)
  );
}

/** ABI v6 holdout metrics `(precision@k, ndcg@k, mae)` via WASM Worker with exact TS fallback. */
export async function holdoutMetricsWasm(
  predScores: Float64Array,
  truthStars: Float64Array,
  k: number
): Promise<Float64Array> {
  const n = Math.min(predScores.length, truthStars.length);
  if (n <= 0) return new Float64Array([0, 0, 0]);
  return callWasmWorker(
    { kind: 'holdout-metrics', predScores, truthStars, k },
    2000,
    (data) => (data.metrics instanceof Float64Array && data.metrics.length === 3 ? data.metrics : undefined),
    () => holdoutMetricsTs(predScores, truthStars, k)
  );
}
