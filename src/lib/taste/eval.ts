// src/lib/taste/eval.ts
//
// Offline holdout evaluation for Taste Engine v2 (precision@k, NDCG@k, MAE).
// Runs entirely on the user's own ratings — zero network calls.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { rankCandidatesV2 } from './reference-v2.ts';
import type { HoldoutMetrics, RatingSignal, RichCatalogItem, TasteUserContext } from './spec.ts';

export interface RankedPrediction {
  readonly key: string;
  readonly matchPct: number;
}

/** Deterministic 3:1 holdout evaluator shared by v1 and v2 rankers. */
export function evaluateHoldoutWith(
  ratings: readonly RatingSignal[],
  k: number,
  rankTrain: (train: RatingSignal[]) => readonly RankedPrediction[]
): HoldoutMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  if (ratings.length < 4) {
    return { evaluatedRatings: 0, precisionAtK: 0, ndcgAtK: 0, mae: 0, k: safeK };
  }

  // Deterministic split: every 4th rating goes to holdout
  const train: RatingSignal[] = [];
  const holdout: RatingSignal[] = [];
  const holdoutMap = new Map<string, number>();

  for (let i = 0; i < ratings.length; i++) {
    const r = ratings[i]!;
    if (i % 4 === 3) {
      holdout.push(r);
      holdoutMap.set(r.key, r.value);
    } else {
      train.push(r);
    }
  }

  const holdoutRanked = rankTrain(train).filter((r) => holdoutMap.has(r.key));
  const topK = holdoutRanked.slice(0, safeK);
  let relevantInTopK = 0;
  let dcg = 0;

  for (let i = 0; i < topK.length; i++) {
    const actual = holdoutMap.get(topK[i]!.key) ?? 0;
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
    const actual = holdoutMap.get(r.key)!;
    // Map matchPct [1..99] -> [1.0..5.0] stars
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

/** Evaluates Taste Engine v2 via deterministic holdout split on ratings. */
export function evaluateHoldout(
  catalog: readonly RichCatalogItem[],
  ratings: readonly RatingSignal[],
  baseQuiz: TasteUserContext['quiz'],
  k = 10
): HoldoutMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  return evaluateHoldoutWith(ratings, safeK, (train) =>
    rankCandidatesV2(catalog, {
      quiz: { ...baseQuiz, era: 'any' },
      ratings: train,
      sliceSize: Math.max(safeK, catalog.length),
      explorationCount: 0,
    })
  );
}
