// src/lib/taste/v3-client.ts
//
// Taste Engine v3 client: WebGPU-first embedding worker + Rust/WASM ABI v5
// math core + YouTube/Meta/human-psychology upgrades:
//   - Profile-catalog-first embedding (fixes profile starvation)
//   - Rocchio positive/negative centroid (Loss Aversion asymmetry)
//   - 180-day exponential recency decay (freshness)
//   - Multi-interest soft max-sim over top-3 liked exemplars (eclectic viewers)
//   - Adaptive blend weight + z-score / rank normalization + recalibrated matchPct
//   - Deterministic MMR diversity re-ranking
//   - Strictly zero work in `lightweight` AI mode (zero Worker, IDB, or network)
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { getAiMode, subscribeAiMode } from '../ai-settings.ts';
import { keyOf } from '../media-key.ts';
import { createIdleTimer, defaultResourceGuard } from '../resource-guard.ts';
import type { CatalogItem, QuizAnswers, ScoredItem } from '../types.ts';
import {
  cosineBatchWasm,
  mmrSelectWasm,
  multiInterestMaxSimWasm,
  rankNormBatchWasm,
  rocchioCentroidWasm,
  zscoreBatchWasm,
} from '../wasm/coreBridge.ts';
import {
  fingerprintEmbeddingText,
  getCachedEmbedding,
  getEmbeddingCacheEpoch,
  getEmbeddingCacheGeneration,
  setCachedEmbedding,
} from './embedding-cache.ts';
import type { EmbedResponse } from './embedding-worker.ts';
import {
  blendV3Score,
  buildEmbeddingText,
  buildProfileVector,
  calibrateMatchV3,
  computeAdaptiveBlendWeight,
  cosineBatchTs,
  EMBEDDING_MODEL,
  EMBEDDING_TEXT_VERSION,
  explainNearestLiked,
  multiInterestMaxSimTs,
  rankNormBatchTs,
  rocchioCentroidTs,
  zscoreBatchTs,
  type EmbeddingSourceItem,
  type RatedEmbedding,
} from './embeddings.ts';
import { evaluateHoldoutWith, intraListDiversity, type HoldoutSplitStrategy } from './eval.ts';
import { rankCandidatesV2 } from './reference-v2.ts';
import { evaluateV1Holdout, v2ToScoredItem } from './shadow.ts';
import type { HoldoutMetrics, RatingSignal, RichCatalogItem, TasteV3Options } from './spec.ts';
import { updateTasteDiagnostics, type V3BackendKind, type V3FallbackReason } from './v3-status.ts';

const EMBED_WORKER_IDLE_MS = 60_000;
const EMBED_TIMEOUT_MS = 45_000;
const MAX_CANDIDATES_PER_CALL = 32;
const MAX_PROFILE_PER_CALL = 32;
const HALF_LIFE_MS = 180 * 24 * 60 * 60 * 1000;

export interface V3ShadowSummary {
  readonly modelRevision: string;
  readonly textVersion: number;
  readonly backend: V3BackendKind;
  readonly shaderF16: boolean;
  readonly normalization: 'raw' | 'zscore' | 'rank';
  readonly adaptiveWeight: number;
  readonly evaluatedRatings: number;
  readonly profileTotalRatings: number;
  readonly profileMatchedRatings: number;
  readonly profileEmbeddedCount: number;
  readonly v1Holdout: HoldoutMetrics;
  readonly v2Holdout: HoldoutMetrics;
  readonly v3Holdout: HoldoutMetrics;
  readonly v3BeatsV2: boolean;
  readonly meetsPromotionGate: boolean;
  readonly ild: number;
  readonly blendedTopKeys: string[];
  readonly sampleReasons: Record<string, string[]>;
  readonly cachedCount: number;
  readonly computedCount: number;
  readonly fallbackReason: V3FallbackReason;
  readonly timestampMs: number;
  readonly v3ScoredItems?: ScoredItem[];
}

export interface EmbedBatchResult {
  vectors: Float32Array[];
  backend: V3BackendKind;
  shaderF16: boolean;
}

export interface V3ClientDeps {
  getMode?: () => string;
  readCache?: (key: string, textFingerprint?: string) => Promise<Float32Array | null>;
  writeCache?: (key: string, vec: Float32Array) => Promise<void>;
  embedTexts?: (texts: readonly string[], signal?: AbortSignal) => Promise<Float32Array[] | EmbedBatchResult | null>;
  cosineBatch?: (nItems: number, dims: number, matrix: Float64Array, query: Float64Array) => Promise<Float64Array>;
}

