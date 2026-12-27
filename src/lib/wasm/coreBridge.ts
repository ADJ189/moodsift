// src/lib/wasm/coreBridge.ts
//
// Lazy, fail-safe bridge to `moodsift-core` WASM with seamless TS fallback.
// Selects `+simd128` variant via `browser-profile.ts`'s zero-network probe.

import { supportsWasmSimd } from '../browser-profile.ts';
import { bayesianQuality } from '../taste/features.ts';
import { calibrateMatchV2 } from '../taste/reference-v2.ts';
import { loadVerifiedWasm } from './verifiedWasm.ts';

interface CoreExports {
  moodsift_abi_version(): number;
  moodsift_calibrate_match(rawScore: number): number;
  moodsift_bayesian_quality(voteAverage: number, voteCount: number): number;
}

let corePromise: Promise<CoreExports | null> | null = null;
let loadedCore: CoreExports | null = null;

export function getLoadedCoreExports(): CoreExports | null {
  return loadedCore;
}

export async function initMoodsiftCore(): Promise<boolean> {
  if (loadedCore) return true;
  if (!corePromise) {
    const url = supportsWasmSimd() ? '/wasm/moodsift_core_simd.wasm' : '/wasm/moodsift_core.wasm';
    corePromise = loadVerifiedWasm(url).then((inst) => {
      if (!inst) return null;
      const ex = inst.instance.exports as unknown as Partial<CoreExports>;
      if (
        typeof ex.moodsift_abi_version !== 'function' ||
        ex.moodsift_abi_version() !== 2 ||
        typeof ex.moodsift_calibrate_match !== 'function' ||
        typeof ex.moodsift_bayesian_quality !== 'function'
      ) {
        return null;
      }
      loadedCore = ex as CoreExports;
      return loadedCore;
    });
  }
  return (await corePromise) !== null;
}

export function calibrateMatchFast(rawScore: number): number {
  return loadedCore ? loadedCore.moodsift_calibrate_match(rawScore) : calibrateMatchV2(rawScore);
}

export function bayesianQualityFast(voteAverage: number, voteCount: number): number {
  return loadedCore
    ? loadedCore.moodsift_bayesian_quality(voteAverage, voteCount)
    : bayesianQuality(voteAverage, voteCount);
}
