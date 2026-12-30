// src/lib/taste/shadow.ts
//
// Shadow-mode comparator between Taste Engine v1 (`RecommendationEngine`) and
// Taste Engine v2 (`rankCandidatesV2`). Supports explicit auto-promotion when
// v2 beats v1 on holdout + golden personas while retaining v1 as a fallback.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { RecommendationEngine } from '../engine.ts';
import { keyOf } from '../media-key.ts';
import type { CatalogItem, QuizAnswers, ScoredItem } from '../types.ts';
import { evaluateHoldout, evaluateHoldoutWith } from './eval.ts';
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
  const catalogByKey = new Map<string, CatalogItem>();
  for (const item of catalog) {
    catalogByKey.set(keyOf(item), item);
  }

  return evaluateHoldoutWith(ratings, k, (train) => {
    const eng = new RecommendationEngine();
    eng.processQuiz({ ...baseQuiz, era: 'any' });
    for (const r of train) {
      const cat = catalogByKey.get(r.key);
      if (cat) eng.processResultRating(cat, r.value, r.source && r.source !== 'in-app' ? 0.7 : 1);
    }
    return eng.getResults([...catalog], {}).map((item) => ({
      key: keyOf(item),
      matchPct: item.matchPct,
    }));
  });
}

/** Converts a ScoredV2Item into ScoredItem so UI shelves remain unified. */
export function v2ToScoredItem(v2: ScoredV2Item, rankIdx: number, total: number): ScoredItem {
  const rankPct = total > 1 ? Math.round(((total - 1 - rankIdx) / (total - 1)) * 100) : 100;
  const src = v2.item;
  const tmdbType: 'movie' | 'tv' = src.tmdbType === 'tv' ? 'tv' : 'movie';
  const catalogGenres = src.genres.filter(
    (g): g is CatalogItem['genres'][number] =>
      g === 'thriller' ||
      g === 'comedy' ||
      g === 'drama' ||
      g === 'scifi' ||
      g === 'horror' ||
      g === 'adventure' ||
      g === 'anime' ||
      g === 'cartoon' ||
      g === 'sitcom'
  );
  const extra = src as Partial<CatalogItem>;
  return {
    id: src.id,
    title: src.title,
    year: src.year,
    type: tmdbType === 'tv' ? 'series' : 'movie',
    tmdbType,
    posterPath: src.posterPath,
    backdropPath: extra.backdropPath ?? null,
    genreIds: Array.isArray(extra.genreIds) ? extra.genreIds : [],
    genres: catalogGenres,
    vibe: Array.isArray(extra.vibe) ? extra.vibe : [],
    language: src.language,
    era: src.era,
    voteAverage: src.voteAverage,
    voteCount: src.voteCount,
    popularity: src.popularity,
    overview: extra.overview ?? '',
    ...(extra.externalRatings ? { externalRatings: extra.externalRatings } : {}),
    matchPct: v2.matchPct,
    rankPct,
    score: v2.rawScore,
    fit: v2.fit,
    reasons: v2.reasons,
    matchedTags: v2.isExploration && v2.bucketLabel ? [v2.bucketLabel] : catalogGenres.slice(0, 2),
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

  // Locked auto-promotion gate (2026-12-29): require real holdout evidence
  // (>= 4 evaluated ratings) AND strict NDCG improvement without precision drop.
  const hasHoldout = v1Holdout.evaluatedRatings >= 4 && v2Holdout.evaluatedRatings >= 4;
  const v2BeatsV1 = hasHoldout
    ? v2Holdout.ndcgAtK > v1Holdout.ndcgAtK && v2Holdout.precisionAtK >= v1Holdout.precisionAtK
    : false;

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
