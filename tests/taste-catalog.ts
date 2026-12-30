// tests/taste-catalog.ts
//
// Shared helpers for loading the committed synthetic Taste fixture catalog and
// ratings and shaping them into real app storage records for browser tests.
// Track A test helper only: no product imports with side effects, no network.

import { readFileSync } from 'node:fs';
import type { Era, Genre, RatingValue, Vibe } from '../src/lib/types.ts';
import type { HistoryEntry, LocalProfile } from '../src/lib/profile.ts';

export interface FixtureCatalogItem {
  id: number;
  title: string;
  year: number;
  type: 'movie' | 'series';
  tmdbType: 'movie' | 'tv';
  posterPath: string | null;
  backdropPath: string | null;
  genreIds: number[];
  genres: string[];
  vibe: string[];
  language: string;
  era: string;
  voteAverage: number;
  voteCount: number;
  popularity: number;
  overview: string;
  keywords: string[];
  peopleIds: number[];
  runtimeMin: number;
}

export interface FixtureRating {
  key: string;
  value: number;
  timestampMs: number;
  source: string;
  persona: string;
}

export interface FixtureRatings {
  format: string;
  formatVersion: number;
  synthetic: boolean;
  note: string;
  generatedAt: string;
  ratings: FixtureRating[];
}

export const TASTE_CATALOG_PATH = new URL('./fixtures/taste-catalog.json', import.meta.url);
export const TASTE_RATINGS_PATH = new URL('./fixtures/taste-ratings.synthetic.json', import.meta.url);
export const PROFILE_STORAGE_KEY = 'cinematch.profile.v2';
export const PROFILE_RECORD_PREFIX = 'MOODPROFILE|3|json|';
export const AI_MODE_KEY = 'cinematch-local-ai:v1';

export function catalogKey(item: Pick<FixtureCatalogItem, 'tmdbType' | 'id'>): string {
  return `${item.tmdbType}:${item.id}`;
}

export function loadTasteCatalog(): FixtureCatalogItem[] {
  return JSON.parse(readFileSync(TASTE_CATALOG_PATH, 'utf8')) as FixtureCatalogItem[];
}

export function loadSyntheticRatings(): FixtureRatings {
  return JSON.parse(readFileSync(TASTE_RATINGS_PATH, 'utf8')) as FixtureRatings;
}

export function joinRatingsCatalog(
  persona?: string,
  catalog = loadTasteCatalog(),
  ratings = loadSyntheticRatings()
): Array<{ rating: FixtureRating; item: FixtureCatalogItem }> {
  const byKey = new Map(catalog.map((item) => [catalogKey(item), item]));
  return ratings.ratings
    .filter((r) => (persona ? r.persona === persona : true))
    .flatMap((rating) => {
      const item = byKey.get(rating.key);
      return item ? [{ rating, item }] : [];
    });
}

export function toHistoryEntry(
  item: FixtureCatalogItem,
  rating: FixtureRating,
  source: HistoryEntry['source'] = 'result'
): HistoryEntry {
  return {
    id: item.id,
    tmdbType: item.tmdbType,
    title: item.title,
    year: item.year,
    posterPath: item.posterPath,
    genres: [...item.genres] as Genre[],
    vibe: [...item.vibe] as Vibe[],
    language: item.language,
    era: item.era as Era,
    voteAverage: item.voteAverage,
    popularity: item.popularity,
    rating: rating.value as RatingValue,
    stars: rating.value,
    ratedAt: rating.timestampMs,
    source,
    genreIds: [...item.genreIds],
    overview: item.overview,
    keywords: [...item.keywords],
    voteCount: item.voteCount,
    peopleIds: [...item.peopleIds],
  };
}

export interface SeedProfileOptions {
  persona?: string;
  nowMs?: number;
  historyCount?: number;
}

/** Builds a valid `LocalProfile` from one fixture persona (default 36 titles:
 * mixed high/low/mid ratings, real timestamps spread across the year). */
export function buildSeededProfile(options: SeedProfileOptions = {}): LocalProfile {
  const persona = options.persona ?? 'genre-loyal';
  const nowMs = options.nowMs ?? Date.now();
  const joined = joinRatingsCatalog(persona);
  const limited = options.historyCount ? joined.slice(0, options.historyCount) : joined;
  const history = limited.map(({ rating, item }) => toHistoryEntry(item, rating));
  return {
    version: 1,
    id: `taste-fixture-${persona}`,
    displayName: 'Taste Fixture',
    avatarColor: '#22d3ee',
    createdAt: nowMs - 365 * 24 * 60 * 60 * 1000,
    lastVisitAt: nowMs,
    history,
    watchlist: [],
  };
}

export function profileRecord(profile: LocalProfile): string {
  return `${PROFILE_RECORD_PREFIX}${JSON.stringify(profile)}`;
}

export function aiModeRecord(mode: 'best' | 'balanced' | 'fastest' | 'lightweight' = 'balanced'): string {
  return JSON.stringify({ version: 1, mode });
}
