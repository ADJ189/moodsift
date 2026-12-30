// src/lib/wasm/coreBridge.ts
//
// Lazy, fail-safe bridge to `moodsift-core` WASM (ABI v5) with seamless TS
// fallback, shared ResourceGuard scheduling, and idle worker termination.

import { defaultResourceGuard } from '../resource-guard.ts';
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
import { loadVerifiedWasm } from './verifiedWasm.ts';

interface CoreExports {
  memory: WebAssembly.Memory;
  moodsift_abi_version(): number;
  moodsift_alloc(len: number): number;
  moodsift_free(ptr: number, len: number): void;
  moodsift_calibrate_match(rawScore: number): number;
  moodsift_bayesian_quality(voteAverage: number, voteCount: number): number;
  moodsift_fuzzy_match(qPtr: number, qLen: number, cPtr: number, cLen: number): number;
  moodsift_cosine_batch(nItems: number, dims: number, matrixPtr: number, queryPtr: number, outPtr: number): void;
  moodsift_zscore_batch(n: number, valuesPtr: number, outPtr: number): void;
  moodsift_rank_norm_batch(n: number, valuesPtr: number, outPtr: number): void;
  moodsift_rocchio_centroid(
    nItems: number, dims: number, matrixPtr: number, posPtr: number, negPtr: number, negScale: number, outPtr: number
  ): void;
  moodsift_multi_interest_max_sim(
    nCands: number, nLiked: number, dims: number, candPtr: number, likedPtr: number, likedWPtr: number, topK: number, outPtr: number
  ): void;
  moodsift_mmr_select(
    nItems: number, dims: number, scoresPtr: number, matrixPtr: number, lambda: number, selectK: number, outIdxPtr: number
  ): number;
}

const WORKER_IDLE_MS = 60_000;

let corePromise: Promise<CoreExports | null> | null = null;
let loadedCore: CoreExports | null = null;
let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextReqId = 1;
const pending = new Map<number, (data: Record<string, unknown>) => void>();

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTerminate(): void {
  clearIdleTimer();
  if (!worker || pending.size > 0) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pending.size === 0 && worker) {
      worker.terminate();
      worker = null;
    }
  }, WORKER_IDLE_MS);
}

/** Terminates the WASM batch worker immediately (safe to call when idle). */
export function terminateWasmWorker(): void {
  clearIdleTimer();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const resolve of pending.values()) resolve({ ok: false, error: 'worker-terminated' });
  pending.clear();
}

export function getLoadedCoreExports(): CoreExports | null {
  return loadedCore;
}

export async function initMoodsiftCore(): Promise<boolean> {
  if (loadedCore) return true;
  if (!corePromise) {
    corePromise = loadVerifiedWasm('/wasm/moodsift_core.wasm')
      .then((inst) => {
        if (!inst) return null;
        const ex = inst.instance.exports as unknown as Partial<CoreExports>;
        if (
          typeof ex.moodsift_abi_version !== 'function' ||
          ex.moodsift_abi_version() !== 5 ||
          typeof ex.moodsift_calibrate_match !== 'function' ||
          typeof ex.moodsift_bayesian_quality !== 'function' ||
          typeof ex.moodsift_cosine_batch !== 'function'
        ) {
          return null;
        }
        loadedCore = ex as CoreExports;
        return loadedCore;
      })
      .catch(() => null);
  }
  const resolved = await corePromise;
  // L-06: clear failed init so transient load errors can retry later.
  if (!resolved) corePromise = null;
  return resolved !== null;
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined' || typeof location === 'undefined') return null;
  clearIdleTimer();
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
          scheduleIdleTerminate();
        }
      });
      worker.addEventListener('error', () => {
        clearIdleTimer();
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
  return loadedCore ? loadedCore.moodsift_calibrate_match(rawScore) : calibrateMatchV2(rawScore);
}

export function bayesianQualityFast(voteAverage: number, voteCount: number): number {
  return loadedCore
    ? loadedCore.moodsift_bayesian_quality(voteAverage, voteCount)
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

/** Batch local fuzzy search via WASM Worker with instant TS fallback. */
export async function fuzzyMatchBatch(query: string, candidates: readonly string[]): Promise<number[]> {
  if (!query || candidates.length === 0) return candidates.map(() => 0);
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return candidates.map((c) => fuzzyMatchScoreTs(query, c));

      const id = nextReqId++;
      return new Promise<number[]>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(candidates.map((c) => fuzzyMatchScoreTs(query, c)));
        }, 1500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          if (data.ok && data.scores instanceof Uint32Array) {
            resolve([...data.scores]);
          } else {
            resolve(candidates.map((c) => fuzzyMatchScoreTs(query, c)));
          }
        });
        w.postMessage({ id, kind: 'fuzzy-batch', query, candidates: [...candidates] });
      });
    },
    { timeoutMs: 2500 }
  ).catch(() => candidates.map((c) => fuzzyMatchScoreTs(query, c)));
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
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return null;

      const id = nextReqId++;
      return new Promise<Float64Array | null>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(null);
        }, 2500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          if (data.ok && data.scores instanceof Float64Array) {
            resolve(data.scores);
          } else {
            resolve(null);
          }
        });
        w.postMessage({ id, kind: 'score-batch', ...payload });
      });
    },
    { timeoutMs: 3500 }
  ).catch(() => null);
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
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return cosineBatchTs(nItems, dims, matrix, query);

      const id = nextReqId++;
      return new Promise<Float64Array>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(cosineBatchTs(nItems, dims, matrix, query));
        }, 2500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          if (data.ok && data.scores instanceof Float64Array && data.scores.length === nItems) {
            resolve(data.scores);
          } else {
            resolve(cosineBatchTs(nItems, dims, matrix, query));
          }
        });
        w.postMessage({ id, kind: 'cosine-batch', nItems, dims, matrix, query });
      });
    },
    { timeoutMs: 3500 }
  ).catch(() => cosineBatchTs(nItems, dims, matrix, query));
}

