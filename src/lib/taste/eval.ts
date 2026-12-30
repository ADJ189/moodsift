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

export interface FullPoolMetrics {
  readonly evaluatedRatings: number;
  readonly precisionAtK: number;
  readonly recallAtK: number;
  readonly ndcgAtK: number;
  readonly ndcgAt24: number;
  readonly mae: number;
  readonly pairwiseAccuracy: number;
  readonly ild: number;
  readonly catalogueCoverage: number;
  readonly k: number;
  readonly poolSize: number;
  readonly relevantCount: number;
}

export type HoldoutSplitStrategy = 'stride' | 'temporal' | 'kfold';

export function splitRatings(
  ratings: readonly RatingSignal[],
  strategy: HoldoutSplitStrategy = 'stride',
  foldIndex = 0,
  numFolds = 5
): { train: RatingSignal[]; holdout: RatingSignal[] } {
  const train: RatingSignal[] = [];
  const holdout: RatingSignal[] = [];
  if (ratings.length < 4) return { train: [...ratings], holdout };

  if (strategy === 'temporal') {
    const withTs = ratings.every((r) => typeof r.timestampMs === 'number' && Number.isFinite(r.timestampMs));
    const ordered = withTs
      ? [...ratings].sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0))
      : [...ratings];
    const splitIdx = Math.max(1, Math.min(ordered.length - 1, Math.floor(ordered.length * 0.75)));
    return { train: ordered.slice(0, splitIdx), holdout: ordered.slice(splitIdx) };
  }

  if (strategy === 'kfold') {
    const safeFolds = Math.max(2, Math.min(10, Math.trunc(numFolds)));
    const safeFold = ((foldIndex % safeFolds) + safeFolds) % safeFolds;
    const loved = ratings.filter((r) => r.value >= 3.5);
    const other = ratings.filter((r) => r.value < 3.5);
    for (const bucket of [loved, other]) {
      for (let i = 0; i < bucket.length; i++) {
        if (i % safeFolds === safeFold) holdout.push(bucket[i]!);
        else train.push(bucket[i]!);
      }
    }
    return { train, holdout };
  }

  // Deterministic stride split: every 4th rating goes to holdout
  for (let i = 0; i < ratings.length; i++) {
    const r = ratings[i]!;
    if (i % 4 === 3) holdout.push(r);
    else train.push(r);
  }
  return { train, holdout };
}

export function pairwiseAccuracy(
  rankedKeys: readonly string[],
  truth: ReadonlyMap<string, number>
): number {
  const present = rankedKeys.filter((k) => truth.has(k));
  let pairs = 0;
  let correct = 0;
  for (let i = 0; i < present.length; i++) {
    const ri = truth.get(present[i]!)!;
    for (let j = i + 1; j < present.length; j++) {
      const rj = truth.get(present[j]!)!;
      if (ri === rj) continue;
      pairs += 1;
      if (ri > rj) correct += 1;
    }
  }
  return pairs > 0 ? correct / pairs : 0.5;
}

export function intraListDiversity(
  keys: readonly string[],
  vectorsByKey: ReadonlyMap<string, ArrayLike<number>>
): number {
  let simSum = 0;
  let count = 0;
  for (let i = 0; i < keys.length; i++) {
    const va = vectorsByKey.get(keys[i]!);
    if (!va) continue;
    for (let j = i + 1; j < keys.length; j++) {
      const vb = vectorsByKey.get(keys[j]!);
      if (!vb) continue;
      const dims = Math.min(va.length, vb.length);
      let dot = 0; let na = 0; let nb = 0;
      for (let d = 0; d < dims; d++) {
        const av = va[d] ?? 0; const bv = vb[d] ?? 0;
        dot += av * bv; na += av * av; nb += bv * bv;
      }
      const den = Math.sqrt(na) * Math.sqrt(nb);
      if (den > 1e-9) { simSum += dot / den; count += 1; }
    }
  }
  return count > 0 ? 1 - simSum / count : 0;
}

