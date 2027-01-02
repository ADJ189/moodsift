// src/lib/wasm/verifiedWasm.ts
//
// Integrity-verified loader for self-hosted Moodsift WASM binaries
// (adapted from CompressZ's verifiedWasm.ts).
// Validates WebAssembly magic/version header and SHA-256 allowlist digest
// before calling `WebAssembly.instantiate`.

import { sha256Hex } from '../sha256.ts';
import { WASM_SHA256, type TrustedWasmUrl } from './wasmChecksums.ts';

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00] as const;

export function hasValidWasmHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== WASM_MAGIC[i]) return false;
  }
  return true;
}

export function verifyWasmBytes(url: TrustedWasmUrl, bytes: Uint8Array): boolean {
  if (!hasValidWasmHeader(bytes)) return false;
  const expected = WASM_SHA256[url];
  if (!expected || expected.length !== 64) return false;
  return sha256Hex(bytes) === expected;
}

export async function loadVerifiedWasm(
  url: TrustedWasmUrl,
  fetchImpl: typeof fetch = fetch
): Promise<WebAssembly.WebAssemblyInstantiatedSource | null> {
  try {
    const res = await fetchImpl(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!verifyWasmBytes(url, bytes)) return null;
    return await WebAssembly.instantiate(bytes, {});
  } catch {
    return null;
  }
}

export interface SharedCoreExports {
  memory: WebAssembly.Memory;
  moodsift_abi_version(): number;
  moodsift_alloc(len: number): number;
  moodsift_free(ptr: number, len: number): void;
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
  moodsift_score_v2_batch(
    nItems: number,
    dims: number,
    matrixPtr: number,
    sessionPtr: number,
    profilePtr: number,
    qualityPtr: number,
    keywordSimPtr: number,
    directorHitPtr: number,
    actorHitPtr: number,
    decadeNormPtr: number,
    runtimeNormPtr: number,
    popularityNormPtr: number,
    bonusPtr: number,
    weightsPtr: number,
    outPtr: number
  ): void;
  moodsift_holdout_metrics(
    n: number, predScoresPtr: number, truthStarsPtr: number, k: number, outPtr: number
  ): void;
}

export const MOODSIFT_WASM_ABI_VERSION = 6;

export async function loadMoodsiftCoreAbi6<T extends { moodsift_abi_version(): number }>(
  url: TrustedWasmUrl,
  requiredFns: readonly (keyof T & string)[],
  requireMemory = false
): Promise<T | null> {
  const inst = await loadVerifiedWasm(url);
  if (!inst) return null;
  const ex = inst.instance.exports as Record<string, unknown>;
  if (requireMemory && !(ex.memory instanceof WebAssembly.Memory)) return null;
  if (
    typeof ex.moodsift_abi_version !== 'function' ||
    (ex.moodsift_abi_version as () => number)() !== MOODSIFT_WASM_ABI_VERSION
  ) {
    return null;
  }
  for (const name of requiredFns) {
    if (typeof ex[name] !== 'function') return null;
  }
  return ex as unknown as T;
}

export interface CachedWasmLoader<T> {
  load(): Promise<T | null>;
  getLoaded(): T | null;
}

/** Cached, retry-on-failure ABI v6 loader (clears failed promises so transient errors can retry, L-06). */
export function createMoodsiftCoreAbi6Loader<T extends { moodsift_abi_version(): number }>(
  url: TrustedWasmUrl,
  requiredFns: readonly (keyof T & string)[],
  requireMemory = false
): CachedWasmLoader<T> {
  let promise: Promise<T | null> | null = null;
  let loaded: T | null = null;

  return {
    getLoaded: () => loaded,
    async load(): Promise<T | null> {
      if (loaded) return loaded;
      if (!promise) {
        promise = loadMoodsiftCoreAbi6<T>(url, requiredFns, requireMemory)
          .then((ex) => {
            if (ex) loaded = ex;
            return ex;
          })
          .catch(() => null);
      }
      const resolved = await promise;
      if (!resolved) promise = null;
      return resolved;
    },
  };
}
