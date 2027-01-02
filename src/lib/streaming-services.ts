// src/lib/streaming-services.ts
//
// Region-scoped persistence and TMDB catalog lookup for the user's selected
// streaming subscriptions ("Only on my services"). Stored locally per country
// code under `cinematch-streaming-services:v1` via storage.ts.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { safeGet, safeSet } from './storage.ts';

export const STREAMING_STORAGE_KEY = 'cinematch-streaming-services:v1';

export interface StreamingProviderOption {
  providerId: number;
  name: string;
  logoPath: string | null;
}

type StoredServicesMap = Record<string, number[]>;

function normalizeRegion(region: string): string {
  const clean = region.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : 'US';
}

function sanitizeIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<number>();
  for (const id of raw) {
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) {
      valid.add(id);
    }
  }
  return [...valid].sort((a, b) => a - b);
}

function readAll(): StoredServicesMap {
  const raw = safeGet(STREAMING_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: StoredServicesMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[A-Z]{2}$/.test(k)) continue;
      const ids = sanitizeIds(v);
      if (ids.length > 0) out[k] = ids;
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(map: StoredServicesMap): boolean {
  return safeSet(STREAMING_STORAGE_KEY, JSON.stringify(map));
}

export function getSavedProviderIds(region: string): number[] {
  const code = normalizeRegion(region);
  return readAll()[code] ?? [];
}

export function setSavedProviderIds(region: string, ids: readonly number[]): boolean {
  const code = normalizeRegion(region);
  const all = readAll();
  const clean = sanitizeIds(ids);
  if (clean.length > 0) all[code] = clean;
  else delete all[code];
  return writeAll(all);
}

export function toggleSavedProvider(region: string, providerId: number): number[] {
  if (!Number.isSafeInteger(providerId) || providerId <= 0) return getSavedProviderIds(region);
  const current = getSavedProviderIds(region);
  const next = current.includes(providerId)
    ? current.filter((id) => id !== providerId)
    : [...current, providerId];
  setSavedProviderIds(region, next);
  return sanitizeIds(next);
}

export function clearSavedProviders(region: string): boolean {
  return setSavedProviderIds(region, []);
}

interface TmdbProviderRaw {
  provider_id?: number;
  provider_name?: string;
  logo_path?: string | null;
  display_priority?: number;
}

const providerCache = new Map<string, StreamingProviderOption[]>();

/** Fetches region-available streaming providers from the allowlisted TMDB relay. */
export async function fetchRegionProviders(
  tmdbType: 'movie' | 'tv',
  region: string,
  signal?: AbortSignal,
): Promise<StreamingProviderOption[]> {
  const code = normalizeRegion(region);
  const key = `${tmdbType}:${code}`;
  const cached = providerCache.get(key);
  if (cached) return cached;

  const res = await fetch(`/api/tmdb/watch/providers/${tmdbType}?watch_region=${encodeURIComponent(code)}`, {
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: TmdbProviderRaw[] };
  const dedup = new Map<number, { opt: StreamingProviderOption; priority: number }>();
  for (const raw of data.results ?? []) {
    if (typeof raw.provider_id !== 'number' || !Number.isSafeInteger(raw.provider_id) || raw.provider_id <= 0) continue;
    if (typeof raw.provider_name !== 'string' || !raw.provider_name.trim()) continue;
    if (dedup.has(raw.provider_id)) continue;
    dedup.set(raw.provider_id, {
      opt: {
        providerId: raw.provider_id,
        name: raw.provider_name.trim(),
        logoPath: typeof raw.logo_path === 'string' && raw.logo_path.startsWith('/') ? raw.logo_path : null,
      },
      priority: typeof raw.display_priority === 'number' && Number.isFinite(raw.display_priority) ? raw.display_priority : 999,
    });
  }
  const sorted = [...dedup.values()]
    .sort((a, b) => a.priority - b.priority || a.opt.name.localeCompare(b.opt.name))
    .map((entry) => entry.opt);
  if (sorted.length > 0) providerCache.set(key, sorted);
  return sorted;
}