let worker: Worker | null = null;
let nextReqId = 1;
let lastBackend: V3BackendKind = null;
let lastShaderF16 = false;
let lastWorkerError: V3FallbackReason = null;
let modeAbort = new AbortController();
const pending = new Map<number, (resp: EmbedResponse) => void>();

const idleUnload = createIdleTimer(EMBED_WORKER_IDLE_MS, () => {
  if (pending.size === 0 && worker) {
    worker.terminate();
    worker = null;
  }
});

subscribeAiMode((nextMode) => {
  if (nextMode === 'lightweight') {
    const prev = modeAbort;
    modeAbort = new AbortController();
    prev.abort();
    terminateEmbeddingWorker();
    updateTasteDiagnostics({ state: 'disabled', fallbackReason: 'lightweight' });
  }
});

function combineSignals(primary: AbortSignal | undefined, secondary: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  if (!primary) return { signal: secondary, cleanup: () => {} };
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  if (primary.aborted || secondary.aborted) {
    ctrl.abort();
    return { signal: ctrl.signal, cleanup: () => {} };
  }
  primary.addEventListener('abort', abort, { once: true });
  secondary.addEventListener('abort', abort, { once: true });
  return {
    signal: ctrl.signal,
    cleanup: () => {
      primary.removeEventListener('abort', abort);
      secondary.removeEventListener('abort', abort);
    },
  };
}

/** Terminates the embedding Worker immediately to free WebGPU/ONNX memory. */
export function terminateEmbeddingWorker(): void {
  idleUnload.clear();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const [id, resolve] of pending) {
    resolve({ id, ok: false, error: 'worker-terminated' });
  }
  pending.clear();
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined' || typeof location === 'undefined') return null;
  idleUnload.clear();
  if (!worker) {
    try {
      worker = new Worker(new URL('./embedding-worker.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event: MessageEvent<EmbedResponse>) => {
        const data = event.data;
        if (!data || typeof data !== 'object' || typeof data.id !== 'number') return;
        if ('kind' in data && data.kind === 'status') {
          lastBackend = data.backend;
          lastShaderF16 = data.shaderF16;
          // Do not promote diagnostics to 'ready' here: the worker emits
          // 'ready' as soon as the model loads, before embedding and scoring
          // finish populating `lastSummary`. Stay in 'embedding' until
          // `runV3ShadowEvaluation` publishes the complete summary.
          updateTasteDiagnostics({
            state: data.state === 'downloading' ? 'downloading' : data.state === 'ready' ? 'embedding' : 'fallback',
            backend: data.backend,
            shaderF16: data.shaderF16,
          });
          return;
        }
        const resolve = pending.get(data.id);
        if (resolve) {
          pending.delete(data.id);
          resolve(data);
          if (pending.size === 0) idleUnload.schedule();
        }
      });
      worker.addEventListener('error', () => {
        idleUnload.clear();
        updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'worker-error' });
        for (const [id, resolve] of pending) {
          resolve({ id, ok: false, error: 'worker-error' });
        }
        pending.clear();
        worker = null;
      });
    } catch {
      return null;
    }
  }
  return worker;
}

async function defaultEmbedTexts(
  texts: readonly string[],
  signal?: AbortSignal,
  getModeFn: () => string = getAiMode
): Promise<EmbedBatchResult | null> {
  lastWorkerError = null;
  if (texts.length === 0 || signal?.aborted || getModeFn() === 'lightweight') return null;
  const combined = combineSignals(signal, modeAbort.signal);
  try {
    return await defaultResourceGuard
      .run(
        'heavy',
        'ai',
        async () => {
          if (combined.signal.aborted || getModeFn() === 'lightweight') return null;
          const w = getWorker();
          if (!w || combined.signal.aborted || getModeFn() === 'lightweight') return null;
          const id = nextReqId++;
          return new Promise<EmbedBatchResult | null>((resolve) => {
            let timer: ReturnType<typeof setTimeout> | null = null;
            const onAbort = () => {
              if (timer !== null) {
                clearTimeout(timer);
                timer = null;
              }
              pending.delete(id);
              terminateEmbeddingWorker();
              resolve(null);
            };
            combined.signal.addEventListener('abort', onAbort, { once: true });
            timer = setTimeout(() => {
              timer = null;
              combined.signal.removeEventListener('abort', onAbort);
              pending.delete(id);
              terminateEmbeddingWorker();
              updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'timeout' });
              resolve(null);
            }, EMBED_TIMEOUT_MS);
            pending.set(id, (resp) => {
              if (timer !== null) {
                clearTimeout(timer);
                timer = null;
              }
              combined.signal.removeEventListener('abort', onAbort);
              if ('ok' in resp && resp.ok) {
                lastBackend = resp.backend;
                lastShaderF16 = resp.shaderF16;
                lastWorkerError = null;
                resolve({ vectors: resp.vectors, backend: resp.backend, shaderF16: resp.shaderF16 });
              } else {
                const errCode = 'error' in resp ? resp.error : '';
                if (errCode === 'integrity-failed') lastWorkerError = 'integrity-failed';
                else if (errCode === 'worker-error') lastWorkerError = 'worker-error';
                else lastWorkerError = 'model-unavailable';
                resolve(null);
              }
            });
            w.postMessage({ id, kind: 'embed-batch', texts: [...texts] });
          });
        },
        { signal: combined.signal, timeoutMs: EMBED_TIMEOUT_MS + 2000 }
      )
      .catch(() => null);
  } finally {
    combined.cleanup();
  }
}

