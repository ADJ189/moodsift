// src/lib/ai-worker.ts
//
// Runs the on-device explanation writer in a dedicated Worker so a slow
// download or decode never freezes the UI. This file only WIRES the real
// environment (CDN import, navigator, Cache API, fetch) into the engine in
// ai-engine.ts, which holds the decision logic and is unit-tested with fakes.
//
// This file intentionally uses `any` casts around postMessage/onmessage and
// the CDN module: the project's tsconfig only loads the "DOM" lib (not
// "webworker"), and the library is loaded from a CDN at runtime rather than
// being an npm dependency (see llm.ts for why).
//
// Note on `wasmPaths`: transformers.js sets it (to the version-correct
// onnxruntime-web build on jsDelivr). The engine never invents a path; it only
// probes the library's own default and, when that host is unreachable, swaps
// in the same version's files from a mirror (see ensureWasmHost).

import { createEngine, RuntimeImportError, type InMsg, type RuntimeModule } from './ai-engine.ts';
import manifest from '../data/ai-manifest.json' with { type: 'json' };
import runtimeManifest from '../data/ai-runtime-manifest.json' with { type: 'json' };
import { importVerifiedRuntime, type RuntimeManifestShape } from './ai-runtime-integrity.ts';
import type { ManifestFileShape } from './ai-integrity';
import type { ResourceSnapshot } from './ai-policy';

/** Pinned runtime version matching src/data/ai-runtime-manifest.json. */
export const TRANSFORMERS_VERSION = runtimeManifest.transformers.version;

export type DeviceNavigator = {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  userAgent?: string;
  userAgentData?: { mobile?: boolean };
  gpu?: { requestAdapter(): Promise<{ features: { has(feature: string): boolean } } | null> };
};

/** Collects device estimates, treating coarsePointer as a mobile hint and
 * requiring shader-f16 for a usable GPU. Adapter errors yield webgpuAdapter=false;
 * unknown memory stays undefined and unavailable core counts default to four. */
export async function detectDevice(
  nav?: DeviceNavigator,
  crossOriginIsolated = false,
  coarsePointer = false,
): Promise<ResourceSnapshot & { webgpuApi: boolean }> {
  const mem = typeof nav?.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : undefined;
  const cores = typeof nav?.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 ? Math.floor(nav.hardwareConcurrency) : 4;
  const mobile = nav?.userAgentData?.mobile === true || coarsePointer || /Android|iPhone|iPad|iPod|Mobi/i.test(nav?.userAgent || '');

  // The q4f16 models require a real adapter with half-precision shader support.
  // `'gpu' in navigator` alone is true on devices with no usable adapter.
  let webgpuAdapter = false;
  if (nav?.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      webgpuAdapter = adapter?.features.has('shader-f16') === true;
    } catch {
      webgpuAdapter = false;
    }
  }
  return {
    deviceMemoryGb: mem,
    cores,
    mobile,
    webgpuAdapter,
    crossOriginIsolated: crossOriginIsolated === true,
    webgpuApi: Boolean(nav?.gpu),
  };
}

/** Downloads and SHA-256 verifies the pinned Transformers.js bundle before
 * executing it via a temporary `blob:` URL. Fails closed if no mirror matches
 * the committed digest in src/data/ai-runtime-manifest.json. */
async function importRuntime(): Promise<RuntimeModule> {
  const loaded = await importVerifiedRuntime(runtimeManifest as RuntimeManifestShape, {
    fetchImpl: (input, init) => fetch(input, init),
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    importModule: (blobUrl) => import(/* @vite-ignore */ blobUrl),
  });
  if (!loaded.ok) {
    throw new RuntimeImportError('The AI runtime could not be verified from any source.', loaded.failures);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod: any = loaded.mod;
  if (mod?.pipeline) return mod;
  throw new RuntimeImportError('The AI runtime could not be loaded from any source.', [
    { url: loaded.sourceUrl, message: 'loaded but had no pipeline export' },
  ]);
}

const ctx = (typeof self !== 'undefined' ? self : undefined) as unknown as {
  postMessage: (message: unknown) => void;
  onmessage: ((ev: { data: InMsg; origin?: string }) => void) | null;
  navigator?: Navigator & DeviceNavigator & { onLine?: boolean };
  crossOriginIsolated?: boolean;
  caches?: CacheStorage;
  /** The page/worker origin used to build the same-origin /models/ URL. */
  location?: { origin: string };
} | undefined;

const workerScope = (typeof globalThis !== 'undefined' ? globalThis : undefined) as
  | { DedicatedWorkerGlobalScope?: abstract new (...args: unknown[]) => unknown }
  | undefined;
const isDedicatedWorker =
  typeof workerScope?.DedicatedWorkerGlobalScope === 'function' &&
  ctx instanceof workerScope.DedicatedWorkerGlobalScope;

if (ctx && isDedicatedWorker && typeof ctx.postMessage === 'function' && ctx.location?.origin) {
  const expectedOrigin = ctx.location.origin;
  const detect = (coarsePointer: boolean) =>
    detectDevice(ctx.navigator, ctx.crossOriginIsolated === true, coarsePointer);

  const engine = createEngine({
    post: (m) => ctx.postMessage(m),
    detect,
    importRuntime,
    baseFetch: (input, init) => fetch(input, init),
    cacheStorage: ctx.caches,
    manifest: manifest as ManifestFileShape,
    runtimeManifest: runtimeManifest as RuntimeManifestShape,
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    // Same-origin model downloads: worker/index.ts (and the Vite dev/preview
    // middleware) serve /models/ by validating the pinned repository/revision
    // and relaying Hugging Face server-side. Inference stays in this worker.
    modelHost: new URL('/models/', expectedOrigin).href,
    now: () => Date.now(),
    isOffline: () => ctx.navigator?.onLine === false,
  });

  ctx.onmessage = (e) => {
    // Dedicated workers receive parent messages over an internal port where
    // MessageEvent.origin is '' (empty string); reject any other origin.
    if (e.origin !== expectedOrigin && e.origin !== '') return;
    void engine.handle(e.data);
  };
}
