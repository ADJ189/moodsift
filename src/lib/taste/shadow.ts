// src/lib/taste/shadow.ts
//
// Shadow-mode comparator between Taste Engine v1 (`RecommendationEngine`) and
// Taste Engine v2 (`rankCandidatesV2`). Supports explicit auto-promotion when
// v2 beats v1 on holdout + golden personas while retaining v1 as a fallback.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { RecommendationEngine } from '../engine.ts';
import { keyOf } from '../media-key.ts';
import type { CatalogItem, QuizAnswers, ScoredItem } from '../types.ts';
import { evaluateHoldout } from './eval.ts';
import { rankCandidatesV2 } from './reference-v2.ts';
import type { HoldoutMetrics, RatingSignal, RichCatalogItem, ScoredV2Item, TasteUserContext } from './spec.ts';

export type EngineMode = 'auto' | 'v2' | 'v1';

export interface ShadowComparison {
  activeEngine: 'v1' | 'v2';
  v1TopKeys: string[];
  v2TopKeys: string[];
  overlapAtK: number;
  v1Holdout: HoldoutMetrics;
  v2Holdout: HoldoutMetrics;
  v2BeatsV1: boolean;
  v1Items: ScoredItem[];
  v2Items: ScoredV2Item[];
}

export function evaluateV1Holdout(
  catalog: readonly CatalogItem[],
  ratings: readonly RatingSignal[],
  baseQuiz: QuizAnswers,
  k = 10
): HoldoutMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  if (ratings.length < 4) {
    return { evaluatedRatings: 0, precisionAtK: 0, ndcgAtK: 0, mae: 0, k: safeK };
  }

  const catalogByKey = new Map<string, CatalogItem>();
  for (const item of catalog) {
    catalogByKey.set(keyOf(item), item);
  }

  const train: { item: CatalogItem; rating: number }[] = [];
  const holdout: RatingSignal[] = [];
  const holdoutMap = new Map<string, number>();

  for (let i = 0; i < ratings.length; i++) {
    const r = ratings[i]!;
    if (i % 4 === 3) {
      holdout.push(r);
      holdoutMap.set(r.key, r.value);
    } else {
      const cat = catalogByKey.get(r.key);
      if (cat) train.push({ item: cat, rating: r.value });
    }
  }

  const eng = new RecommendationEngine();
  eng.processQuiz({ ...baseQuiz, era: 'any' });
  for (const t of train) eng.processResultRating(t.item, t.rating);

  const ranked = eng.getResults([...catalog], {});
  const holdoutRanked = ranked.filter((r) => holdoutMap.has(keyOf(r)));
  const topK = holdoutRanked.slice(0, safeK);

  let relevantInTopK = 0;
  let dcg = 0;
  for (let i = 0; i < topK.length; i++) {
    const actual = holdoutMap.get(keyOf(topK[i]!)) ?? 0;
    if (actual >= 3.5) relevantInTopK += 1;
    const rel = Math.max(0, actual - 2.5);
    dcg += (Math.pow(2, rel) - 1) / Math.log2(i + 2);
  }

  const idealRels = holdout
    .map((h) => Math.max(0, h.value - 2.5))
    .sort((a, b) => b - a)
    .slice(0, safeK);
  let idcg = 0;
  for (let i = 0; i < idealRels.length; i++) {
    idcg += (Math.pow(2, idealRels[i]!) - 1) / Math.log2(i + 2);
  }

  let absErrSum = 0;
  for (const r of holdoutRanked) {
    const actual = holdoutMap.get(keyOf(r))!;
    const predicted = 1 + (r.matchPct / 100) * 4;
    absErrSum += Math.abs(predicted - actual);
  }

  return {
    evaluatedRatings: holdoutRanked.length,
    precisionAtK: topK.length > 0 ? relevantInTopK / topK.length : 0,
    ndcgAtK: idcg > 0 ? dcg / idcg : 0,
    mae: holdoutRanked.length > 0 ? absErrSum / holdoutRanked.length : 0,
    k: safeK,
  };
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

/** Runs v1 and v2 side-by-side and selects the active engine per policy. */
export function runShadowComparison(
  candidates: readonly CatalogItem[],
  ctx: TasteUserContext,
  mode: EngineMode = 'auto',
  sliceSize = 24
): ShadowComparison {
  const k = Math.min(10, Math.max(1, sliceSize));
  const richPool = candidates as readonly RichCatalogItem[];

  // Run v1
  const v1Engine = new RecommendationEngine();
  v1Engine.processQuiz(ctx.quiz);
  const byKey = new Map<string, CatalogItem>();
  for (const c of candidates) byKey.set(keyOf(c), c);
  for (const sig of ctx.ratings) {
    const item = byKey.get(sig.key);
    if (item) {
      v1Engine.processResultRating(item, sig.value, sig.source && sig.source !== 'in-app' ? 0.7 : 1);
    }
  }
  const v1Items = v1Engine.getResults([...candidates], {}).slice(0, sliceSize);

  // Run v2
  const v2Items = rankCandidatesV2(richPool, { ...ctx, sliceSize });

  const v1TopKeys = v1Items.slice(0, k).map((x) => keyOf(x));
  const v2TopKeys = v2Items.slice(0, k).map((x) => x.key);
  const v1Set = new Set<string>(v1TopKeys);
  const overlapAtK = v2TopKeys.filter((key) => v1Set.has(key)).length / k;

  const v1Holdout = evaluateV1Holdout(candidates, ctx.ratings, ctx.quiz, k);
  const v2Holdout = evaluateHoldout(richPool, ctx.ratings, ctx.quiz, k);

  // Auto-promotion gate: v2 wins when it ties or beats v1 on NDCG & precision
  // (or when insufficient holdout ratings exist, v2 wins for expanded genres,
  // MMR diversity, and deterministic labelled exploration).
  const hasHoldout = v1Holdout.evaluatedRatings >= 1 && v2Holdout.evaluatedRatings >= 1;
  const v2BeatsV1 = hasHoldout
    ? v2Holdout.ndcgAtK >= v1Holdout.ndcgAtK && v2Holdout.precisionAtK >= v1Holdout.precisionAtK
    : true;

  const activeEngine: 'v1' | 'v2' =
    mode === 'v1' ? 'v1' : mode === 'v2' ? 'v2' : v2BeatsV1 ? 'v2' : 'v1';

  return {
    activeEngine,
    v1TopKeys,
    v2TopKeys,
    overlapAtK,
    v1Holdout,
    v2Holdout,
    v2BeatsV1,
    v1Items,
    v2Items,
  };
}
