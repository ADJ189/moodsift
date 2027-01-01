// src/lib/taste/embedding-worker.ts
//
// Dedicated Web Worker for Taste Engine v3 local content embeddings
// (`Xenova/bge-small-en-v1.5`, q8 ~34 MB, 384-d, MIT).
//
// Follows the exact security & integrity contract in Moodsift-Local-AI-Engine-Policy.md:
//   - Pinned 40-char commit SHA via same-origin `/models/` relay
//   - `pinModelRequestUrl()` rewrites Transformers.js discovery probes
//   - SHA-256 verification against `src/data/ai-manifest.json`
//   - Never overrides `wasmPaths`; multi-threaded WASM only when crossOriginIsolated
//   - Strictly checks `event.origin` (DedicatedWorkerGlobalScope rule)

import manifest from '../../data/ai-manifest.json' with { type: 'json' };
import runtimeManifest from '../../data/ai-runtime-manifest.json' with { type: 'json' };
import {
  cacheStore,
  createIntegrityTracker,
  manifestFor,
  type ManifestFileShape,
} from '../ai-integrity.ts';
import {
  importVerifiedRuntime,
  resolveVerifiedWasmUrls,
  type RuntimeManifestShape,
} from '../ai-runtime-integrity.ts';
import { resolveBrowserProfile } from '../browser-profile.ts';
import { EMBEDDING_MODEL } from './embeddings.ts';

const MAX_BATCH_TEXTS = 64;
const MAX_TEXT_CHARS = 600;

export interface EmbedRequest {
  id: number;
  kind: 'embed-batch';
  texts: string[];
}

export type EmbedResponse =
  | {
      id: number;
      ok: true;
      dims: number;
      vectors: Float32Array[];
      backend: 'webgpu' | 'wasm';
      shaderF16: boolean;
    }
  | { id: number; ok: false; error: string; backend?: 'webgpu' | 'wasm' | null; shaderF16?: boolean }
  | { id: number; kind: 'status'; state: 'downloading' | 'ready' | 'fallback'; backend: 'webgpu' | 'wasm' | null; shaderF16: boolean };

interface FeatureExtractionResult {
  data?: unknown;
}
type ExtractorPipeline = ((texts: string[], opts: Record<string, unknown>) => Promise<FeatureExtractionResult>) & {
  dispose?: () => Promise<void> | void;
};
interface RuntimeEnv {
  allowLocalModels?: boolean;
  allowRemoteModels?: boolean;
  useBrowserCache?: boolean;
  remoteHost?: string;
  remotePathTemplate?: string;
  fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  backends?: {
    onnx?: {
      wasm?: {
        numThreads?: number;
        wasmPaths?: { mjs?: string; wasm?: string };
      };
    };
  };
}
type PipelineFactory = (
  task: string,
  model: string,
  options: { revision: string; dtype: string; device: 'webgpu' | 'wasm' }
) => Promise<ExtractorPipeline>;
interface RuntimeModule {
  pipeline: PipelineFactory;
  env: RuntimeEnv;
}

function isRuntimeModule(mod: unknown): mod is RuntimeModule {
  if (typeof mod !== 'object' || mod === null) return false;
  const rec = mod as Record<string, unknown>;
  return typeof rec.pipeline === 'function' && typeof rec.env === 'object' && rec.env !== null;
}

type ExtractorResult =
  | { ok: true; pipe: ExtractorPipeline; backend: 'webgpu' | 'wasm'; shaderF16: boolean }
  | { ok: false; error: 'integrity-failed' | 'embedder-unavailable'; backend: 'webgpu' | 'wasm' | null; shaderF16: boolean };

let extractorPromise: Promise<ExtractorResult> | null = null;
let releaseWasmUrls: (() => void) | null = null;

function releaseActiveWasmUrls(): void {
  const fn = releaseWasmUrls;
  releaseWasmUrls = null;
  fn?.();
}

async function probeWebGpu(): Promise<{ available: boolean; shaderF16: boolean }> {
  try {
    const gpu = (typeof navigator !== 'undefined' ? (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<{ features?: { has?: (f: string) => boolean } } | null> } }).gpu : undefined);
    if (!gpu || typeof gpu.requestAdapter !== 'function') return { available: false, shaderF16: false };
    const adapter = await gpu.requestAdapter();
    if (!adapter) return { available: false, shaderF16: false };
    const shaderF16 = typeof adapter.features?.has === 'function' ? adapter.features.has('shader-f16') : false;
    return { available: true, shaderF16 };
  } catch {
    return { available: false, shaderF16: false };
  }
}

