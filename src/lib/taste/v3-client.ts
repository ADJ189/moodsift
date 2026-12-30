// src/lib/taste/v3-client.ts
//
// Lazy, strictly opt-in, SHADOW-ONLY Taste Engine v3 client.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.
//
// Invariants:
//   - `lightweight` AI mode returns immediately: zero Worker spawn, zero IDB open,
//     zero cache checks, zero network requests.
//   - Shares `defaultResourceGuard` (`heavy` / `ai`) with `llm.ts` so embedding
//     and explanation models never contend for RAM/CPU/WebGPU simultaneously.
//   - Terminates the embedding Worker after idle timeout to release ~34 MB weights.
//   - Never reorders visible Results in v1.15.0 (shadow evaluation metrics only).

import { getAiMode } from '../ai-settings.ts';
import { keyOf } from '../media-key.ts';
import { defaultResourceGuard } from '../resource-guard.ts';
import type { CatalogItem, QuizAnswers } from '../types.ts';
import { cosineBatchWasm } from '../wasm/coreBridge.ts';
import { getCachedEmbedding, setCachedEmbedding } from './embedding-cache.ts';
import type { EmbedResponse } from './embedding-worker.ts';
import {
  blendV3Score,
  buildEmbeddingText,
  buildProfileVector,
  cosineBatchTs,
  EMBEDDING_MODEL,
  explainNearestLiked,
  type EmbeddingSourceItem,
  type RatedEmbedding,
} from './embeddings.ts';
import { evaluateHoldoutWith } from './eval.ts';
import { rankCandidatesV2 } from './reference-v2.ts';
import type { HoldoutMetrics, RatingSignal, RichCatalogItem } from './spec.ts';

const EMBED_WORKER_IDLE_MS = 60_000;
const EMBED_TIMEOUT_MS = 45_000;
const MAX_ITEMS_PER_CALL = 32;

export interface V3ShadowSummary {
  readonly evaluatedRatings: number;
  readonly v2Holdout: HoldoutMetrics;
  readonly v3Holdout: HoldoutMetrics;
  readonly v3BeatsV2: boolean;
  readonly blendedTopKeys: string[];
  readonly sampleReasons: Record<string, string[]>;
  readonly cachedCount: number;
  readonly computedCount: number;
}

export interface V3ClientDeps {
  getMode?: () => string;
  readCache?: (key: string) => Promise<Float32Array | null>;
  writeCache?: (key: string, vec: Float32Array) => Promise<void>;
  embedTexts?: (texts: readonly string[], signal?: AbortSignal) => Promise<Float32Array[] | null>;
  cosineBatch?: (nItems: number, dims: number, matrix: Float64Array, query: Float64Array) => Promise<Float64Array>;
}

let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let nextReqId = 1;
const pending = new Map<number, (resp: EmbedResponse) => void>();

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
  }, EMBED_WORKER_IDLE_MS);
}

