// src/lib/profile/types.ts
//
// Shared local profile & import/export types extracted from `src/lib/profile.ts`.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import type { Era, Genre, RatingValue, Vibe } from '../types.ts';

/** Where an imported rating came from. Imports without this field predate it and are Letterboxd. */
export type ImportProvider = 'letterboxd-csv' | 'imdb-csv';
export const PROVIDERS: readonly ImportProvider[] = ['letterboxd-csv', 'imdb-csv'];

export interface HistoryEntry {
  id: number;
  tmdbType: 'movie' | 'tv';
  title: string;
  year: number;
  posterPath: string | null;
  genres: Genre[];
  vibe: Vibe[];
  language: string;
  era: Era;
  voteAverage: number;
  popularity: number;
  rating: RatingValue;
  /** Exact 0.5-5 rating when it came from an import (rating is its rounded 1-5 form). */
  stars?: number;
  ratedAt: number;
  watchedAt?: number;
  source: 'calibration' | 'result' | 'search' | 'import';
  /** Imports only: which file format produced this rating. */
  provider?: ImportProvider;
  /** Imports only: the rating exactly as the source stated it (e.g. 7 on a 10 scale)… */
  rawRating?: number;
  /** …and that source's scale maximum, so an export or audit never has to guess. */
  ratingScaleMax?: 5 | 10;
  /** Optional bounded semantic metadata for Taste v2/v3 profile catalogs. */
  genreIds?: number[];
  overview?: string;
  keywords?: string[];
  voteCount?: number;
  peopleIds?: number[];
}

export interface WatchedEntry {
  id: number;
  tmdbType: 'movie' | 'tv';
  title: string;
  year: number;
  posterPath: string | null;
  genres: Genre[];
  vibe: Vibe[];
  language: string;
  era: Era;
  watchedAt: number;
  voteAverage?: number;
  popularity?: number;
  genreIds?: number[];
  overview?: string;
  keywords?: string[];
  voteCount?: number;
  peopleIds?: number[];
}

export interface WatchlistEntry {
  id: number;
  tmdbType: 'movie' | 'tv';
  title: string;
  year: number;
  posterPath: string | null;
  addedAt: number;
}

export interface LocalProfile {
  version: 1;
  id: string;
  displayName: string;
  avatarColor: string;
  avatarEmoji?: string;
  createdAt: number;
  lastVisitAt: number;
  history: HistoryEntry[];
  watchlist: WatchlistEntry[];
  watched?: WatchedEntry[];
  dismissedKeys?: string[];
}

export const AVATAR_COLORS = [
  '#a78bfa', '#22d3ee', '#f472b6', '#fbbf24', '#4ade80', '#f87171', '#60a5fa',
  '#c084fc', '#2dd4bf', '#fb923c', '#a3e635',
];

export const AVATAR_EMOJIS = ['🎬', '🍿', '🎭', '👾', '🐉', '🚀', '🔮', '🕵️', '👻', '🦇', '🧙', '📼'];
export const NAME_ADJECTIVES = ['Curious', 'Late-night', 'Weekend', 'Rainy-day', 'Popcorn', 'Marathon', 'Couch'];
export const NAME_NOUNS = ['Viewer', 'Watcher', 'Cinephile', 'Binger', 'Critic'];
