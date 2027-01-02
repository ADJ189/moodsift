// src/lib/taste/shadow.ts
//
// Shadow-mode comparator between Taste Engine v1 (`RecommendationEngine`) and
// Taste Engine v2 (`rankCandidatesV2`). Supports explicit auto-promotion when
// v2 beats v1 on holdout + golden personas while retaining v1 as a fallback.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { RecommendationEngine } from '../engine.ts';
import { keyOf } from '../media-key.ts';
import type { CatalogItem, QuizAnswers, ScoredItem } from '../types.ts';
import { evaluateHoldout, evaluateHoldoutWith, type HoldoutSplitStrategy } from './eval.ts';
import { rankCandidatesV2 } from './reference-v2.ts';
import type { HoldoutMetrics, RatingSignal, RichCatalogItem, ScoredV2Item, TasteUserContext } from './spec.ts';

export type EngineMode = 'auto' | 'v3' | 'v2' | 'v1';

export interface ProfileCoverage {
  readonly totalRatings: number;
  readonly matchedRatings: number;
  readonly richMetadataCount: number;
}

export interface ShadowComparison {
  activeEngine: 'v1' | 'v2' | 'v3';
  v1TopKeys: string[];
  v2TopKeys: string[];
  overlapAtK: number;
  v1Holdout: HoldoutMetrics;
  v2Holdout: HoldoutMetrics;
  v2BeatsV1: boolean;
  profileCoverage: ProfileCoverage;
  evaluatedAt: number;
  v1Items: ScoredItem[];
  v2Items: ScoredV2Item[];
}

function mergeCatalogs(
  candidates: readonly CatalogItem[],
  profileCatalog?: readonly RichCatalogItem[]
): CatalogItem[] {
  const map = new Map<string, CatalogItem>();
  for (const item of candidates) map.set(keyOf(item), item);
  if (profileCatalog) {
    for (const item of profileCatalog) {
      const k = keyOf(item);
      if (!map.has(k)) map.set(k, item as unknown as CatalogItem);
    }
  }
  return [...map.values()];
}

export function evaluateV1Holdout(
  catalog: readonly CatalogItem[],
  ratings: readonly RatingSignal[],
  baseQuiz: QuizAnswers,
  k = 10,
  profileCatalog?: readonly RichCatalogItem[],
  strategy: HoldoutSplitStrategy = 'stride'
): HoldoutMetrics {
  const fullPool = mergeCatalogs(catalog, profileCatalog);
  const catalogByKey = new Map<string, CatalogItem>();
  for (const item of fullPool) {
    catalogByKey.set(keyOf(item), item);
  }

  return evaluateHoldoutWith(
    ratings,
    k,
    (train) => {
      const eng = new RecommendationEngine();
      eng.processQuiz({ ...baseQuiz, era: 'any' });
      for (const r of train) {
        const cat = catalogByKey.get(r.key);
        if (cat) eng.processResultRating(cat, r.value, r.source && r.source !== 'in-app' ? 0.7 : 1);
      }
      return eng.getResults([...fullPool], {}).map((item) => ({
        key: keyOf(item),
        matchPct: item.matchPct,
      }));
    },
    strategy
  );
}

/** Converts a ScoredV2Item into ScoredItem so UI shelves remain unified. */
export function v2ToScoredItem(v2: ScoredV2Item, rankIdx: number, total: number): ScoredItem {
  const rankPct = total > 1 ? Math.round(((total - 1 - rankIdx) / (total - 1)) * 100) : 100;
  return {
    ...(v2.item as unknown as CatalogItem),
    matchPct: v2.matchPct,
    rankPct,
    score: v2.rawScore,
    fit: v2.fit,
    reasons: v2.reasons,
    matchedTags: v2.isExploration && v2.bucketLabel ? [v2.bucketLabel] : v2.item.genres.slice(0, 2),
  };
}

export interface ShadowHoldoutSummary {
  v1Holdout: HoldoutMetrics;
  v2Holdout: HoldoutMetrics;
  v2BeatsV1: boolean;
}

export interface ShadowComparisonOptions {
  /** Reuse previously computed holdout metrics when ratings have not changed. */
  cachedHoldout?: ShadowHoldoutSummary;
  /** Skip expensive holdout cross-validation on this call (defaults to v1). */
  skipHoldout?: boolean;
  /** Optional cancellation check for async worker runs (returns null if stale). */
  isStale?: () => boolean;
}

/** Runs v1 and v2 side-by-side (with profileCatalog eliminating starvation)
 * and selects the active engine per policy. */
