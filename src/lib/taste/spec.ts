// src/lib/taste/spec.ts
//
// Canonical Taste Engine v2 specification & types.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.
//
// Invariants:
//   - Deterministic ranking (seeded exploration only; zero Math.random())
//   - Era is a HARD filter, not a scoring nudge
//   - Composite media keys (`movie:123` / `tv:123`) everywhere
//   - Exploration slice is explicitly labelled (default ~2 of 24 picks)

import type { CatalogItem, Era, QuizAnswers } from '../types.ts';

export const TASTE_ENGINE_V2_VERSION = 2;

export const DEFAULT_EXPLORATION_COUNT = 2;
export const DEFAULT_SLICE_SIZE = 24;

/** Expanded canonical genre taxonomy (restores romance, crime, family,
 * documentary, history, music, western; separates fantasy, war, mystery). */
export const EXPANDED_GENRES = [
  'action',
  'adventure',
  'animation',
  'anime',
  'cartoon',
  'comedy',
  'crime',
  'documentary',
  'drama',
  'family',
  'fantasy',
  'history',
  'horror',
  'music',
  'mystery',
  'romance',
  'scifi',
  'sitcom',
  'thriller',
  'war',
  'western',
] as const;

export type ExpandedGenre = (typeof EXPANDED_GENRES)[number];

export const TMDB_GENRE_ID_MAP: Readonly<Record<number, ExpandedGenre>> = {
  28: 'action',
  12: 'adventure',
  16: 'animation',
  35: 'comedy',
  80: 'crime',
  99: 'documentary',
  18: 'drama',
  10751: 'family',
  14: 'fantasy',
  36: 'history',
  27: 'horror',
  10402: 'music',
  9648: 'mystery',
  10749: 'romance',
  878: 'scifi',
  53: 'thriller',
  10752: 'war',
  37: 'western',
  10759: 'action',
  10762: 'family',
  10763: 'documentary',
  10764: 'documentary',
  10765: 'scifi',
  10766: 'drama',
  10767: 'comedy',
  10768: 'war',
};

export interface RichCatalogItem extends Omit<CatalogItem, 'genres' | 'vibe'> {
  genres: string[];
  vibe: string[];
  keywords?: string[];
  runtimeMin?: number;
  episodeCount?: number;
  seasonCount?: number;
  certification?: string;
  studios?: string[];
  networks?: string[];
  collectionId?: number;
  collectionName?: string;
  peopleIds?: number[];
  directorIds?: number[];
  actorIds?: number[];
  providerIds?: number[];
  isShortForm?: boolean;
  isSpecial?: boolean;
}

export interface RatingSignal {
  key: string;
  /** Half-star precision 0.5–5.0 (finite). */
  value: number;
  timestampMs?: number;
  source?: 'in-app' | 'letterboxd' | 'imdb';
}

export type TasteV3Normalization = 'raw' | 'zscore' | 'rank';
export type EmbeddingTextTemplate = 'full' | 'overview-only' | 'genres-overview' | 'no-title';

export interface TasteV3Options {
  normalization?: TasteV3Normalization;
  weight?: number;
  adaptiveBlend?: boolean;
  useNegativeCentroid?: boolean;
  negWeight?: number;
  useMultiInterest?: boolean;
  multiInterestTopK?: number;
  recencyHalfLifeDays?: number | null;
  profileCutoff?: number | 'centered';
  template?: EmbeddingTextTemplate;
  disableMmr?: boolean;
}

export interface V2ScoringWeights {
  readonly keywordWeight: number;
  readonly directorWeight: number;
  readonly actorWeight: number;
  readonly decadeWeight: number;
  readonly runtimeWeight: number;
  readonly popularityWeight: number;
}

export interface TasteUserContext {
  quiz: QuizAnswers;
  ratings: RatingSignal[];
  /** Separate profile catalog (history/watched/seed items) so engines train
   * on rated titles even when those titles are excluded from `candidates`. */
  profileCatalog?: readonly RichCatalogItem[];
  watchlistKeys?: string[];
  watchedKeys?: string[];
  dismissedKeys?: string[]; // "Not for me"
  /** Session-only impression counts (never persisted/uploaded) for gentle fatigue. */
  shownCounts?: Readonly<Record<string, number>>;
  favoritePeopleIds?: number[];
  nowMs?: number;
  sessionSeed?: number;
  explorationCount?: number;
  sliceSize?: number;
  disableMmr?: boolean;
  /** Optional ABI v6 weight overrides (used by Wave 6 ablations). */
  weights?: Partial<V2ScoringWeights>;
  spaceIntent?: {
    label: string;
    boostedGenres?: ExpandedGenre[];
    penalizedGenres?: ExpandedGenre[];
    maxCertificationRank?: number;
    eraOverride?: Era;
  };
}

export interface TasteFeatureVector {
  genres: Float64Array; // length = EXPANDED_GENRES.length
  bayesianQuality: number; // [0, 1]
  popularityNorm: number; // [0, 1]
  decadeNorm: number; // [0, 1] (1920..2030)
  runtimeNorm: number; // [0, 1] (0..240m)
  isSeries: number; // 0 or 1
}

export interface ScoredV2Item {
  item: RichCatalogItem;
  key: string;
  rawScore: number;
  matchPct: number;
  fit: 'strong' | 'good' | 'stretch';
  isExploration: boolean;
  bucketLabel?: string;
  reasons: string[];
  evidence: {
    sessionScore: number;
    longTermScore: number;
    qualityBonus: number;
    diversityPenalty: number;
    explorationBonus: number;
  };
}

export interface HoldoutMetrics {
  evaluatedRatings: number;
  precisionAtK: number;
  ndcgAtK: number;
  mae: number;
  k: number;
}