function mergePool(
  candidates: readonly RichCatalogItem[],
  profileCatalog?: readonly RichCatalogItem[]
): RichCatalogItem[] {
  const byKey = new Map<string, RichCatalogItem>();
  for (const c of candidates) byKey.set(keyOf(c), c);
  if (profileCatalog) {
    for (const p of profileCatalog) {
      const k = keyOf(p);
      if (!byKey.has(k)) byKey.set(k, p);
    }
  }
  return [...byKey.values()];
}

function computePsychSemanticScoresSync(
  candKeys: readonly string[],
  train: readonly RatingSignal[],
  vectorsByKey: ReadonlyMap<string, Float32Array>,
  opts: TasteV3Options,
  nowMs: number
): Float64Array | null {
  const dims = EMBEDDING_MODEL.dims;
  const halfLifeMs = opts.recencyHalfLifeDays === null ? null : (opts.recencyHalfLifeDays ?? 180) * 24 * 60 * 60 * 1000;
  const useNeg = opts.useNegativeCentroid !== false;
  const negScale = opts.negWeight ?? 0.45;
  const useMulti = opts.useMultiInterest !== false;
  const topK = opts.multiInterestTopK ?? 3;

  const trainVecs: Float32Array[] = [];
  const posW: number[] = [];
  const negW: number[] = [];
  const likedVecs: Float32Array[] = [];
  const likedW: number[] = [];

  for (const r of train) {
    const vec = vectorsByKey.get(r.key);
    if (!vec || vec.length < dims) continue;
    const ageMs = r.timestampMs && Number.isFinite(r.timestampMs) ? Math.max(0, nowMs - r.timestampMs) : 0;
    const decay = halfLifeMs && halfLifeMs > 0 ? Math.pow(0.5, ageMs / halfLifeMs) : 1;
    const srcW = r.source && r.source !== 'in-app' ? 0.7 : 1.0;

    let p = 0;
    let n = 0;
    if (opts.profileCutoff === 'centered') {
      const centered = (r.value - 3.0) / 2.0;
      if (centered > 0) p = centered * srcW * decay;
      else if (centered < 0 && useNeg) n = -centered * srcW * decay;
    } else {
      const posCut = typeof opts.profileCutoff === 'number' ? opts.profileCutoff : 3.5;
      if (r.value >= posCut) p = ((r.value - 2.5) / 2.5) * srcW * decay;
      else if (r.value <= 2.5 && useNeg) n = ((3.0 - r.value) / 2.0) * srcW * decay;
    }
    trainVecs.push(vec);
    posW.push(p);
    negW.push(n);
    if (p > 0) {
      likedVecs.push(vec);
      likedW.push(p);
    }
  }

  if (likedVecs.length === 0) return null;

  const tMatrix = new Float64Array(trainVecs.length * dims);
  for (let i = 0; i < trainVecs.length; i++) tMatrix.set(trainVecs[i]!, i * dims);
  const centroid = rocchioCentroidTs(
    trainVecs.length,
    dims,
    tMatrix,
    Float64Array.from(posW),
    Float64Array.from(negW),
    useNeg ? negScale : 0
  );

  const cMatrix = new Float64Array(candKeys.length * dims);
  const presentMask = new Uint8Array(candKeys.length);
  for (let i = 0; i < candKeys.length; i++) {
    const v = vectorsByKey.get(candKeys[i]!);
    if (v && v.length >= dims) {
      cMatrix.set(v, i * dims);
      presentMask[i] = 1;
    }
  }
  const centroidSims = cosineBatchTs(candKeys.length, dims, cMatrix, centroid);

  let finalSims = centroidSims;
  if (useMulti && likedVecs.length > 0) {
    const lMatrix = new Float64Array(likedVecs.length * dims);
    for (let i = 0; i < likedVecs.length; i++) lMatrix.set(likedVecs[i]!, i * dims);
    const localSims = multiInterestMaxSimTs(
      candKeys.length,
      likedVecs.length,
      dims,
      cMatrix,
      lMatrix,
      Float64Array.from(likedW),
      topK
    );
    finalSims = new Float64Array(candKeys.length);
    for (let i = 0; i < candKeys.length; i++) {
      finalSims[i] = presentMask[i] ? 0.65 * (centroidSims[i] ?? 0) + 0.35 * (localSims[i] ?? 0) : 0;
    }
  }
  return finalSims;
}