/** Deterministic within-holdout evaluator shared by v1, v2, and v3 rankers.
 *
 * Metric semantics:
 *   - `ndcgAtK` is within-holdout (`H-NDCG@k`): the ranked list is filtered to
 *     holdout keys before top-k, so unrated negatives cannot displace holdout
 *     titles. Ideal DCG is computed from the holdout ratings only.
 *   - `precisionAtK` is within-holdout (`H-P@k`) and divides by `k` even when
 *     fewer than `k` holdout titles were evaluated. The denominator is kept
 *     stable for comparability with historical numbers; use
 *     `evaluateFullPoolWith` for discovery precision against the full pool.
 */
export function evaluateHoldoutWith(
  ratings: readonly RatingSignal[],
  k: number,
  rankTrain: (train: RatingSignal[]) => readonly RankedPrediction[],
  strategy: HoldoutSplitStrategy = 'stride'
): HoldoutMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  if (ratings.length < 4) {
    return { evaluatedRatings: 0, precisionAtK: 0, ndcgAtK: 0, mae: 0, k: safeK };
  }

  const { train, holdout } = splitRatings(ratings, strategy);
  const holdoutMap = new Map<string, number>(holdout.map((h) => [h.key, h.value]));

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
    precisionAtK: safeK > 0 ? relevantInTopK / safeK : 0,
    ndcgAtK: idcg > 0 ? dcg / idcg : 0,
    mae: holdoutRanked.length > 0 ? absErrSum / holdoutRanked.length : 0,
    k: safeK,
  };
}

function dcgAtK(ranked: readonly RankedPrediction[], truth: ReadonlyMap<string, number>, k: number): number {
  let dcg = 0;
  const top = ranked.slice(0, k);
  for (let i = 0; i < top.length; i++) {
    const actual = truth.get(top[i]!.key);
    if (actual === undefined) continue;
    const rel = Math.max(0, actual - 2.5);
    dcg += (Math.pow(2, rel) - 1) / Math.log2(i + 2);
  }
  return dcg;
}

function idealDcgAtK(holdout: readonly RatingSignal[], k: number): number {
  const rels = holdout
    .map((h) => Math.max(0, h.value - 2.5))
    .sort((a, b) => b - a)
    .slice(0, k);
  let idcg = 0;
  for (let i = 0; i < rels.length; i++) {
    idcg += (Math.pow(2, rels[i]!) - 1) / Math.log2(i + 2);
  }
  return idcg;
}

/** Full-pool discovery evaluator. `rankTrain` must rank the entire candidate
 * pool (including unrated negatives and holdout titles) with training titles
 * excluded; this function defensively removes training keys and duplicate keys
 * while preserving first-seen order.
 *
 * Metric semantics:
 *   - `precisionAtK` divides by `k` (full-pool `P@k`); a short pool therefore
 *     cannot exceed `poolSize / k`.
 *   - `recallAtK` divides by the number of holdout titles rated >= 3.5.
 *   - `ndcgAtK` / `ndcgAt24` use unrated negatives as non-relevant.
 *   - `catalogueCoverage` is distinct top-k keys divided by unique pool size.
 */
