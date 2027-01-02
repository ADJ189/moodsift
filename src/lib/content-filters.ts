// src/lib/content-filters.ts
//
// Hard content & library filters combining Moodsift invariants + Metrolist
// content filters + Jellyfin library facets (watched/unwatched/favorite,
// studio/network, official certification/rating).
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { keyOf } from './media-key.ts';
import { extractExpandedGenres } from './taste/features.ts';
import type { RichCatalogItem } from './taste/spec.ts';
import type { Era, QuizAnswers } from './types.ts';

export type WatchStatusFilter = 'all' | 'watched' | 'unwatched' | 'favorites';

export interface ContentFilterSpec {
  era?: Era;
  languages?: string[];
  providerIds?: number[];
  minRuntimeMin?: number;
  maxRuntimeMin?: number;
  familySafeOnly?: boolean;
  excludedGenres?: string[];
  excludeShorts?: boolean;
  excludeSpecials?: boolean;
  studiosOrNetworks?: string[];
  watchStatus?: WatchStatusFilter;
  ratedKeys?: Set<string>;
  favoriteKeys?: Set<string>;
}

const MATURE_CERTS = new Set(['R', 'NC-17', 'TV-MA', '18', '18+', 'X', 'R18', 'R18+', 'MA15+', 'FSK 18']);
const YOUNG_KIDS_CERTS = new Set(['G', 'TV-Y', 'TV-G', 'U', 'AL']);
const TEENS_MAX_CERTS = new Set(['G', 'PG', 'PG-13', 'TV-Y', 'TV-Y7', 'TV-Y7-FV', 'TV-G', 'TV-PG', 'TV-14', 'U', '12', '12A']);
const PARENTS_BLOCKED_CERTS = new Set(['NC-17', 'TV-MA', '18', '18+', 'X', 'R18', 'R18+', 'FSK 18']);

export type AgeTier = 'young_kids' | 'family' | 'teens' | 'parents';

/** Maps quiz company selection to a fail-closed certification ceiling tier. */
export function ageTierOf(answers: QuizAnswers): AgeTier | null {
  switch (answers.company) {
    case 'young_kids':
      return 'young_kids';
    case 'family':
      return 'family';
    case 'teens':
      return 'teens';
    case 'parents':
      return 'parents';
    default:
      return null;
  }
}

/** Strict fail-closed age-tier filter for kids, family, teens, and parents-night modes. */
export function matchesAgeTier(item: RichCatalogItem, tier: AgeTier): boolean {
  const cert = typeof item.certification === 'string' ? item.certification.trim().toUpperCase() : '';
  if (!cert) return false;
  const genres = extractExpandedGenres(item);
  switch (tier) {
    case 'young_kids':
      if (!YOUNG_KIDS_CERTS.has(cert)) return false;
      return !genres.includes('horror') && !genres.includes('crime') && !genres.includes('thriller');
    case 'family':
      return isFamilySafe(item);
    case 'teens':
      return TEENS_MAX_CERTS.has(cert);
    case 'parents':
      return !PARENTS_BLOCKED_CERTS.has(cert);
  }
}

/** Bounded date range for TMDB discover endpoints and hard era filtering. */
export function getEraDateRange(era: Era, nowYear = new Date().getFullYear()): [string, string] | null {
  const today = new Date().toISOString().slice(0, 10);
  switch (era) {
    case 'pre_1970':
      return ['1890-01-01', '1969-12-31'];
    case 'classic_70s':
      return ['1970-01-01', '1999-12-31'];
    case 'classic':
      return ['1900-01-01', '1999-12-31'];
    case 'mid':
      return ['2000-01-01', '2015-12-31'];
    case 'recent':
      return ['2016-01-01', today];
    case 'recent_3y':
      return [`${nowYear - 2}-01-01`, today];
    case 'any':
    default:
      return null;
  }
}

/** Exact hard-filter check supporting both coarse stored eras and narrower quiz bands. */
export function yearMatchesEra(year: number | undefined, itemEra: Era | undefined, targetEra: Era | undefined, nowYear = new Date().getFullYear()): boolean {
  if (!targetEra || targetEra === 'any') return true;
  if (typeof year === 'number' && Number.isFinite(year) && year > 0) {
    switch (targetEra) {
      case 'pre_1970':
        return year < 1970;
      case 'classic_70s':
        return year >= 1970 && year <= 1999;
      case 'recent_3y':
        return year >= nowYear - 2;
      case 'classic':
      case 'mid':
      case 'recent':
        return itemEra === targetEra;
      default:
        return true;
    }
  }
  return itemEra === targetEra;
}

/** Auto-enables strict fail-closed family safety when quiz answers indicate kids/family/teen viewing. */
export function shouldAutoEnableFamilySafe(answers: QuizAnswers): boolean {
  return answers.company === 'family' || answers.company === 'young_kids' || answers.company === 'teens';
}