/** Pure holdout comparator between Taste v1, v2, and YouTube/Meta/psych-upgraded v3. */
export function evaluateV3Shadow(
  candidates: readonly RichCatalogItem[],
  vectorsByKey: ReadonlyMap<string, Float32Array>,
  ratings: readonly RatingSignal[],
  quiz: QuizAnswers,
  k = 10,
  weight = 0.25,
  opts?: {
    profileCatalog?: readonly RichCatalogItem[];
    strategy?: HoldoutSplitStrategy;
    v3Options?: TasteV3Options;
    nowMs?: number;
  }
): { v1Holdout: HoldoutMetrics; v2Holdout: HoldoutMetrics; v3Holdout: HoldoutMetrics; v3BeatsV2: boolean; meetsPromotionGate: boolean } {
  const fullPool = mergePool(candidates, opts?.profileCatalog);
  const strategy = opts?.strategy ?? 'stride';
  const v3Opts = opts?.v3Options ?? {};
  const norm = v3Opts.normalization ?? 'zscore';
  const nowMs = opts?.nowMs ?? Date.now();
  const byKey = new Map<string, RichCatalogItem>(fullPool.map((c) => [keyOf(c), c]));

  const holdoutQuiz = { ...quiz, era: 'any' as const };
  const holdoutSlice = Math.max(k, fullPool.length);
  const genresByKey = new Map<string, readonly string[]>();
  for (const [key, item] of byKey) genresByKey.set(key, item.genres);

  const v1Holdout = evaluateV1Holdout(candidates as readonly CatalogItem[], ratings, quiz, k, opts?.profileCatalog, strategy);
  const v2Holdout = evaluateHoldoutWith(
    ratings,
    k,
    (train) =>
      rankCandidatesV2(fullPool, {
        quiz: holdoutQuiz,
        ratings: train,
        sliceSize: holdoutSlice,
        explorationCount: 0,
        nowMs,
      }).map((x) => ({
        key: x.key,
        matchPct: x.matchPct,
      })),
    strategy
  );

  const v3Holdout = evaluateHoldoutWith(
    ratings,
    k,
    (train) => {
      const v2Ranked = rankCandidatesV2(fullPool, {
        quiz: holdoutQuiz,
        ratings: train,
        sliceSize: holdoutSlice,
        explorationCount: 0,
        nowMs,
        disableMmr: v3Opts.disableMmr,
      });
      if (v2Ranked.length === 0) return [];
      const candKeys = v2Ranked.map((x) => x.key);
      const psychSims = computePsychSemanticScoresSync(candKeys, train, vectorsByKey, v3Opts, nowMs);
      if (!psychSims) {
        // Legacy centroid fallback
        const ratedEmbeds: RatedEmbedding[] = [];
        for (const r of train) {
          const vec = vectorsByKey.get(r.key);
          const item = byKey.get(r.key);
          if (vec && item) ratedEmbeds.push({ key: r.key, title: item.title, rating: r.value, vector: vec });
        }
        const profileVec = buildProfileVector(ratedEmbeds, EMBEDDING_MODEL.dims);
        if (!profileVec) return v2Ranked.map((x) => ({ key: x.key, matchPct: x.matchPct }));
      }

      const trainWeight =
        v3Opts.adaptiveBlend === false
          ? weight
          : computeAdaptiveBlendWeight(train, genresByKey);
      const v2Raw = Float64Array.from(v2Ranked.map((x) => x.rawScore));
      const sims = psychSims ?? new Float64Array(v2Ranked.length);
      const v2Norm = norm === 'zscore' ? zscoreBatchTs(v2Raw) : norm === 'rank' ? rankNormBatchTs(v2Raw) : v2Raw;
      const sNorm = norm === 'zscore' ? zscoreBatchTs(sims) : norm === 'rank' ? rankNormBatchTs(sims) : sims;

      return v2Ranked
        .map((x, i) => {
          const hasVec = vectorsByKey.has(x.key);
          const score = hasVec ? blendV3Score(v2Norm[i] ?? 0, sNorm[i] ?? 0, trainWeight, norm !== 'zscore') : v2Norm[i] ?? 0;
          return { key: x.key, matchPct: calibrateMatchV3(score, norm), score };
        })
        .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.key.localeCompare(b.key)))
        .map(({ key, matchPct }) => ({ key, matchPct }));
    },
    strategy
  );

  const hasHoldout = v2Holdout.evaluatedRatings >= 4 && v3Holdout.evaluatedRatings >= 4;
  const v3BeatsV2 = hasHoldout
    ? v3Holdout.ndcgAtK > v2Holdout.ndcgAtK && v3Holdout.precisionAtK >= v2Holdout.precisionAtK
    : false;
  // The browser shadow client only evaluates a single-session, capped (32/32)
  // within-holdout split and cannot verify the frozen offline full-pool gate
  // (real data, 500..1000 catalog, >=100 ratings, bootstrap CI, slice
  // regressions, MAE). Keep false here; run `scripts/taste-eval.mjs --gate`.
  const meetsPromotionGate = false;
  return { v1Holdout, v2Holdout, v3Holdout, v3BeatsV2, meetsPromotionGate };
}

