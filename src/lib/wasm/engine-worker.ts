// src/lib/wasm/engine-worker.ts
//
// Dedicated Web Worker hosting the verified `moodsift-core` WASM binary
// for off-main-thread batch scoring and local fuzzy matching.
// Falls back cleanly to TS on any instantiation/allocation/timeout failure.

import { loadVerifiedWasm } from './verifiedWasm.ts';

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

interface WorkerCoreExports {
  memory: WebAssembly.Memory;
  moodsift_abi_version(): number;
  moodsift_alloc(len: number): number;
  moodsift_free(ptr: number, len: number): void;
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
    };

let corePromise: Promise<WorkerCoreExports | null> | null = null;
const encoder = new TextEncoder();

async function getCore(): Promise<WorkerCoreExports | null> {
  if (!corePromise) {
    corePromise = loadVerifiedWasm('/wasm/moodsift_core.wasm')
      .then((inst) => {
        if (!inst) return null;
        const ex = inst.instance.exports as unknown as Partial<WorkerCoreExports>;
        if (
          !(ex.memory instanceof WebAssembly.Memory) ||
          typeof ex.moodsift_abi_version !== 'function' ||
          ex.moodsift_abi_version() !== 5 ||
          typeof ex.moodsift_alloc !== 'function' ||
          typeof ex.moodsift_free !== 'function' ||
          typeof ex.moodsift_score_batch !== 'function' ||
          typeof ex.moodsift_cosine_batch !== 'function' ||
          typeof ex.moodsift_zscore_batch !== 'function' ||
          typeof ex.moodsift_rank_norm_batch !== 'function' ||
          typeof ex.moodsift_rocchio_centroid !== 'function' ||
          typeof ex.moodsift_multi_interest_max_sim !== 'function' ||
          typeof ex.moodsift_mmr_select !== 'function' ||
          typeof ex.moodsift_fuzzy_match !== 'function'
        ) {
          return null;
        }
        return ex as WorkerCoreExports;
      })
      .catch(() => null);
  }
  const resolved = await corePromise;
  // L-06: clear failed init so transient network/load errors can retry later.
  if (!resolved) corePromise = null;
  return resolved;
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
        !isPosSafeInt(nItems) ||
        !isPosSafeInt(dims) ||
        nItems > MAX_BATCH_ITEMS ||
        dims > MAX_BATCH_DIMS ||
        !(matrix instanceof Float64Array) ||
        !(session instanceof Float64Array) ||
        !(profile instanceof Float64Array) ||
        !(quality instanceof Float64Array) ||
        !(bonus instanceof Float64Array) ||
        typeof profileConf !== 'number' ||
        !Number.isFinite(profileConf)
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-score-payload' });
        return;
      }
      const expectedMatrixLen = nItems * dims;
      if (
        !Number.isSafeInteger(expectedMatrixLen) ||
        matrix.length !== expectedMatrixLen ||
        session.length !== dims ||
        profile.length !== dims ||
        quality.length !== nItems ||
        bonus.length !== nItems
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'score-length-mismatch' });
        return;
      }
      const matrixBytes = expectedMatrixLen * 8;
      const vecBytes = dims * 8;
      const itemBytes = nItems * 8;
      if (matrixBytes > MAX_ALLOC_BYTES || vecBytes > MAX_ALLOC_BYTES || itemBytes > MAX_ALLOC_BYTES) {
        self.postMessage({ id: msg.id, ok: false, error: 'score-payload-too-large' });
        return;
      }

      withWasmAllocs(
        core,
        msg.id,
        [matrixBytes, vecBytes, vecBytes, itemBytes, itemBytes, itemBytes],
        ([matrixPtr, sessionPtr, profilePtr, qualityPtr, bonusPtr, outPtr]) => {
          writeF64(core, matrixPtr!, matrix);
          writeF64(core, sessionPtr!, session);
          writeF64(core, profilePtr!, profile);
          writeF64(core, qualityPtr!, quality);
          writeF64(core, bonusPtr!, bonus);
          core.moodsift_score_batch(nItems, dims, matrixPtr!, sessionPtr!, profilePtr!, profileConf, qualityPtr!, bonusPtr!, outPtr!);
          const scores = new Float64Array(core.memory.buffer, outPtr!, nItems).slice();
          workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
        }
      );
      return;
    }

    if (msg.kind === 'cosine-batch') {
      const { nItems, dims, matrix, query } = msg;
      if (
        !isPosSafeInt(nItems) ||
        !isPosSafeInt(dims) ||
        nItems > MAX_BATCH_ITEMS ||
        dims > MAX_BATCH_DIMS ||
        !(matrix instanceof Float64Array) ||
        !(query instanceof Float64Array)
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-cosine-payload' });
        return;
      }
      const expectedMatrixLen = nItems * dims;
      if (
        !Number.isSafeInteger(expectedMatrixLen) ||
        matrix.length !== expectedMatrixLen ||
        query.length !== dims
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'cosine-length-mismatch' });
        return;
      }
      const matrixBytes = expectedMatrixLen * 8;
      const vecBytes = dims * 8;
      const itemBytes = nItems * 8;
      if (matrixBytes > MAX_ALLOC_BYTES || vecBytes > MAX_ALLOC_BYTES || itemBytes > MAX_ALLOC_BYTES) {
        self.postMessage({ id: msg.id, ok: false, error: 'cosine-payload-too-large' });
        return;
      }

      withWasmAllocs(core, msg.id, [matrixBytes, vecBytes, itemBytes], ([matrixPtr, queryPtr, outPtr]) => {
        writeF64(core, matrixPtr!, matrix);
        writeF64(core, queryPtr!, query);
        core.moodsift_cosine_batch(nItems, dims, matrixPtr!, queryPtr!, outPtr!);
        const scores = new Float64Array(core.memory.buffer, outPtr!, nItems).slice();
        workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
      });
      return;
    }

    if (msg.kind === 'zscore-batch' || msg.kind === 'rank-norm-batch') {
      const { values } = msg;
      if (!(values instanceof Float64Array) || values.length === 0 || values.length > MAX_BATCH_ITEMS) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-norm-payload' });
        return;
      }
      const bytes = values.length * 8;
      withWasmAllocs(core, msg.id, [bytes, bytes], ([vp, op]) => {
        writeF64(core, vp!, values);
        if (msg.kind === 'zscore-batch') core.moodsift_zscore_batch(values.length, vp!, op!);
        else core.moodsift_rank_norm_batch(values.length, vp!, op!);
        const out = new Float64Array(core.memory.buffer, op!, values.length).slice();
        workerScope.postMessage({ id: msg.id, ok: true, values: out }, [out.buffer]);
      });
      return;
    }

    if (msg.kind === 'rocchio-centroid') {
      const { nItems, dims, matrix, posWeights, negWeights, negScale } = msg;
      const mLen = nItems * dims;
      if (
        !isPosSafeInt(nItems) || !isPosSafeInt(dims) || nItems > MAX_BATCH_ITEMS || dims > MAX_BATCH_DIMS ||
        !(matrix instanceof Float64Array) || !(posWeights instanceof Float64Array) || !(negWeights instanceof Float64Array) ||
        !Number.isSafeInteger(mLen) || matrix.length !== mLen || posWeights.length !== nItems || negWeights.length !== nItems ||
        typeof negScale !== 'number' || !Number.isFinite(negScale) || mLen * 8 > MAX_ALLOC_BYTES
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-rocchio-payload' });
        return;
      }
      const iB = nItems * 8;
      withWasmAllocs(core, msg.id, [mLen * 8, iB, iB, dims * 8], ([mp, pp, np, op]) => {
        writeF64(core, mp!, matrix);
        writeF64(core, pp!, posWeights);
        writeF64(core, np!, negWeights);
        core.moodsift_rocchio_centroid(nItems, dims, mp!, pp!, np!, negScale, op!);
        const centroid = new Float64Array(core.memory.buffer, op!, dims).slice();
        workerScope.postMessage({ id: msg.id, ok: true, centroid }, [centroid.buffer]);
      });
      return;
    }

    if (msg.kind === 'multi-interest-max-sim') {
      const { nCands, nLiked, dims, candMatrix, likedMatrix, likedWeights, topK } = msg;
      const cLen = nCands * dims;
      const lLen = nLiked * dims;
      if (
        !isPosSafeInt(nCands) || !isPosSafeInt(nLiked) || !isPosSafeInt(dims) || !isPosSafeInt(topK) ||
        nCands > MAX_BATCH_ITEMS || nLiked > MAX_BATCH_ITEMS || dims > MAX_BATCH_DIMS ||
        !(candMatrix instanceof Float64Array) || !(likedMatrix instanceof Float64Array) || !(likedWeights instanceof Float64Array) ||
        !Number.isSafeInteger(cLen) || !Number.isSafeInteger(lLen) ||
        candMatrix.length !== cLen || likedMatrix.length !== lLen || likedWeights.length !== nLiked ||
        cLen * 8 > MAX_ALLOC_BYTES || lLen * 8 > MAX_ALLOC_BYTES
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-mi-payload' });
        return;
      }
      withWasmAllocs(core, msg.id, [cLen * 8, lLen * 8, nLiked * 8, nCands * 8], ([cp, lp, lwp, op]) => {
        writeF64(core, cp!, candMatrix);
        writeF64(core, lp!, likedMatrix);
        writeF64(core, lwp!, likedWeights);
        core.moodsift_multi_interest_max_sim(nCands, nLiked, dims, cp!, lp!, lwp!, topK, op!);
        const scores = new Float64Array(core.memory.buffer, op!, nCands).slice();
        workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
      });
      return;
    }

    if (msg.kind === 'mmr-select') {
      const { nItems, dims, scores, matrix, lambda, selectK } = msg;
      const mLen = nItems * dims;
      if (
        !isPosSafeInt(nItems) || !isPosSafeInt(dims) || !isPosSafeInt(selectK) ||
        nItems > MAX_BATCH_ITEMS || dims > MAX_BATCH_DIMS || selectK > nItems ||
        !(scores instanceof Float64Array) || !(matrix instanceof Float64Array) ||
        !Number.isSafeInteger(mLen) || scores.length !== nItems || matrix.length !== mLen ||
        typeof lambda !== 'number' || !Number.isFinite(lambda) || mLen * 8 > MAX_ALLOC_BYTES
      ) {
        self.postMessage({ id: msg.id, ok: false, error: 'invalid-mmr-payload' });
        return;
      }
      withWasmAllocs(core, msg.id, [mLen * 8, nItems * 8, selectK * 4], ([mp, sp, op]) => {
        writeF64(core, mp!, matrix);
        writeF64(core, sp!, scores);
        const count = core.moodsift_mmr_select(nItems, dims, sp!, mp!, lambda, selectK, op!);
        const indices = new Uint32Array(core.memory.buffer, op!, count).slice();
        workerScope.postMessage({ id: msg.id, ok: true, indices }, [indices.buffer]);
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