export function isFamilySafe(item: RichCatalogItem): boolean {
  // Fail closed: unknown/unloaded certifications must not pass as family-safe.
  const cert = typeof item.certification === 'string' ? item.certification.trim().toUpperCase() : '';
  if (!cert || MATURE_CERTS.has(cert)) return false;
  const genres = extractExpandedGenres(item);
  if (genres.includes('horror')) return false;
  return true;
}

/** Counts TV series missing TMDB content ratings that fail-closed family safety hides. */
export function countUnratedFamilyFiltered(items: readonly RichCatalogItem[]): number {
  let hidden = 0;
  for (const item of items) {
    if (item.tmdbType !== 'tv') continue;
    const cert = typeof item.certification === 'string' ? item.certification.trim() : '';
    if (!cert) hidden += 1;
  }
  return hidden;
}

export interface BackfilledEntry<T> {
  item: T;
  isBackfill: boolean;
}

export interface BackfillMergeResult<T> {
  items: BackfilledEntry<T>[];
  exactCount: number;
}

/** Combines exact matches first and deduplicated similar backfill items second.
 * Never relaxes family safety when `familySafeOnly` is true. */
export function mergeExactAndSimilarBackfill<T extends { id: number; tmdbType: 'movie' | 'tv' }>(
  exact: readonly T[],
  similar: readonly T[],
  opts: { familySafeOnly: boolean },
): BackfillMergeResult<T> {
  const seen = new Set<string>();
  const items: BackfilledEntry<T>[] = [];
  const allow = (candidate: T): boolean => {
    if (!opts.familySafeOnly) return true;
    return isFamilySafe(candidate as unknown as RichCatalogItem);
  };

  for (const item of exact) {
    const k = keyOf(item);
    if (seen.has(k) || !allow(item)) continue;
    seen.add(k);
    items.push({ item, isBackfill: false });
  }
  const exactCount = items.length;
  for (const item of similar) {
    const k = keyOf(item);
    if (seen.has(k) || !allow(item)) continue;
    seen.add(k);
    items.push({ item, isBackfill: true });
  }
  return { items, exactCount };
}

/** Applies every enabled hard filter deterministically. */
export function applyContentFilters(
  items: readonly RichCatalogItem[],
  spec: ContentFilterSpec
): RichCatalogItem[] {
  const langSet = spec.languages && spec.languages.length > 0 ? new Set(spec.languages.map((l) => l.toLowerCase())) : null;
  const provSet = spec.providerIds && spec.providerIds.length > 0 ? new Set(spec.providerIds) : null;
  const exclGenres = spec.excludedGenres && spec.excludedGenres.length > 0 ? new Set(spec.excludedGenres.map((g) => g.toLowerCase())) : null;
  const studioSet = spec.studiosOrNetworks && spec.studiosOrNetworks.length > 0 ? new Set(spec.studiosOrNetworks.map((s) => s.toLowerCase())) : null;

  return items.filter((item) => {
    if (!item || typeof item.id !== 'number' || !Number.isSafeInteger(item.id)) return false;

    if (spec.era && spec.era !== 'any' && !yearMatchesEra(item.year, item.era, spec.era)) return false;

    if (langSet && (!item.language || !langSet.has(item.language.toLowerCase()))) return false;

    if (provSet) {
      const hasProv = Array.isArray(item.providerIds) && item.providerIds.some((id) => provSet.has(id));
      if (!hasProv) return false;
    }

    if (typeof spec.minRuntimeMin === 'number' && Number.isFinite(spec.minRuntimeMin)) {
      if (typeof item.runtimeMin !== 'number' || !Number.isFinite(item.runtimeMin) || item.runtimeMin <= 0 || item.runtimeMin < spec.minRuntimeMin) {
        return false;
      }
    }
    if (typeof spec.maxRuntimeMin === 'number' && Number.isFinite(spec.maxRuntimeMin)) {
      if (typeof item.runtimeMin !== 'number' || !Number.isFinite(item.runtimeMin) || item.runtimeMin <= 0 || item.runtimeMin > spec.maxRuntimeMin) {
        return false;
      }
    }

    if (spec.familySafeOnly && !isFamilySafe(item)) return false;
    if (spec.excludeShorts && item.isShortForm) return false;
    if (spec.excludeSpecials && item.isSpecial) return false;

    if (exclGenres) {
      const genres = extractExpandedGenres(item);
      if (genres.some((g) => exclGenres.has(g))) return false;
    }

    if (studioSet) {
      const labels = [...(item.studios ?? []), ...(item.networks ?? [])].map((s) => s.toLowerCase());
      if (!labels.some((l) => studioSet.has(l))) return false;
    }

    if (spec.watchStatus && spec.watchStatus !== 'all') {
      const k = keyOf({ id: item.id, tmdbType: item.tmdbType === 'tv' ? 'tv' : 'movie' });
      const watched = spec.ratedKeys?.has(k) ?? false;
      const fav = spec.favoriteKeys?.has(k) ?? false;
      if (spec.watchStatus === 'watched' && !watched) return false;
      if (spec.watchStatus === 'unwatched' && watched) return false;
      if (spec.watchStatus === 'favorites' && !fav) return false;
    }

    return true;
  });
}