function toSourceItem(item: CatalogItem | RichCatalogItem): EmbeddingSourceItem {
  return {
    key: keyOf(item),
    title: item.title,
    genres: item.genres,
    keywords: 'keywords' in item ? item.keywords : undefined,
    overview: item.overview,
  };
}

/** Runs Taste v3 embedding, Rust/WASM ABI v5 scoring, and v1/v2/v3 holdout comparison.
 * Strictly inert in `lightweight` AI mode (zero Worker, IDB, or network calls). */
export async function runV3ShadowEvaluation(
  candidates: readonly CatalogItem[],
  ratings: readonly RatingSignal[],
  quiz: QuizAnswers,
  opts?: {
    signal?: AbortSignal;
    deps?: V3ClientDeps;
    sliceSize?: number;
    profileCatalog?: readonly RichCatalogItem[];
    watchedKeys?: string[];
    dismissedKeys?: string[];
    shownCounts?: Readonly<Record<string, number>>;
    v3Options?: TasteV3Options;
    nowMs?: number;
  }
): Promise<V3ShadowSummary | null> {
  const deps = opts?.deps;
  const getModeFn = deps?.getMode ?? getAiMode;
  if (getModeFn() === 'lightweight') {
    updateTasteDiagnostics({ state: 'disabled', fallbackReason: 'lightweight' });
    return null;
  }
  const { signal: activeSignal, cleanup: cleanupSignal } = combineSignals(opts?.signal, modeAbort.signal);
  const isCancelled = () => activeSignal.aborted || getModeFn() === 'lightweight';

  try {
    if (isCancelled()) return null;
    if (ratings.length < 4 || candidates.length === 0) {
      updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'insufficient-ratings' });
      return null;
    }

    const readCache = deps?.readCache ?? getCachedEmbedding;
    const customWriteCache = deps?.writeCache;
    const cacheGen = getEmbeddingCacheGeneration();
    const cacheEpoch = customWriteCache ? undefined : await getEmbeddingCacheEpoch();
    if (isCancelled()) return null;

    const embedTexts = deps?.embedTexts ?? ((texts: readonly string[], signal?: AbortSignal) => defaultEmbedTexts(texts, signal, getModeFn));
    const cosineBatch = deps?.cosineBatch ?? cosineBatchWasm;
    const nowMs = opts?.nowMs ?? Date.now();
    const v3Opts = opts?.v3Options ?? {};
    const norm = v3Opts.normalization ?? 'zscore';
    const template = v3Opts.template ?? 'full';

    // Prioritize profileCatalog items by recency (then higher rating, then key)
    // so recent positive feedback is never starved by older history rows.
    const profileItems = (opts?.profileCatalog ?? []) as readonly RichCatalogItem[];
    const ratingByKey = new Map<string, RatingSignal>();
    for (const r of ratings) {
      const prev = ratingByKey.get(r.key);
      if (!prev) {
        ratingByKey.set(r.key, r);
        continue;
      }
      const prevTs = typeof prev.timestampMs === 'number' && Number.isFinite(prev.timestampMs) ? prev.timestampMs : -Infinity;
      const nextTs = typeof r.timestampMs === 'number' && Number.isFinite(r.timestampMs) ? r.timestampMs : -Infinity;
      if (nextTs > prevTs || (nextTs === prevTs && r.value > prev.value)) {
        ratingByKey.set(r.key, r);
      }
    }
    const prioritizedProfile = profileItems
      .filter((p) => ratingByKey.has(keyOf(p)))
      .sort((a, b) => {
        const ka = keyOf(a);
        const kb = keyOf(b);
        const ra = ratingByKey.get(ka)!;
        const rb = ratingByKey.get(kb)!;
        const ta = typeof ra.timestampMs === 'number' && Number.isFinite(ra.timestampMs) ? ra.timestampMs : -Infinity;
        const tb = typeof rb.timestampMs === 'number' && Number.isFinite(rb.timestampMs) ? rb.timestampMs : -Infinity;
        if (ta !== tb) return tb - ta;
        if (ra.value !== rb.value) return rb.value - ra.value;
        return ka.localeCompare(kb);
      })
      .slice(0, MAX_PROFILE_PER_CALL);
    const limitedCandidates = candidates.slice(0, MAX_CANDIDATES_PER_CALL);

    const uniqueItems = new Map<string, CatalogItem | RichCatalogItem>();
    for (const p of prioritizedProfile) uniqueItems.set(keyOf(p), p);
    for (const c of limitedCandidates) {
      const k = keyOf(c);
      if (!uniqueItems.has(k)) uniqueItems.set(k, c);
    }

    // Avoid downloading the model or embedding candidates when fewer than 4
    // rated titles exist in the available metadata pool (e.g. calibration-only
    // seeds with no saved profile metadata).
    const preMatchedRatings = ratings.filter((r) => uniqueItems.has(r.key)).length;
    if (preMatchedRatings < 4) {
      updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'insufficient-ratings' });
      return null;
    }

    const toProcess = [...uniqueItems.values()];

    const vectorsByKey = new Map<string, Float32Array>();
    const missing: { item: CatalogItem | RichCatalogItem; text: string; fingerprint: string }[] = [];
    let cachedCount = 0;

    for (const item of toProcess) {
      if (isCancelled()) return null;
      const key = keyOf(item);
      const text = buildEmbeddingText(toSourceItem(item), 600, template);
      // Current embedding model (bge-small-en-v1.5) is English-only; tag cache fingerprint explicitly.
      const fingerprint = fingerprintEmbeddingText(text, template, 'en-US');
      const cached = await readCache(key, fingerprint);
      if (isCancelled()) return null;
      if (cached && cached.length === EMBEDDING_MODEL.dims) {
        vectorsByKey.set(key, cached);
        cachedCount += 1;
      } else {
        missing.push({ item, text, fingerprint });
      }
    }

    let computedCount = 0;
    let activeBackend: V3BackendKind = lastBackend;
    let activeShaderF16 = lastShaderF16;

    if (missing.length > 0 && !isCancelled()) {
      updateTasteDiagnostics({ state: 'embedding' });
      const texts = missing.map((entry) => entry.text);
      const rawResp = await embedTexts(texts, activeSignal);
      if (isCancelled()) return null;
      const vectors = Array.isArray(rawResp) ? rawResp : rawResp?.vectors ?? null;
      if (rawResp && !Array.isArray(rawResp)) {
        activeBackend = rawResp.backend;
        activeShaderF16 = rawResp.shaderF16;
      }
      if (!vectors || vectors.length !== missing.length) {
        updateTasteDiagnostics({
          state: 'fallback',
          fallbackReason: deps?.embedTexts ? 'model-unavailable' : (lastWorkerError ?? 'model-unavailable'),
        });
        return null;
      }
      for (let i = 0; i < missing.length; i++) {
        if (isCancelled()) return null;
        const vec = vectors[i];
        if (!vec || vec.length !== EMBEDDING_MODEL.dims) continue;
        const entry = missing[i]!;
        const key = keyOf(entry.item);
        vectorsByKey.set(key, vec);
        computedCount += 1;
        if (getEmbeddingCacheGeneration() === cacheGen) {
          if (customWriteCache) await customWriteCache(key, vec);
          else {
            await setCachedEmbedding(key, vec, {
              expectedEpoch: cacheEpoch,
              expectedGeneration: cacheGen,
              textFingerprint: entry.fingerprint,
            });
          }
          if (isCancelled()) return null;
        }
      }
    }

    if (isCancelled()) return null;
    if (vectorsByKey.size < 4) {
      updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'model-unavailable' });
      return null;
    }

    const genresByKey = new Map<string, readonly string[]>();
    for (const [k, item] of uniqueItems) genresByKey.set(k, item.genres);
    const adaptiveWeight =
      v3Opts.adaptiveBlend === false
        ? (v3Opts.weight ?? 0.25)
        : computeAdaptiveBlendWeight(ratings, genresByKey);

    const profileMatchedRatings = ratings.filter((r) => uniqueItems.has(r.key)).length;
    const profileEmbeddedCount = ratings.filter((r) => vectorsByKey.has(r.key)).length;

    const richCandidates = limitedCandidates as readonly RichCatalogItem[];
    const k = Math.min(10, Math.max(1, opts?.sliceSize ?? 10));
    const { v1Holdout, v2Holdout, v3Holdout, v3BeatsV2, meetsPromotionGate } = evaluateV3Shadow(
      richCandidates,
      vectorsByKey,
      ratings,
      quiz,
      k,
      adaptiveWeight,
      { profileCatalog: profileItems, v3Options: { ...v3Opts, normalization: norm }, nowMs }
    );
    if (isCancelled()) return null;

    // Build live active Taste v3 ranking via Rust/WASM ABI v5 kernels
    const dims = EMBEDDING_MODEL.dims;
    const v2Base = rankCandidatesV2(richCandidates, {
      quiz,
      ratings: [...ratings],
      profileCatalog: profileItems,
      watchedKeys: opts?.watchedKeys,
      dismissedKeys: opts?.dismissedKeys,
      shownCounts: opts?.shownCounts,
      explorationCount: 0,
      sliceSize: Math.max(24, richCandidates.length),
      nowMs,
      disableMmr: v3Opts.disableMmr,
    });

    const likedItems: RatedEmbedding[] = [];
    const trainVecs: Float32Array[] = [];
    const posW: number[] = [];
    const negW: number[] = [];
    const likedVecs: Float32Array[] = [];
    const likedW: number[] = [];

    for (const r of ratings) {
      const vec = vectorsByKey.get(r.key);
      const item = uniqueItems.get(r.key);
      if (!vec || !item) continue;
      const ageMs = r.timestampMs && Number.isFinite(r.timestampMs) ? Math.max(0, nowMs - r.timestampMs) : 0;
      const decay = Math.pow(0.5, ageMs / HALF_LIFE_MS);
      const srcW = r.source && r.source !== 'in-app' ? 0.7 : 1.0;
      const p = r.value >= 3.5 ? ((r.value - 2.5) / 2.5) * srcW * decay : 0;
      const n = r.value <= 2.5 ? ((3.0 - r.value) / 2.0) * srcW * decay : 0;
      trainVecs.push(vec);
      posW.push(p);
      negW.push(n);
      if (p > 0) {
        likedVecs.push(vec);
        likedW.push(p);
        likedItems.push({ key: r.key, title: item.title, rating: r.value, vector: vec });
      }
    }

    let blendedTopKeys: string[] = [];
    const sampleReasons: Record<string, string[]> = {};
    let v3ScoredItems: ScoredItem[] | undefined;

    if (likedVecs.length > 0 && v2Base.length > 0) {
      const tMatrix = new Float64Array(trainVecs.length * dims);
      for (let i = 0; i < trainVecs.length; i++) tMatrix.set(trainVecs[i]!, i * dims);
      const centroid = await rocchioCentroidWasm(
        trainVecs.length,
        dims,
        tMatrix,
        Float64Array.from(posW),
        Float64Array.from(negW),
        v3Opts.negWeight ?? 0.45
      );
      if (isCancelled()) return null;

      const candMatrix = new Float64Array(v2Base.length * dims);
      for (let i = 0; i < v2Base.length; i++) {
        const vec = vectorsByKey.get(v2Base[i]!.key);
        if (vec) candMatrix.set(vec, i * dims);
      }

      const centroidSims = await cosineBatch(v2Base.length, dims, candMatrix, centroid);
      if (isCancelled()) return null;
      const lMatrix = new Float64Array(likedVecs.length * dims);
      for (let i = 0; i < likedVecs.length; i++) lMatrix.set(likedVecs[i]!, i * dims);
      const localSims = await multiInterestMaxSimWasm(
        v2Base.length,
        likedVecs.length,
        dims,
        candMatrix,
        lMatrix,
        Float64Array.from(likedW),
        v3Opts.multiInterestTopK ?? 3
      );
      if (isCancelled()) return null;

      const combinedSims = new Float64Array(v2Base.length);
      for (let i = 0; i < v2Base.length; i++) {
        combinedSims[i] = vectorsByKey.has(v2Base[i]!.key)
          ? 0.65 * (centroidSims[i] ?? 0) + 0.35 * (localSims[i] ?? 0)
          : 0;
      }

      const v2Raw = Float64Array.from(v2Base.map((x) => x.rawScore));
      const v2Norm = norm === 'zscore'
        ? await zscoreBatchWasm(v2Raw)
        : norm === 'rank'
          ? await rankNormBatchWasm(v2Raw)
          : v2Raw;
      if (isCancelled()) return null;
      const sNorm = norm === 'zscore'
        ? await zscoreBatchWasm(combinedSims)
        : norm === 'rank'
          ? await rankNormBatchWasm(combinedSims)
          : combinedSims;
      if (isCancelled()) return null;

      const blendedScores = new Float64Array(v2Base.length);
      for (let i = 0; i < v2Base.length; i++) {
        blendedScores[i] = vectorsByKey.has(v2Base[i]!.key)
          ? blendV3Score(v2Norm[i] ?? 0, sNorm[i] ?? 0, adaptiveWeight, norm !== 'zscore')
          : v2Norm[i] ?? 0;
      }

      const order = v3Opts.disableMmr
        ? Uint32Array.from(
            Array.from({ length: v2Base.length }, (_, i) => i).sort((a, b) => (blendedScores[b] ?? 0) - (blendedScores[a] ?? 0))
          )
        : await mmrSelectWasm(v2Base.length, dims, blendedScores, candMatrix, 0.85, Math.min(24, v2Base.length));
      if (isCancelled()) return null;

      const finalOrder = [...order];
      blendedTopKeys = finalOrder.slice(0, k).map((idx) => v2Base[idx]!.key);

      v3ScoredItems = finalOrder.map((idx, rankIdx) => {
        const base = v2Base[idx]!;
        const score = blendedScores[idx] ?? base.rawScore;
        const matchPct = calibrateMatchV3(score, norm);
        const vec = vectorsByKey.get(base.key);
        const extraReasons = vec ? explainNearestLiked(vec, likedItems, 2) : [];
        if (extraReasons.length > 0 && rankIdx < 8) sampleReasons[base.key] = extraReasons;
        const converted = v2ToScoredItem(base, rankIdx, finalOrder.length);
        return {
          ...converted,
          matchPct,
          score,
          fit: (matchPct >= 74 ? 'strong' : matchPct >= 54 ? 'good' : 'stretch') as ScoredItem['fit'],
          reasons: [...extraReasons, ...converted.reasons].slice(0, 3),
        };
      });
    }

    if (isCancelled()) return null;
    const ild = intraListDiversity(blendedTopKeys, vectorsByKey);
    const summary: V3ShadowSummary = {
      modelRevision: EMBEDDING_MODEL.revision,
      textVersion: EMBEDDING_TEXT_VERSION,
      backend: activeBackend,
      shaderF16: activeShaderF16,
      normalization: norm,
      adaptiveWeight: Number(adaptiveWeight.toFixed(4)),
      evaluatedRatings: v3Holdout.evaluatedRatings,
      profileTotalRatings: ratings.length,
      profileMatchedRatings,
      profileEmbeddedCount,
      v1Holdout,
      v2Holdout,
      v3Holdout,
      v3BeatsV2,
      meetsPromotionGate,
      ild: Number(ild.toFixed(4)),
      blendedTopKeys,
      sampleReasons,
      cachedCount,
      computedCount,
      fallbackReason: null,
      timestampMs: Date.now(),
      v3ScoredItems,
    };

    updateTasteDiagnostics({
      state: 'ready',
      backend: activeBackend,
      shaderF16: activeShaderF16,
      fallbackReason: null,
      lastSummary: summary,
    });

    return summary;
  } finally {
    cleanupSignal();
  }
}

