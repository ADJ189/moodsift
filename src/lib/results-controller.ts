// src/lib/results-controller.ts
//
// Pure controller helpers extracted from `ResultsScreen.svelte`.
// Zero Svelte imports, Node 26 strip-only safe.

import type { EngineMode } from './taste/shadow.ts';
import type { RatingSignal } from './taste/spec.ts';
import type { CatalogItem, Genre, QuizAnswers } from './types.ts';

/** Builds a stable cache key for holdout evaluation reuse inside `ResultsScreen`. */
export function buildHoldoutFingerprint(
  configuredMode: EngineMode,
  quizAnswers: QuizAnswers,
  signals: readonly RatingSignal[]
): string {
  const tail = signals.slice(-12).map((s) => `${s.key}=${s.value}`).join(',');
  return `${configuredMode}:${quizAnswers.mood ?? ''}:${quizAnswers.vibe ?? ''}:${quizAnswers.era ?? ''}:${signals.length}:${tail}`;
}

/** Extracts top liked genres & recent loved seed titles from Taste Memory history. */
export function extractRecallSeeds(
  hist: readonly { item: CatalogItem; rating: number; ratedAt: number }[],
  maxGenres = 2,
  maxSeeds = 2
): {
  topHistoryGenres: Genre[];
  lovedSeeds: { id: number; tmdbType: 'movie' | 'tv' }[];
} {
  const genreTally = new Map<string, number>();
  for (const h of hist) {
    if (h.rating < 4) continue;
    for (const g of h.item.genres) genreTally.set(g, (genreTally.get(g) ?? 0) + (h.rating - 3));
  }
  const topHistoryGenres = [...genreTally.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxGenres)
    .map(([g]) => g) as Genre[];
  const lovedSeeds = [...hist]
    .filter((h) => h.rating >= 4.5)
    .sort((a, b) => b.ratedAt - a.ratedAt)
    .slice(0, maxSeeds)
    .map((h) => ({ id: h.item.id, tmdbType: h.item.tmdbType }));
  return { topHistoryGenres, lovedSeeds };
}
