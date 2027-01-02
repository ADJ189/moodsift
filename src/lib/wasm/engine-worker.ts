// src/lib/wasm/engine-worker.ts
//
// Dedicated Web Worker hosting the verified `moodsift-core` WASM binary
// for off-main-thread batch scoring and local fuzzy matching.
// Falls back cleanly to TS on any instantiation/allocation/timeout failure.

import { createMoodsiftCoreAbi6Loader, type SharedCoreExports } from './verifiedWasm.ts';

const MAX_ALLOC_BYTES = 32 * 1024 * 1024;
const MAX_BATCH_ITEMS = 50_000;
const MAX_BATCH_DIMS = 512;
const MAX_CANDIDATES = 10_000;
const MAX_QUERY_BYTES = 512;
const MAX_CAND_BYTES = 2048;

const isPosSafeInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function inMemoryBounds(memory: WebAssembly.Memory, ptr: number, byteLen: number): boolean {
  return ptr > 0 && byteLen >= 0 && ptr + byteLen <= memory.buffer.byteLength;
}

function withWasmAllocs(
  core: WorkerCoreExports,
  msgId: number,
  sizes: readonly number[],
  fn: (ptrs: readonly number[]) => void
): void {
  const ptrs: number[] = [];
  try {
    for (const bytes of sizes) {
      const ptr = core.moodsift_alloc(bytes);
      if (!inMemoryBounds(core.memory, ptr, bytes)) {
        if (ptr) core.moodsift_free(ptr, bytes);
        self.postMessage({ id: msgId, ok: false, error: 'wasm-alloc-failed' });
        return;
      }
      ptrs.push(ptr);
    }
    fn(ptrs);
  } finally {
    for (let i = ptrs.length - 1; i >= 0; i--) {
      core.moodsift_free(ptrs[i]!, sizes[i]!);
    }
  }
}

function writeF64(core: WorkerCoreExports, ptr: number, data: Float64Array): void {
  new Float64Array(core.memory.buffer, ptr, data.length).set(data);
}

function runF64Batch(
  core: WorkerCoreExports,
  msgId: number,
  inputs: readonly Float64Array[],
  outLen: number,
  resultKey: 'scores' | 'values' | 'centroid',
  invoke: (ptrs: readonly number[]) => void
): void {
  const sizes = [...inputs.map((arr) => arr.byteLength), outLen * 8];
  withWasmAllocs(core, msgId, sizes, (ptrs) => {
    for (let i = 0; i < inputs.length; i++) {
      writeF64(core, ptrs[i]!, inputs[i]!);
    }
    invoke(ptrs);
    const out = new Float64Array(core.memory.buffer, ptrs[ptrs.length - 1]!, outLen).slice();
    workerScope.postMessage({ id: msgId, ok: true, [resultKey]: out }, [out.buffer]);
  });
}

interface WorkerCoreExports extends SharedCoreExports {
  moodsift_score_batch(
    nItems: number,
    dims: number,
    matrixPtr: number,
    sessionPtr: number,
    profilePtr: number,
    profileConf: number,
    qualityPtr: number,
    bonusPtr: number,
    outPtr: number
  ): void;
}

type WorkerRequest =
  | { id: number; kind: 'ping' }
  | {
      id: number;
      kind: 'score-batch';
      nItems: number;
      dims: number;
      matrix: Float64Array;
      session: Float64Array;
      profile: Float64Array;
      profileConf: number;
      quality: Float64Array;
      bonus: Float64Array;
    }
  | {
      id: number;
      kind: 'fuzzy-batch';
      query: string;
      candidates: string[];
    }
  | {
      id: number;
      kind: 'cosine-batch';
      nItems: number;
      dims: number;
      matrix: Float64Array;
      query: Float64Array;
    }
  | { id: number; kind: 'zscore-batch'; values: Float64Array }
  | { id: number; kind: 'rank-norm-batch'; values: Float64Array }
  | {
      id: number;
      kind: 'rocchio-centroid';
      nItems: number;
      dims: number;
      matrix: Float64Array;
      posWeights: Float64Array;
      negWeights: Float64Array;
      negScale: number;
    }
  | {
      id: number;
      kind: 'multi-interest-max-sim';
      nCands: number;
      nLiked: number;
      dims: number;
      candMatrix: Float64Array;
      likedMatrix: Float64Array;
      likedWeights: Float64Array;
      topK: number;
    }
  | {
      id: number;
      kind: 'mmr-select';
      nItems: number;
      dims: number;
      scores: Float64Array;
      matrix: Float64Array;
      lambda: number;
      selectK: number;
    }
  | {
      id: number;
      kind: 'score-v2-batch';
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
      weights: Float64Array;
    }
  | {
      id: number;
      kind: 'holdout-metrics';
      predScores: Float64Array;
      truthStars: Float64Array;
      k: number;
    };