function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 1e-9) return vec;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = (vec[i] ?? 0) / norm;
  return out;
}

async function importRuntime(): Promise<RuntimeModule> {
  const loaded = await importVerifiedRuntime(runtimeManifest as RuntimeManifestShape, {
    fetchImpl: (input, init) => fetch(input, init),
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    importModule: (blobUrl) => import(/* @vite-ignore */ blobUrl),
  });
  if (loaded.ok && isRuntimeModule(loaded.mod)) return loaded.mod;
  throw new Error('runtime-import-failed');
}

async function discardFromModelCaches(storage: CacheStorage | undefined, url: string): Promise<void> {
  if (!storage) return;
  try {
    const names = await storage.keys();
    for (const name of names) {
      if (!name.includes('transformers')) continue;
      const cache = await storage.open(name);
      await cache.delete(url);
    }
  } catch {
    // best effort
  }
}

async function getExtractor(
  origin: string,
  crossOriginIsolated: boolean,
  caches: CacheStorage | undefined,
  onStatus?: (state: 'downloading' | 'ready' | 'fallback', backend: 'webgpu' | 'wasm' | null, shaderF16: boolean) => void
): Promise<ExtractorResult> {
  if (!extractorPromise) {
    extractorPromise = (async (): Promise<ExtractorResult> => {
      const modelHost = `${origin}/models/`;
      const mod = await importRuntime();
      const cand = {
        family: EMBEDDING_MODEL.family,
        dtype: EMBEDDING_MODEL.dtype,
        repo: EMBEDDING_MODEL.repo,
        revision: EMBEDDING_MODEL.revision,
      };
      const entry = manifestFor(cand, manifest as ManifestFileShape);
      if (!entry) return { ok: false, error: 'embedder-unavailable', backend: null, shaderF16: false };

      const tracker = createIntegrityTracker({
        repo: EMBEDDING_MODEL.repo,
        revision: EMBEDDING_MODEL.revision,
        entry,
        baseFetch: (input, init) => fetch(input, init),
        store: cacheStore(caches),
        discardCached: (url) => discardFromModelCaches(caches, url),
        remoteHost: modelHost,
      });

      if (caches) {
        try {
          const names = await caches.keys();
          for (const name of names) {
            if (!name.includes('transformers')) continue;
            const cache = await caches.open(name);
            await tracker.preflight(cache, { purgeUnrecorded: false });
          }
        } catch {
          // Best-effort preflight; streaming verification still enforces integrity.
        }
      }

      mod.env.allowLocalModels = false;
      mod.env.allowRemoteModels = true;
      mod.env.useBrowserCache = Boolean(caches);
      mod.env.remoteHost = modelHost;
      mod.env.remotePathTemplate = '{model}/resolve/{revision}/';
      mod.env.fetch = tracker.fetch;
      if (mod.env.backends?.onnx?.wasm) {
        const profile = resolveBrowserProfile('auto');
        const hwThreads = Math.max(1, navigator.hardwareConcurrency || 1);
        mod.env.backends.onnx.wasm.numThreads = crossOriginIsolated
          ? Math.min(profile.compute.wasmMaxThreads, hwThreads)
          : 1;
        const paths = mod.env.backends.onnx.wasm.wasmPaths;
        if (paths && typeof paths.mjs === 'string' && typeof paths.wasm === 'string') {
          const verified = await resolveVerifiedWasmUrls(
            { mjs: paths.mjs, wasm: paths.wasm },
            runtimeManifest as RuntimeManifestShape,
            {
              fetchImpl: (input, init) => fetch(input, init),
              createObjectUrl: (blob) => URL.createObjectURL(blob),
              revokeObjectUrl: (url) => URL.revokeObjectURL(url),
            }
          );
          if (verified.matched) {
            if (!verified.ok) {
              releaseActiveWasmUrls();
              return { ok: false, error: 'integrity-failed', backend: null, shaderF16: false };
            }
            releaseActiveWasmUrls();
            releaseWasmUrls = verified.release;
            paths.mjs = verified.mjsUrl;
            paths.wasm = verified.wasmUrl;
          }
        }
      }

      // WebGPU-first probe with automatic WASM fallback (never overrides wasmPaths).
      const gpuInfo = await probeWebGpu();
      const candidates: Array<'webgpu' | 'wasm'> = gpuInfo.available ? ['webgpu', 'wasm'] : ['wasm'];
      let pipe: ExtractorPipeline | null = null;
      let activeBackend: 'webgpu' | 'wasm' = 'wasm';

      for (const device of candidates) {
        onStatus?.('downloading', device, device === 'webgpu' && gpuInfo.shaderF16);
        try {
          pipe = (await mod.pipeline('feature-extraction', EMBEDDING_MODEL.repo, {
            revision: EMBEDDING_MODEL.revision,
            dtype: EMBEDDING_MODEL.dtype,
            device,
          })) as ExtractorPipeline;
          activeBackend = device;
          break;
        } catch {
          if (tracker.hasMismatch()) {
            return { ok: false, error: 'integrity-failed', backend: device, shaderF16: false };
          }
          if (device === 'webgpu') {
            onStatus?.('fallback', 'wasm', false);
          }
        }
      }

      if (!pipe) {
        return {
          ok: false,
          error: tracker.hasMismatch() ? 'integrity-failed' : 'embedder-unavailable',
          backend: null,
          shaderF16: false,
        };
      }

      const report = await tracker.finalize();
      if (report.state === 'failed') {
        await pipe.dispose?.();
        return { ok: false, error: 'integrity-failed', backend: activeBackend, shaderF16: false };
      }
      const shaderF16 = activeBackend === 'webgpu' && gpuInfo.shaderF16;
      onStatus?.('ready', activeBackend, shaderF16);
      return { ok: true, pipe, backend: activeBackend, shaderF16 };
    })().catch((): ExtractorResult => ({ ok: false, error: 'embedder-unavailable', backend: null, shaderF16: false }));
  }
  const resolved = await extractorPromise;
  if (!resolved.ok) {
    releaseActiveWasmUrls();
    extractorPromise = null;
  }
  return resolved;
}