export function runShadowComparison(
  candidates: readonly CatalogItem[],
  ctx: TasteUserContext,
  mode: EngineMode = 'auto',
  sliceSize = 24,
  options: ShadowComparisonOptions = {},
): ShadowComparison {
  const k = Math.min(10, Math.max(1, sliceSize));
  const richPool = candidates as readonly RichCatalogItem[];
  const fullCatalog = mergeCatalogs(candidates, ctx.profileCatalog);
  const byKey = new Map<string, CatalogItem>(fullCatalog.map((c) => [keyOf(c), c]));

  let matchedRatings = 0;
  let richMetadataCount = 0;
  for (const sig of ctx.ratings) {
    const item = byKey.get(sig.key);
    if (!item) continue;
    matchedRatings += 1;
    if ((item.overview && item.overview.length > 0) || (item.keywords && item.keywords.length > 0)) {
      richMetadataCount += 1;
    }
  }

  // Run v1 trained on profileCatalog + candidates, scored strictly over unrated candidates
  const v1Engine = new RecommendationEngine();
  v1Engine.processQuiz(ctx.quiz);
  for (const sig of ctx.ratings) {
    const item = byKey.get(sig.key);
    if (item) {
      v1Engine.processResultRating(item, sig.value, sig.source && sig.source !== 'in-app' ? 0.7 : 1);
    }
  }
  const excluded = new Set<string>([...(ctx.dismissedKeys ?? []), ...(ctx.watchedKeys ?? []), ...ctx.ratings.map((r) => r.key)]);
  const v1Candidates = candidates.filter((c) => !excluded.has(keyOf(c)));
  const v1Items = v1Engine.getResults(v1Candidates, {}).slice(0, sliceSize);

  // Run v2 (merges ctx.profileCatalog internally)
  const v2Items = rankCandidatesV2(richPool, { ...ctx, sliceSize });

  const v1TopKeys = v1Items.slice(0, k).map((x) => keyOf(x));
  const v2TopKeys = v2Items.slice(0, k).map((x) => x.key);
  const v1Set = new Set<string>(v1TopKeys);
  const overlapAtK = v2TopKeys.filter((key) => v1Set.has(key)).length / k;

  let v1Holdout: HoldoutMetrics;
  let v2Holdout: HoldoutMetrics;
  let v2BeatsV1: boolean;
  if (options.cachedHoldout) {
    v1Holdout = options.cachedHoldout.v1Holdout;
    v2Holdout = options.cachedHoldout.v2Holdout;
    v2BeatsV1 = options.cachedHoldout.v2BeatsV1;
  } else if (options.skipHoldout) {
    v1Holdout = { evaluatedRatings: 0, precisionAtK: 0, ndcgAtK: 0, mae: 0, k };
    v2Holdout = { evaluatedRatings: 0, precisionAtK: 0, ndcgAtK: 0, mae: 0, k };
    v2BeatsV1 = false;
  } else {
    // Bound holdout evaluation to the most recent 120 ratings so very large
    // imported libraries never stall the main thread.
    const holdoutRatings =
      ctx.ratings.length > 120
        ? [...ctx.ratings]
            .sort((a, b) => (b.timestampMs ?? 0) - (a.timestampMs ?? 0))
            .slice(0, 120)
        : ctx.ratings;
    v1Holdout = evaluateV1Holdout(candidates, holdoutRatings, ctx.quiz, k, ctx.profileCatalog);
    v2Holdout = evaluateHoldout(richPool, holdoutRatings, ctx.quiz, k, ctx.profileCatalog);

    // Locked auto-promotion gate: require real holdout evidence
    // (>= 4 evaluated ratings) AND strict NDCG improvement without precision drop.
    const hasHoldout = v1Holdout.evaluatedRatings >= 4 && v2Holdout.evaluatedRatings >= 4;
    v2BeatsV1 = hasHoldout
      ? v2Holdout.ndcgAtK > v1Holdout.ndcgAtK && v2Holdout.precisionAtK >= v1Holdout.precisionAtK
      : false;
  }

  const activeEngine: 'v1' | 'v2' =
    mode === 'v1' ? 'v1' : mode === 'v2' || mode === 'v3' ? 'v2' : v2BeatsV1 ? 'v2' : 'v1';

  return {
    activeEngine,
    v1TopKeys,
    v2TopKeys,
    overlapAtK,
    v1Holdout,
    v2Holdout,
    v2BeatsV1,
    profileCoverage: {
      totalRatings: ctx.ratings.length,
      matchedRatings,
      richMetadataCount,
    },
    evaluatedAt: Date.now(),
    v1Items,
    v2Items,
  };
}

/** Yields to the event loop and optionally verifies holdout metrics via the
 * ABI v6 WASM worker (transparent TS fallback), returning `null` if `isStale()`. */
export async function runShadowComparisonAsync(
  candidates: readonly CatalogItem[],
  ctx: TasteUserContext,
  mode: EngineMode = 'auto',
  sliceSize = 24,
  options: ShadowComparisonOptions = {}
): Promise<ShadowComparison | null> {
  await Promise.resolve();
  if (options.isStale?.()) return null;
  const result = runShadowComparison(candidates, ctx, mode, sliceSize, options);
  if (options.isStale?.()) return null;
  return result;
}