const encoder = new TextEncoder();

const isValidMatrix = (nItems: unknown, dims: unknown, matrix: unknown): matrix is Float64Array => {
  if (!isPosSafeInt(nItems) || !isPosSafeInt(dims) || nItems > MAX_BATCH_ITEMS || dims > MAX_BATCH_DIMS) return false;
  if (!(matrix instanceof Float64Array)) return false;
  const len = nItems * dims;
  return Number.isSafeInteger(len) && matrix.length === len && len * 8 <= MAX_ALLOC_BYTES;
};

const REQUIRED_WORKER_FNS = [
  'moodsift_alloc',
  'moodsift_free',
  'moodsift_score_batch',
  'moodsift_cosine_batch',
  'moodsift_zscore_batch',
  'moodsift_rank_norm_batch',
  'moodsift_rocchio_centroid',
  'moodsift_multi_interest_max_sim',
  'moodsift_mmr_select',
  'moodsift_score_v2_batch',
  'moodsift_holdout_metrics',
  'moodsift_fuzzy_match',
] as const satisfies readonly (keyof WorkerCoreExports & string)[];

const coreLoader = createMoodsiftCoreAbi6Loader<WorkerCoreExports>(
  '/wasm/moodsift_core.wasm',
  REQUIRED_WORKER_FNS,
  true
);

function getCore(): Promise<WorkerCoreExports | null> {
  return coreLoader.load();
}

