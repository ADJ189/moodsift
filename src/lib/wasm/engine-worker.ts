// src/lib/wasm/engine-worker.ts
//
// Dedicated Web Worker hosting the verified `moodsift-core` WASM binary
// for off-main-thread batch scoring and local fuzzy matching.
// Falls back cleanly to TS on any instantiation/allocation/timeout failure.

import { supportsWasmSimd } from '../browser-profile.ts';
import { loadVerifiedWasm } from './verifiedWasm.ts';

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
    };

let corePromise: Promise<WorkerCoreExports | null> | null = null;
const encoder = new TextEncoder();

async function getCore(): Promise<WorkerCoreExports | null> {
  if (!corePromise) {
    const url = supportsWasmSimd() ? '/wasm/moodsift_core_simd.wasm' : '/wasm/moodsift_core.wasm';
    corePromise = loadVerifiedWasm(url).then((inst) => {
      if (!inst) return null;
      const ex = inst.instance.exports as unknown as Partial<WorkerCoreExports>;
      if (
        !(ex.memory instanceof WebAssembly.Memory) ||
        typeof ex.moodsift_abi_version !== 'function' ||
        ex.moodsift_abi_version() !== 3 ||
        typeof ex.moodsift_alloc !== 'function' ||
        typeof ex.moodsift_free !== 'function' ||
        typeof ex.moodsift_score_batch !== 'function' ||
        typeof ex.moodsift_fuzzy_match !== 'function'
      ) {
        return null;
      }
      return ex as WorkerCoreExports;
    });
  }
  return corePromise;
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
      const matrixBytes = matrix.byteLength;
      const vecBytes = dims * 8;
      const itemBytes = nItems * 8;

      const matrixPtr = core.moodsift_alloc(matrixBytes);
      const sessionPtr = core.moodsift_alloc(vecBytes);
      const profilePtr = core.moodsift_alloc(vecBytes);
      const qualityPtr = core.moodsift_alloc(itemBytes);
      const bonusPtr = core.moodsift_alloc(itemBytes);
      const outPtr = core.moodsift_alloc(itemBytes);

      try {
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
        core.moodsift_free(outPtr, itemBytes);
        core.moodsift_free(bonusPtr, itemBytes);
        core.moodsift_free(qualityPtr, itemBytes);
        core.moodsift_free(profilePtr, vecBytes);
        core.moodsift_free(sessionPtr, vecBytes);
        core.moodsift_free(matrixPtr, matrixBytes);
      }
      return;
    }

    if (msg.kind === 'fuzzy-batch') {
      const qBytes = encoder.encode(msg.query);
      const qPtr = core.moodsift_alloc(qBytes.byteLength);
      const scores = new Uint32Array(msg.candidates.length);
      try {
        new Uint8Array(core.memory.buffer, qPtr, qBytes.byteLength).set(qBytes);
        for (let i = 0; i < msg.candidates.length; i++) {
          const cBytes = encoder.encode(msg.candidates[i] ?? '');
          const cPtr = core.moodsift_alloc(cBytes.byteLength);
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