const workerScope = (typeof self !== 'undefined' ? self : undefined) as unknown as {
  location?: { origin?: string };
  crossOriginIsolated?: boolean;
  caches?: CacheStorage;
  DedicatedWorkerGlobalScope?: abstract new (...args: never[]) => unknown;
  postMessage(message: EmbedResponse, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (ev: MessageEvent<EmbedRequest>) => void): void;
} | undefined;

if (
  workerScope &&
  typeof workerScope.DedicatedWorkerGlobalScope === 'function' &&
  workerScope instanceof workerScope.DedicatedWorkerGlobalScope &&
  workerScope.location?.origin
) {
  const origin = workerScope.location.origin;
  const isolated = workerScope.crossOriginIsolated === true;

  workerScope.addEventListener('message', (event: MessageEvent<EmbedRequest>) => {
    if (event.origin !== origin && event.origin !== '') return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.kind !== 'embed-batch' || typeof msg.id !== 'number') return;
    if (!Array.isArray(msg.texts) || msg.texts.length === 0 || msg.texts.length > MAX_BATCH_TEXTS) {
      workerScope.postMessage({ id: msg.id, ok: false, error: 'invalid-embed-batch' });
      return;
    }

    const texts = msg.texts.map((t) => (typeof t === 'string' ? t.slice(0, MAX_TEXT_CHARS) : ''));

    void (async () => {
      const loaded = await getExtractor(origin, isolated, workerScope.caches, (state, backend, shaderF16) => {
        workerScope.postMessage({ id: msg.id, kind: 'status', state, backend, shaderF16 });
      });
      if (!loaded.ok) {
        workerScope.postMessage({ id: msg.id, ok: false, error: loaded.error, backend: loaded.backend, shaderF16: loaded.shaderF16 });
        return;
      }
      const out = await loaded.pipe(texts, { pooling: 'mean', normalize: true });
      const data = out?.data;
      const dims = EMBEDDING_MODEL.dims;
      if (!(data instanceof Float32Array) || data.length < texts.length * dims) {
        workerScope.postMessage({ id: msg.id, ok: false, error: 'unexpected-tensor-shape', backend: loaded.backend, shaderF16: loaded.shaderF16 });
        return;
      }
      const vectors: Float32Array[] = [];
      const transfer: Transferable[] = [];
      for (let i = 0; i < texts.length; i++) {
        const slice = l2Normalize(data.slice(i * dims, (i + 1) * dims));
        vectors.push(slice);
        transfer.push(slice.buffer);
      }
      workerScope.postMessage(
        { id: msg.id, ok: true, dims, vectors, backend: loaded.backend, shaderF16: loaded.shaderF16 },
        transfer
      );
    })().catch(() => {
      workerScope.postMessage({ id: msg.id, ok: false, error: 'embed-exception' });
    });
  });
}