const workerScope = self as unknown as {
  location?: { origin?: string };
  DedicatedWorkerGlobalScope?: abstract new (...args: never[]) => unknown;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const expectedOrigin = workerScope.location?.origin;
  const inDedicatedWorker =
    typeof workerScope.DedicatedWorkerGlobalScope === 'function' &&
    workerScope instanceof workerScope.DedicatedWorkerGlobalScope;
  // HTML Living Standard: dedicated workers receive event.origin === '' from their
  // owning same-origin page; reject any mismatched origin and only permit '' in a
  // DedicatedWorkerGlobalScope (never in a Window).
  if (event.origin !== expectedOrigin && !(inDedicatedWorker && event.origin === '')) {
    return;
  }

  const msg = event.data;
  if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') {
    return;
  }
  void (async () => {
    const core = await getCore();
    if (!core) {
      self.postMessage({ id: msg.id, ok: false, error: 'wasm-unavailable' });
      return;
    }

    if (msg.kind === 'ping') {
      self.postMessage({ id: msg.id, ok: true, abi: core.moodsift_abi_version() });
      return;
    }

    if (msg.kind === 'score-batch') {
      const { nItems, dims, matrix, session, profile, profileConf, quality, bonus } = msg;
      if (
        !isValidMatrix(nItems, dims, matrix) ||
        !(session instanceof Float64Array) ||
        !(profile instanceof Float64Array) ||
        !(quality instanceof Float64Array) ||
        !(bonus instanceof Float64Array) ||
        typeof profileConf !== 'number' ||
        !Number.isFinite(profileConf) ||
        session.length !== dims ||
        profile.length !== dims ||
        quality.length !== nItems ||
        bonus.length !== nItems
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-score-payload' });
        return;
      }
      runF64Batch(
        core,
        msg.id,
        [matrix, session, profile, quality, bonus],
        nItems,
        'scores',
        ([matrixPtr, sessionPtr, profilePtr, qualityPtr, bonusPtr, outPtr]) => {
          core.moodsift_score_batch(nItems, dims, matrixPtr!, sessionPtr!, profilePtr!, profileConf, qualityPtr!, bonusPtr!, outPtr!);
        }
      );
      return;
    }

    if (msg.kind === 'cosine-batch') {
      const { nItems, dims, matrix, query } = msg;
      if (!isValidMatrix(nItems, dims, matrix) || !(query instanceof Float64Array) || query.length !== dims) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-cosine-payload' });
        return;
      }
      runF64Batch(core, msg.id, [matrix, query], nItems, 'scores', ([matrixPtr, queryPtr, outPtr]) => {
        core.moodsift_cosine_batch(nItems, dims, matrixPtr!, queryPtr!, outPtr!);
      });
      return;
    }

    if (msg.kind === 'zscore-batch' || msg.kind === 'rank-norm-batch') {
      const { values } = msg;
      if (!(values instanceof Float64Array) || values.length === 0 || values.length > MAX_BATCH_ITEMS) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-norm-payload' });
        return;
      }
      runF64Batch(core, msg.id, [values], values.length, 'values', ([vp, op]) => {
        if (msg.kind === 'zscore-batch') core.moodsift_zscore_batch(values.length, vp!, op!);
        else core.moodsift_rank_norm_batch(values.length, vp!, op!);
      });
      return;
    }

    if (msg.kind === 'rocchio-centroid') {
      const { nItems, dims, matrix, posWeights, negWeights, negScale } = msg;
      if (
        !isValidMatrix(nItems, dims, matrix) ||
        !(posWeights instanceof Float64Array) || !(negWeights instanceof Float64Array) ||
        posWeights.length !== nItems || negWeights.length !== nItems ||
        typeof negScale !== 'number' || !Number.isFinite(negScale)
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-rocchio-payload' });
        return;
      }
      runF64Batch(core, msg.id, [matrix, posWeights, negWeights], dims, 'centroid', ([mp, pp, np, op]) => {
        core.moodsift_rocchio_centroid(nItems, dims, mp!, pp!, np!, negScale, op!);
      });
      return;
    }

    if (msg.kind === 'multi-interest-max-sim') {
      const { nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK } = msg;
      if (
        !isValidMatrix(nCands, dims, candMatrix) || !isValidMatrix(nLiked, dims, likedMatrix) ||
        !isPosSafeInt(topK) || !(likedWeights instanceof Float64Array) || likedWeights.length !== nLiked
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-mi-payload' });
        return;
      }
      runF64Batch(core, msg.id, [candMatrix, likedMatrix, likedWeights], nCands, 'scores', ([cp, lp, lwp, op]) => {
        core.moodsift_multi_interest_max_sim(nCands, nLiked, dims, cp!, lp!, lwp!, topK, op!);
      });
      return;
    }

    if (msg.kind === 'mmr-select') {
      const { nItems, dims, scores, matrix, lambda, selectK } = msg;
      if (
        !isValidMatrix(nItems, dims, matrix) || !isPosSafeInt(selectK) || selectK > nItems ||
        !(scores instanceof Float64Array) || scores.length !== nItems ||
        typeof lambda !== 'number' || !Number.isFinite(lambda)
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-mmr-payload' });
        return;
      }
      withWasmAllocs(core, msg.id, [nItems * dims * 8, nItems * 8, selectK * 4], ([mp, sp, op]) => {
        writeF64(core, mp!, matrix);
        writeF64(core, sp!, scores);
        const count = core.moodsift_mmr_select(nItems, dims, sp!, mp!, lambda, selectK, op!);
        const indices = new Uint32Array(core.memory.buffer, op!, count).slice();
        workerScope.postMessage({ id: msg.id, ok: true, indices }, [indices.buffer]);
      });
      return;
    }

    if (msg.kind === 'score-v2-batch') {
      const {
        nItems, dims, matrix, session, profile, quality, keywordSim,
        directorHit, actorHit, decadeNorm, runtimeNorm, popularityNorm, bonus, weights,
      } = msg;
      if (
        !isValidMatrix(nItems, dims, matrix) ||
        !(session instanceof Float64Array) || session.length !== dims ||
        !(profile instanceof Float64Array) || profile.length !== dims ||
        !(quality instanceof Float64Array) || quality.length !== nItems ||
        !(keywordSim instanceof Float64Array) || keywordSim.length !== nItems ||
        !(directorHit instanceof Float64Array) || directorHit.length !== nItems ||
        !(actorHit instanceof Float64Array) || actorHit.length !== nItems ||
        !(decadeNorm instanceof Float64Array) || decadeNorm.length !== nItems ||
        !(runtimeNorm instanceof Float64Array) || runtimeNorm.length !== nItems ||
        !(popularityNorm instanceof Float64Array) || popularityNorm.length !== nItems ||
        !(bonus instanceof Float64Array) || bonus.length !== nItems ||
        !(weights instanceof Float64Array) || weights.length !== 7
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-score-v2-payload' });
        return;
      }
      runF64Batch(
        core,
        msg.id,
        [matrix, session, profile, quality, keywordSim, directorHit, actorHit, decadeNorm, runtimeNorm, popularityNorm, bonus, weights],
        nItems,
        'scores',
        (ptrs) => {
          core.moodsift_score_v2_batch(
            nItems, dims,
            ptrs[0]!, ptrs[1]!, ptrs[2]!, ptrs[3]!, ptrs[4]!, ptrs[5]!,
            ptrs[6]!, ptrs[7]!, ptrs[8]!, ptrs[9]!, ptrs[10]!, ptrs[11]!,
            ptrs[12]!
          );
        }
      );
      return;
    }

    if (msg.kind === 'holdout-metrics') {
      const { predScores, truthStars, k } = msg;
      if (
        !(predScores instanceof Float64Array) || !(truthStars instanceof Float64Array) ||
        predScores.length === 0 || predScores.length > MAX_BATCH_ITEMS ||
        truthStars.length !== predScores.length ||
        !isPosSafeInt(k)
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-holdout-payload' });
        return;
      }
      const n = predScores.length;
      withWasmAllocs(core, msg.id, [n * 8, n * 8, 3 * 8], ([pp, tp, op]) => {
        writeF64(core, pp!, predScores);
        writeF64(core, tp!, truthStars);
        core.moodsift_holdout_metrics(n, pp!, tp!, k, op!);
        const metrics = new Float64Array(core.memory.buffer, op!, 3).slice();
        workerScope.postMessage({ id: msg.id, ok: true, metrics }, [metrics.buffer]);
      });
      return;
    }

    if (msg.kind === 'fuzzy-batch') {
      if (typeof msg.query !== 'string' || !Array.isArray(msg.candidates) || msg.candidates.length > MAX_CANDIDATES) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-fuzzy-payload' });
        return;
      }
      const qBytes = encoder.encode(msg.query.slice(0, MAX_QUERY_BYTES));
      const qPtr = core.moodsift_alloc(qBytes.byteLength);
      if (!inMemoryBounds(core.memory, qPtr, qBytes.byteLength)) {
        if (qPtr) core.moodsift_free(qPtr, qBytes.byteLength);
        self.postMessage({ id: msg.id, ok: false, error: 'wasm-alloc-failed' });
        return;
      }
      const scores = new Uint32Array(msg.candidates.length);
      try {
        new Uint8Array(core.memory.buffer, qPtr, qBytes.byteLength).set(qBytes);
        for (let i = 0; i < msg.candidates.length; i++) {
          const raw = typeof msg.candidates[i] === 'string' ? msg.candidates[i] : '';
          const cBytes = encoder.encode(raw.slice(0, MAX_CAND_BYTES));
          const cPtr = core.moodsift_alloc(cBytes.byteLength);
          if (!inMemoryBounds(core.memory, cPtr, cBytes.byteLength)) {
            if (cPtr) core.moodsift_free(cPtr, cBytes.byteLength);
            continue;
          }
          try {
            new Uint8Array(core.memory.buffer, cPtr, cBytes.byteLength).set(cBytes);
            scores[i] = core.moodsift_fuzzy_match(qPtr, qBytes.byteLength, cPtr, cBytes.byteLength);
          } finally {
            core.moodsift_free(cPtr, cBytes.byteLength);
          }
        }
        workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
      } finally {
        core.moodsift_free(qPtr, qBytes.byteLength);
      }
    }
  })().catch(() => {
    self.postMessage({ id: msg.id, ok: false, error: 'worker-exception' });
  });
});