async function runNormWasm(kind: 'zscore-batch' | 'rank-norm-batch', values: Float64Array): Promise<Float64Array> {
  const fallback = () => (kind === 'zscore-batch' ? zscoreBatchTs(values) : rankNormBatchTs(values));
  if (values.length === 0) return new Float64Array(0);
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return fallback();
      const id = nextReqId++;
      return new Promise<Float64Array>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(fallback());
        }, 2000);
        pending.set(id, (data) => {
          clearTimeout(timer);
          resolve(data.ok && data.values instanceof Float64Array && data.values.length === values.length ? data.values : fallback());
        });
        w.postMessage({ id, kind, values });
      });
    },
    { timeoutMs: 3000 }
  ).catch(fallback);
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
  const fallback = () => rocchioCentroidTs(nItems, dims, matrix, posWeights, negWeights, negScale);
  if (nItems <= 0 || dims <= 0) return new Float64Array(Math.max(0, dims));
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return fallback();
      const id = nextReqId++;
      return new Promise<Float64Array>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(fallback());
        }, 2500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          resolve(data.ok && data.centroid instanceof Float64Array && data.centroid.length === dims ? data.centroid : fallback());
        });
        w.postMessage({ id, kind: 'rocchio-centroid', nItems, dims, matrix, posWeights, negWeights, negScale });
      });
    },
    { timeoutMs: 3500 }
  ).catch(fallback);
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
  const fallback = () => multiInterestMaxSimTs(nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK);
  if (nCands <= 0 || nLiked <= 0 || dims <= 0 || topK <= 0) return new Float64Array(Math.max(0, nCands));
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return fallback();
      const id = nextReqId++;
      return new Promise<Float64Array>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(fallback());
        }, 2500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          resolve(data.ok && data.scores instanceof Float64Array && data.scores.length === nCands ? data.scores : fallback());
        });
        w.postMessage({ id, kind: 'multi-interest-max-sim', nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK });
      });
    },
    { timeoutMs: 3500 }
  ).catch(fallback);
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
  const fallback = () => mmrSelectTs(nItems, dims, scores, matrix, lambda, selectK);
  if (nItems <= 0 || dims <= 0 || selectK <= 0) return new Uint32Array(0);
  return defaultResourceGuard.run(
    'light',
    'wasm',
    async () => {
      const w = getWorker();
      if (!w) return fallback();
      const id = nextReqId++;
      return new Promise<Uint32Array>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          scheduleIdleTerminate();
          resolve(fallback());
        }, 2500);
        pending.set(id, (data) => {
          clearTimeout(timer);
          resolve(data.ok && data.indices instanceof Uint32Array ? data.indices : fallback());
        });
        w.postMessage({ id, kind: 'mmr-select', nItems, dims, scores, matrix, lambda, selectK });
      });
    },
    { timeoutMs: 3500 }
  ).catch(fallback);
}