export function evaluateFullPoolWith(
  ratings: readonly RatingSignal[],
  k: number,
  rankTrain: (train: RatingSignal[]) => readonly RankedPrediction[],
  opts: {
    strategy?: HoldoutSplitStrategy;
    vectorsByKey?: ReadonlyMap<string, ArrayLike<number>>;
    kLong?: number;
    foldIndex?: number;
    numFolds?: number;
  } = {}
): FullPoolMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  const safeKLong = Math.max(safeK, Math.min(opts.kLong ?? 24, 50));
  if (ratings.length < 4) {
    return {
      evaluatedRatings: 0,
      precisionAtK: 0,
      recallAtK: 0,
      ndcgAtK: 0,
      ndcgAt24: 0,
      mae: 0,
      pairwiseAccuracy: 0.5,
      ild: 0,
      catalogueCoverage: 0,
      k: safeK,
      poolSize: 0,
      relevantCount: 0,
    };
  }

  const { train, holdout } = splitRatings(
    ratings,
    opts.strategy ?? 'stride',
    opts.foldIndex ?? 0,
    opts.numFolds ?? 5
  );
  const trainKeys = new Set(train.map((r) => r.key));
  const holdoutMap = new Map<string, number>(holdout.map((h) => [h.key, h.value]));

  const seen = new Set<string>();
  const ranked: RankedPrediction[] = [];
  for (const pred of rankTrain(train)) {
    if (trainKeys.has(pred.key) || seen.has(pred.key)) continue;
    seen.add(pred.key);
    ranked.push(pred);
  }

  const topK = ranked.slice(0, safeK);
  const relevantCount = holdout.filter((h) => h.value >= 3.5).length;
  let relevantInTopK = 0;
  for (const pred of topK) {
    if ((holdoutMap.get(pred.key) ?? 0) >= 3.5) relevantInTopK += 1;
  }

  const idcgK = idealDcgAtK(holdout, safeK);
  const idcgLong = idealDcgAtK(holdout, safeKLong);

  let absErrSum = 0;
  let evaluatedRatings = 0;
  for (const pred of ranked) {
    const actual = holdoutMap.get(pred.key);
    if (actual === undefined) continue;
    const predicted = 1 + (pred.matchPct / 100) * 4;
    absErrSum += Math.abs(predicted - actual);
    evaluatedRatings += 1;
  }

  const topKKeys = topK.map((p) => p.key);
  return {
    evaluatedRatings,
    precisionAtK: relevantInTopK / safeK,
    recallAtK: relevantCount > 0 ? relevantInTopK / relevantCount : 0,
    ndcgAtK: idcgK > 0 ? dcgAtK(ranked, holdoutMap, safeK) / idcgK : 0,
    ndcgAt24: idcgLong > 0 ? dcgAtK(ranked, holdoutMap, safeKLong) / idcgLong : 0,
    mae: evaluatedRatings > 0 ? absErrSum / evaluatedRatings : 0,
    pairwiseAccuracy: pairwiseAccuracy(ranked.map((p) => p.key), holdoutMap),
    ild: opts.vectorsByKey ? intraListDiversity(topKKeys, opts.vectorsByKey) : 0,
    catalogueCoverage: ranked.length > 0 ? new Set(topKKeys).size / ranked.length : 0,
    k: safeK,
    poolSize: ranked.length,
    relevantCount,
  };
}

/** Evaluates Taste Engine v2 via deterministic holdout split on ratings. */
export function evaluateHoldout(
  catalog: readonly RichCatalogItem[],
  ratings: readonly RatingSignal[],
  baseQuiz: TasteUserContext['quiz'],
  k = 10,
  profileCatalog?: readonly RichCatalogItem[],
  strategy: HoldoutSplitStrategy = 'stride'
): HoldoutMetrics {
  const safeK = Math.max(1, Math.min(k, 50));
  const combined = new Map<string, RichCatalogItem>();
  for (const item of catalog) combined.set(`${item.tmdbType === 'tv' ? 'tv' : 'movie'}:${item.id}`, item);
  if (profileCatalog) {
    for (const item of profileCatalog) {
      const kItem = `${item.tmdbType === 'tv' ? 'tv' : 'movie'}:${item.id}`;
      if (!combined.has(kItem)) combined.set(kItem, item);
    }
  }
  const pool = [...combined.values()];
  return evaluateHoldoutWith(
    ratings,
    safeK,
    (train) =>
      rankCandidatesV2(pool, {
        quiz: { ...baseQuiz, era: 'any' },
        ratings: train,
        sliceSize: Math.max(safeK, pool.length),
        explorationCount: 0,
      }),
    strategy
  );
}
