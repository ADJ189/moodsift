export const CATALOG_PATH: string;
export const RATINGS_PATH: string;
export const CATALOG_SEED: number;
export const RATINGS_SEED: number;
export const FIXTURE_NOW_MS: number;
export const EXPANDED_GENRES: readonly string[];
export const THEMES: ReadonlyArray<{ id: string; vibe: string; keywords: string[]; phrase: string }>;

export interface FixtureCatalogItem {
  id: number;
  title?: string;
  year: number;
  type: string;
  tmdbType: 'movie' | 'tv';
  posterPath: null;
  backdropPath: null;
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
  [key: string]: unknown;
}

export interface FixtureRating {
  key: string;
  value: number;
  timestampMs: number;
  source: string;
  persona: string;
  [key: string]: unknown;
}

export interface FixtureRatings {
  format: string;
  formatVersion: number;
  synthetic: boolean;
  note: string;
  generatedAt: string;
  ratings: FixtureRating[];
}

export function generateCatalog(seed?: number): FixtureCatalogItem[];
export function generateRatings(catalog: FixtureCatalogItem[], seed?: number): FixtureRatings;
export function catalogHash(catalog?: FixtureCatalogItem[]): string;
export function ratingsHash(ratings?: FixtureRatings): string;
export function validateCatalog(catalog: unknown): {
  count: number;
  keys: number;
  collisions: number;
  eras: number;
  genres: number;
};
export function validateRatings(
  catalog: FixtureCatalogItem[],
  ratingsInput: unknown,
  opts?: { maxUnmatchedRatio?: number }
): { count: number; unmatched: number; ratio: number };
export function serializeCatalog(catalog?: FixtureCatalogItem[]): string;
export function serializeRatings(ratings?: FixtureRatings): string;
export function writeFixtures(): { catalogHash: string; ratingsHash: string; catalog: FixtureCatalogItem[]; ratings: FixtureRatings };
export function checkFixtures(): { catalogHash: string; ratingsHash: string };