/** Privacy-safe JSON export containing aggregate evaluation metrics only
 * (zero titles, overviews, or raw ratings). */
export function formatShadowReportJson(summary: V3ShadowSummary): string {
  const clean = {
    format: 'moodsift-taste-diagnostics',
    formatVersion: 1,
    exportedAt: new Date(summary.timestampMs).toISOString(),
    model: EMBEDDING_MODEL.repo,
    modelRevision: summary.modelRevision,
    textVersion: summary.textVersion,
    backend: summary.backend,
    shaderF16: summary.shaderF16,
    normalization: summary.normalization,
    adaptiveWeight: summary.adaptiveWeight,
    profileTotalRatings: summary.profileTotalRatings,
    profileMatchedRatings: summary.profileMatchedRatings,
    profileEmbeddedCount: summary.profileEmbeddedCount,
    evaluatedRatings: summary.evaluatedRatings,
    v1Holdout: summary.v1Holdout,
    v2Holdout: summary.v2Holdout,
    v3Holdout: summary.v3Holdout,
    v3BeatsV2: summary.v3BeatsV2,
    meetsPromotionGate: summary.meetsPromotionGate,
    ild: summary.ild,
    cachedCount: summary.cachedCount,
    computedCount: summary.computedCount,
    fallbackReason: summary.fallbackReason,
  };
  return JSON.stringify(clean, null, 2);
}
