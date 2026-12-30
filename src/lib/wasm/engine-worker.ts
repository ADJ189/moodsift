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
          ex.moodsift_abi_version() !== 4 ||
          typeof ex.moodsift_alloc !== 'function' ||
          typeof ex.moodsift_free !== 'function' ||
          typeof ex.moodsift_score_batch !== 'function' ||
          typeof ex.moodsift_cosine_batch !== 'function' ||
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

      let matrixPtr = 0;
      let sessionPtr = 0;
      let profilePtr = 0;
      let qualityPtr = 0;
      let bonusPtr = 0;
      let outPtr = 0;

      try {
        matrixPtr = core.moodsift_alloc(matrixBytes);
        sessionPtr = core.moodsift_alloc(vecBytes);
        profilePtr = core.moodsift_alloc(vecBytes);
        qualityPtr = core.moodsift_alloc(itemBytes);
        bonusPtr = core.moodsift_alloc(itemBytes);
        outPtr = core.moodsift_alloc(itemBytes);

        if (
          !inMemoryBounds(core.memory, matrixPtr, matrixBytes) ||
          !inMemoryBounds(core.memory, sessionPtr, vecBytes) ||
          !inMemoryBounds(core.memory, profilePtr, vecBytes) ||
          !inMemoryBounds(core.memory, qualityPtr, itemBytes) ||
          !inMemoryBounds(core.memory, bonusPtr, itemBytes) ||
          !inMemoryBounds(core.memory, outPtr, itemBytes)
        ) {
          self.postMessage({ id: msg.id, ok: false, error: 'wasm-alloc-failed' });
          return;
        }

        new Float64Array(core.memory.buffer, matrixPtr, matrix.length).set(matrix);
        new Float64Array(core.memory.buffer, sessionPtr, session.length).set(session);
        new Float64Array(core.memory.buffer, profilePtr, profile.length).set(profile);
        new Float64Array(core.memory.buffer, qualityPtr, quality.length).set(quality);
        new Float64Array(core.memory.buffer, bonusPtr, bonus.length).set(bonus);

        core.moodsift_score_batch(
          nItems,
          dims,
          matrixPtr,
          sessionPtr,
          profilePtr,
          profileConf,
          qualityPtr,
          bonusPtr,
          outPtr
        );

        const scores = new Float64Array(core.memory.buffer, outPtr, nItems).slice();
        workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
      } finally {
        if (outPtr) core.moodsift_free(outPtr, itemBytes);
        if (bonusPtr) core.moodsift_free(bonusPtr, itemBytes);
        if (qualityPtr) core.moodsift_free(qualityPtr, itemBytes);
        if (profilePtr) core.moodsift_free(profilePtr, vecBytes);
        if (sessionPtr) core.moodsift_free(sessionPtr, vecBytes);
        if (matrixPtr) core.moodsift_free(matrixPtr, matrixBytes);
      }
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

      let matrixPtr = 0;
      let queryPtr = 0;
      let outPtr = 0;
      try {
        matrixPtr = core.moodsift_alloc(matrixBytes);
        queryPtr = core.moodsift_alloc(vecBytes);
        outPtr = core.moodsift_alloc(itemBytes);
        if (
          !inMemoryBounds(core.memory, matrixPtr, matrixBytes) ||
          !inMemoryBounds(core.memory, queryPtr, vecBytes) ||
          !inMemoryBounds(core.memory, outPtr, itemBytes)
        ) {
          self.postMessage({ id: msg.id, ok: false, error: 'wasm-alloc-failed' });
          return;
        }
        new Float64Array(core.memory.buffer, matrixPtr, matrix.length).set(matrix);
        new Float64Array(core.memory.buffer, queryPtr, query.length).set(query);
        core.moodsift_cosine_batch(nItems, dims, matrixPtr, queryPtr, outPtr);
        const scores = new Float64Array(core.memory.buffer, outPtr, nItems).slice();
        workerScope.postMessage({ id: msg.id, ok: true, scores }, [scores.buffer]);
      } finally {
        if (outPtr) core.moodsift_free(outPtr, itemBytes);
        if (queryPtr) core.moodsift_free(queryPtr, vecBytes);
        if (matrixPtr) core.moodsift_free(matrixPtr, matrixBytes);
      }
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
