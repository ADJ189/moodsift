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
import type { Era } from './types.ts';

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

export function isFamilySafe(item: RichCatalogItem): boolean {
  // Fail closed: unknown/unloaded certifications must not pass as family-safe.
  const cert = typeof item.certification === 'string' ? item.certification.trim().toUpperCase() : '';
  if (!cert || MATURE_CERTS.has(cert)) return false;
  const genres = extractExpandedGenres(item);
  if (genres.includes('horror')) return false;
  return true;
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

    if (spec.era && spec.era !== 'any' && item.era !== spec.era) return false;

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