/** Terminates the embedding Worker immediately to free ONNX memory. */
export function terminateEmbeddingWorker(): void {
  clearIdleTimer();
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
  if (typeof Worker === 'undefined') return null;
  clearIdleTimer();
  if (!worker) {
    try {
      worker = new Worker(new URL('./embedding-worker.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (event: MessageEvent<EmbedResponse>) => {
        const data = event.data;
        if (!data || typeof data.id !== 'number') return;
        const resolve = pending.get(data.id);
        if (resolve) {
          pending.delete(data.id);
          resolve(data);
          scheduleIdleTerminate();
        }
      });
      worker.addEventListener('error', () => {
        clearIdleTimer();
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

async function defaultEmbedTexts(texts: readonly string[], signal?: AbortSignal): Promise<Float32Array[] | null> {
  if (texts.length === 0 || signal?.aborted) return null;
  return defaultResourceGuard
    .run(
      'heavy',
      'ai',
      async () => {
        const w = getWorker();
        if (!w || signal?.aborted) return null;
        const id = nextReqId++;
        return new Promise<Float32Array[] | null>((resolve) => {
          const onAbort = () => {
            pending.delete(id);
            terminateEmbeddingWorker();
            resolve(null);
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            pending.delete(id);
            scheduleIdleTerminate();
            resolve(null);
          }, EMBED_TIMEOUT_MS);
          pending.set(id, (resp) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(resp.ok ? resp.vectors : null);
          });
          w.postMessage({ id, kind: 'embed-batch', texts: [...texts] });
        });
      },
      { signal, timeoutMs: EMBED_TIMEOUT_MS + 2000 }
    )
    .catch(() => null);
}

/** Pure holdout comparator between Taste v2 and embedding-blended Taste v3. */
export function evaluateV3Shadow(
  candidates: readonly RichCatalogItem[],
  vectorsByKey: ReadonlyMap<string, Float32Array>,
  ratings: readonly RatingSignal[],
  quiz: QuizAnswers,
  k = 10,
  weight = 0.25
): { v2Holdout: HoldoutMetrics; v3Holdout: HoldoutMetrics; v3BeatsV2: boolean } {
  const byKey = new Map<string, RichCatalogItem>(candidates.map((c) => [keyOf(c), c]));
  const v2Holdout = evaluateHoldoutWith(ratings, k, (train) =>
    rankCandidatesV2(candidates, { quiz, ratings: train, explorationCount: 0 }).map((x) => ({
      key: x.key,
      matchPct: x.matchPct,
    }))
  );
  const v3Holdout = evaluateHoldoutWith(ratings, k, (train) => {
    const ratedEmbeds: RatedEmbedding[] = [];
    for (const r of train) {
      const vec = vectorsByKey.get(r.key);
      const item = byKey.get(r.key);
      if (vec && item) {
        ratedEmbeds.push({ key: r.key, title: item.title, rating: r.value, vector: vec });
      }
    }
    const profileVec = buildProfileVector(ratedEmbeds, EMBEDDING_MODEL.dims);
    const v2Ranked = rankCandidatesV2(candidates, { quiz, ratings: train, explorationCount: 0 });
    if (!profileVec) {
      return v2Ranked.map((x) => ({ key: x.key, matchPct: x.matchPct }));
    }
    const present = v2Ranked.filter((x) => vectorsByKey.has(x.key));
    const matrix = new Float64Array(present.length * EMBEDDING_MODEL.dims);
    for (let i = 0; i < present.length; i++) {
      matrix.set(vectorsByKey.get(present[i]!.key)!, i * EMBEDDING_MODEL.dims);
    }
    const sims = cosineBatchTs(present.length, EMBEDDING_MODEL.dims, matrix, profileVec);
    const simByKey = new Map<string, number>();
    for (let i = 0; i < present.length; i++) {
      simByKey.set(present[i]!.key, sims[i] ?? 0);
    }
    return v2Ranked
      .map((x) => {
        const sim = simByKey.get(x.key);
        const score = sim !== undefined ? blendV3Score(x.rawScore, sim, weight) : x.rawScore;
        return { key: x.key, matchPct: x.matchPct, score };
      })
      .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.key.localeCompare(b.key)))
      .map(({ key, matchPct }) => ({ key, matchPct }));
  });

  const hasHoldout = v2Holdout.evaluatedRatings >= 4 && v3Holdout.evaluatedRatings >= 4;
  const v3BeatsV2 = hasHoldout
    ? v3Holdout.ndcgAtK > v2Holdout.ndcgAtK && v3Holdout.precisionAtK >= v2Holdout.precisionAtK
    : false;
  return { v2Holdout, v3Holdout, v3BeatsV2 };
}

function toSourceItem(item: CatalogItem): EmbeddingSourceItem {
  return {
    key: keyOf(item),
    title: item.title,
    genres: item.genres,
    overview: item.overview,
  };
}

/** Runs Taste v3 shadow evaluation strictly in the background.
 * Returns null immediately in `lightweight` mode or when `< 4` rated titles exist. */
export async function runV3ShadowEvaluation(
  candidates: readonly CatalogItem[],
  ratings: readonly RatingSignal[],
  quiz: QuizAnswers,
  opts?: { signal?: AbortSignal; deps?: V3ClientDeps; sliceSize?: number }
): Promise<V3ShadowSummary | null> {
  const deps = opts?.deps;
  const mode = deps?.getMode ? deps.getMode() : getAiMode();
  if (mode === 'lightweight' || opts?.signal?.aborted) return null;
  if (ratings.length < 4 || candidates.length === 0) return null;

  const readCache = deps?.readCache ?? getCachedEmbedding;
  const writeCache = deps?.writeCache ?? setCachedEmbedding;
  const embedTexts = deps?.embedTexts ?? defaultEmbedTexts;
  const cosineBatch = deps?.cosineBatch ?? cosineBatchWasm;

  const limited = candidates.slice(0, MAX_ITEMS_PER_CALL);
  const vectorsByKey = new Map<string, Float32Array>();
  const missing: CatalogItem[] = [];
  let cachedCount = 0;

  for (const item of limited) {
    if (opts?.signal?.aborted) return null;
    const key = keyOf(item);
    const cached = await readCache(key);
    if (cached && cached.length === EMBEDDING_MODEL.dims) {
      vectorsByKey.set(key, cached);
      cachedCount += 1;
    } else {
      missing.push(item);
    }
  }

  let computedCount = 0;
  if (missing.length > 0 && !opts?.signal?.aborted) {
    const texts = missing.map((item) => buildEmbeddingText(toSourceItem(item)));
    const vectors = await embedTexts(texts, opts?.signal);
    if (!vectors || vectors.length !== missing.length || opts?.signal?.aborted) {
      return null;
    }
    for (let i = 0; i < missing.length; i++) {
      const vec = vectors[i];
      if (!vec || vec.length !== EMBEDDING_MODEL.dims) continue;
      const key = keyOf(missing[i]!);
      vectorsByKey.set(key, vec);
      computedCount += 1;
      await writeCache(key, vec);
    }
  }

  if (opts?.signal?.aborted || vectorsByKey.size < 4) return null;

  const richCandidates = limited as readonly RichCatalogItem[];
  const k = Math.min(10, Math.max(1, opts?.sliceSize ?? 10));
  const { v2Holdout, v3Holdout, v3BeatsV2 } = evaluateV3Shadow(richCandidates, vectorsByKey, ratings, quiz, k);

  const byKey = new Map<string, CatalogItem>(limited.map((c) => [keyOf(c), c]));
  const liked: RatedEmbedding[] = [];
  for (const r of ratings) {
    const vec = vectorsByKey.get(r.key);
    const item = byKey.get(r.key);
    if (r.value >= 4 && vec && item) {
      liked.push({ key: r.key, title: item.title, rating: r.value, vector: vec });
    }
  }
  const profileVec = buildProfileVector(liked, EMBEDDING_MODEL.dims);
  let blendedTopKeys: string[] = [];
  const sampleReasons: Record<string, string[]> = {};

  if (profileVec) {
    const embeddedItems = limited.filter((c) => vectorsByKey.has(keyOf(c)));
    const matrix = new Float64Array(embeddedItems.length * EMBEDDING_MODEL.dims);
    for (let i = 0; i < embeddedItems.length; i++) {
      matrix.set(vectorsByKey.get(keyOf(embeddedItems[i]!))!, i * EMBEDDING_MODEL.dims);
    }
    const sims = await cosineBatch(embeddedItems.length, EMBEDDING_MODEL.dims, matrix, profileVec);
    const scored = embeddedItems
      .map((item, i) => ({ key: keyOf(item), sim: sims[i] ?? 0 }))
      .sort((a, b) => (b.sim !== a.sim ? b.sim - a.sim : a.key.localeCompare(b.key)));
    blendedTopKeys = scored.slice(0, k).map((x) => x.key);
    for (const s of scored.slice(0, 5)) {
      const vec = vectorsByKey.get(s.key);
      if (!vec) continue;
      const reasons = explainNearestLiked(vec, liked, 2);
      if (reasons.length > 0) sampleReasons[s.key] = reasons;
    }
  }

  return {
    evaluatedRatings: v3Holdout.evaluatedRatings,
    v2Holdout,
    v3Holdout,
    v3BeatsV2,
    blendedTopKeys,
    sampleReasons,
    cachedCount,
    computedCount,
  };
}
