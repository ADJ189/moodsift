// src/lib/omdb.ts
//
// Optional secondary connector. Calls Moodsift's same-origin `/api/omdb`
// Worker relay so OMDB_KEY stays strictly server-side. Fails soft on 503.

import { getCachedRuntimeHealth } from './health.ts';
import type { ExternalRatings } from './types';

export const isOmdbConfigured = import.meta.env.VITE_OMDB_DISABLED !== 'true';

const OMDB_TIMEOUT_MS = 3500;
const CACHE_MAX_ENTRIES = 200;
const POSITIVE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 60_000;

interface CacheEntry {
  value: ExternalRatings | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function readCache(key: string, now: number): { hit: true; value: ExternalRatings | null } | { hit: false } {
  const entry = cache.get(key);
  if (!entry) return { hit: false };
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return { hit: false };
  }
  // Refresh LRU order.
  cache.delete(key);
  cache.set(key, entry);
  return { hit: true, value: entry.value };
}

function writeCache(key: string, value: ExternalRatings | null, ttlMs: number, now: number): void {
  cache.delete(key);
  cache.set(key, { value, expiresAt: now + ttlMs });
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function fetchExternalRatings(
  title: string,
  year: number,
  tmdbType?: 'movie' | 'tv'
): Promise<ExternalRatings | null> {
  if (!isOmdbConfigured) return null;
  const health = getCachedRuntimeHealth();
  if (health?.ok && !health.omdbConfigured) return null;

  const omdbType = tmdbType === 'tv' ? 'series' : tmdbType === 'movie' ? 'movie' : undefined;
  const cacheKey = `${omdbType ?? 'any'}:${title}:${year}`;
  const now = Date.now();
  const cached = readCache(cacheKey, now);
  if (cached.hit) return cached.value;

  try {
    const params = new URLSearchParams({
      t: title,
      y: String(year),
    });
    if (omdbType) params.set('type', omdbType);

    // A hung request must never hold the results screen hostage.
    const res = await fetch(`/api/omdb?${params.toString()}`, {
      credentials: 'same-origin',
      signal: AbortSignal.timeout(OMDB_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`OMDb ${res.status}`);
    const data = (await res.json()) as {
      Response: string;
      imdbRating?: string;
      Metascore?: string;
      Ratings?: { Source: string; Value: string }[];
    };
    if (data.Response !== 'True') {
      writeCache(cacheKey, null, NEGATIVE_TTL_MS, Date.now());
      return null;
    }

    const parseFinite = (raw: string | undefined): number | undefined => {
      if (!raw || raw === 'N/A') return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };
    const rt = data.Ratings?.find((r) => r.Source === 'Rotten Tomatoes')?.Value;
    const result: ExternalRatings = {
      imdbRating: parseFinite(data.imdbRating),
      metacritic: parseFinite(data.Metascore),
      rottenTomatoes: parseFinite(rt?.replace('%', '')),
    };
    writeCache(cacheKey, result, POSITIVE_TTL_MS, Date.now());
    return result;
  } catch {
    // Short negative TTL so transient network blips recover without permanent misses.
    writeCache(cacheKey, null, NEGATIVE_TTL_MS, Date.now());
    return null;
  }
}
