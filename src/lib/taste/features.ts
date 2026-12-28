// src/lib/taste/features.ts
//
// Deterministic feature extraction & Bayesian quality scoring for Taste Engine v2.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import {
  EXPANDED_GENRES,
  TMDB_GENRE_ID_MAP,
  type ExpandedGenre,
  type RichCatalogItem,
  type TasteFeatureVector,
} from './spec.ts';

const GENRE_INDEX = new Map<string, number>(EXPANDED_GENRES.map((g, i) => [g, i]));

/** Prior mean and vote weight for IMDb-style Bayesian quality smoothing. */
const PRIOR_MEAN = 6.7;
const PRIOR_VOTES = 350;

export function bayesianQuality(voteAverage: number, voteCount: number): number {
  const avg = Number.isFinite(voteAverage) && voteAverage > 0 ? Math.min(10, voteAverage) : PRIOR_MEAN;
  const votes = Number.isFinite(voteCount) && voteCount > 0 ? voteCount : 0;
  const weighted = (votes / (votes + PRIOR_VOTES)) * avg + (PRIOR_VOTES / (votes + PRIOR_VOTES)) * PRIOR_MEAN;
  return Math.max(0, Math.min(1, weighted / 10));
}

export function extractExpandedGenres(item: RichCatalogItem): ExpandedGenre[] {
  const out = new Set<ExpandedGenre>();
  if (Array.isArray(item.genres)) {
    for (const raw of item.genres) {
      const g = String(raw).toLowerCase().trim();
      if (GENRE_INDEX.has(g)) out.add(g as ExpandedGenre);
    }
  }
  if (Array.isArray(item.genreIds)) {
    for (const id of item.genreIds) {
      const mapped = TMDB_GENRE_ID_MAP[id];
      if (mapped) out.add(mapped);
    }
  }
  return [...out];
}

export interface FeatureVectorWithMeta {
  vec: TasteFeatureVector;
  primaryGenre: ExpandedGenre | undefined;
  genreNorm: number;
}

export function extractFeatureVectorWithMeta(item: RichCatalogItem): FeatureVectorWithMeta {
  const genres = new Float64Array(EXPANDED_GENRES.length);
  const expanded = extractExpandedGenres(item);
  let genreNorm = 0;
  if (expanded.length > 0) {
    const weight = 1 / Math.sqrt(expanded.length);
    for (const g of expanded) {
      const idx = GENRE_INDEX.get(g);
      if (idx !== undefined) genres[idx] = weight;
    }
    genreNorm = 1;
  }

  const year = Number.isFinite(item.year) ? item.year : 2000;
  const decadeNorm = Math.max(0, Math.min(1, (year - 1920) / 110));
  const runtime = Number.isFinite(item.runtimeMin) && (item.runtimeMin ?? 0) > 0 ? item.runtimeMin! : 105;
  const runtimeNorm = Math.max(0, Math.min(1, runtime / 240));
  const pop = Number.isFinite(item.popularity) && item.popularity > 0 ? item.popularity : 0;
  const popularityNorm = Math.max(0, Math.min(1, Math.log1p(pop) / Math.log1p(400)));

  return {
    vec: {
      genres,
      bayesianQuality: bayesianQuality(item.voteAverage, item.voteCount),
      popularityNorm,
      decadeNorm,
      runtimeNorm,
      isSeries: item.tmdbType === 'tv' || item.type === 'series' ? 1 : 0,
    },
    primaryGenre: expanded[0],
    genreNorm,
  };
}

export function extractFeatureVector(item: RichCatalogItem): TasteFeatureVector {
  return extractFeatureVectorWithMeta(item).vec;
}

export function cosineSimilarity(a: Float64Array, b: Float64Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA <= 1e-12 || normB <= 1e-12) return 0;
  return dot / Math.sqrt(normA * normB);
}

/** Derived plain-language vibe tags with evidence counts. */
export function deriveEvidenceVibes(item: RichCatalogItem): string[] {
  const vibes = new Set<string>();
  const g = new Set(extractExpandedGenres(item));
  if (g.has('horror') || g.has('thriller') || g.has('mystery')) vibes.add('tense');
  if (g.has('comedy') || g.has('sitcom') || g.has('family')) vibes.add('light');
  if (g.has('drama') || g.has('history') || g.has('war')) vibes.add('moving');
  if (g.has('scifi') || g.has('fantasy') || g.has('adventure')) vibes.add('imaginative');
  if (g.has('documentary')) vibes.add('real-world');
  if (g.has('romance')) vibes.add('warm');
  if (g.has('crime')) vibes.add('gritty');
  if (Array.isArray(item.vibe)) {
    for (const v of item.vibe) {
      const clean = String(v).toLowerCase().trim();
      if (clean) vibes.add(clean);
    }
  }
  return [...vibes].slice(0, 5);
}

export function genreIndex(genre: string): number | undefined {
  return GENRE_INDEX.get(genre);
}
