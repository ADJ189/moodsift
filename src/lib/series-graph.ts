// src/lib/series-graph.ts
//
// Read-only client for Moodsift's same-origin `/api/series-graph/*` Worker
// relay (Series Graph for TV, Films Graph for movies). Zero Svelte imports,
// Node 26 strip-only safe.
//
// Cache policy:
//   - Ratings (`shows/{id}`, `episodes`, `films/{id}`): memory + Cache Storage
//     6h fresh TTL, stale-on-error allowed strictly within the 12h ceiling.
//   - Comments: ephemeral in-memory session cache only (never Cache Storage or
//     localStorage — people's words stay live-fetched and ephemeral).

import { getCachedRuntimeHealth } from './health.ts';
import { defaultResourceGuard } from './resource-guard.ts';
import { normalizeCommentTree, type NormalizedComment } from './series-comments.ts';
import { safeHttpsUrl } from './url-safety.ts';

export const SG_VOTE_THRESHOLDS = {
  settled: 100,
  indicative: 25,
} as const;

export type ConfidenceTier = 'settled' | 'indicative' | 'thin' | 'missing';
export type CommentSort = 'best' | 'newest' | 'oldest';

export interface SeriesGraphShow {
  readonly id: number;
  readonly rating: number | null;
  readonly votes: number;
  readonly confidence: ConfidenceTier;
  readonly url: string | null;
  readonly seasonCount: number | null;
  readonly updatedAt: string | null;
}

export interface SeriesGraphEpisode {
  readonly season: number;
  readonly episode: number;
  readonly rating: number | null;
  readonly votes: number;
  readonly confidence: ConfidenceTier;
}

export interface SeriesGraphFilm {
  readonly id: number;
  readonly rating: number | null;
  readonly votes: number;
  readonly confidence: ConfidenceTier;
  readonly url: string | null;
  readonly updatedAt: string | null;
}

const REQUEST_TIMEOUT_MS = 4_500;
const RATINGS_CACHE_NAME = 'moodsift-series-graph:v1';
const RATINGS_FRESH_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const RATINGS_MAX_STALE_MS = 12 * 60 * 60 * 1000; // 12h hard ceiling per API docs
const COMMENTS_MEMORY_TTL_MS = 5 * 60 * 1000; // 5 min tab-only dedup
const MEMORY_MAX_ENTRIES = 120;

interface TimedEntry<T> {
  readonly value: T;
  readonly fetchedAt: number;
}

const ratingsMemory = new Map<string, TimedEntry<unknown>>();
const commentsMemory = new Map<string, TimedEntry<NormalizedComment[]>>();
const inflight = new Map<string, Promise<unknown>>();

export function classifyConfidence(rating: number | null, votes: number): ConfidenceTier {
  if (rating === null || !Number.isFinite(rating) || rating <= 0 || votes <= 0) return 'missing';
  if (votes >= SG_VOTE_THRESHOLDS.settled) return 'settled';
  if (votes >= SG_VOTE_THRESHOLDS.indicative) return 'indicative';
  return 'thin';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function parseRating(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > 10) return null;
  return Math.round(n * 100) / 100;
}

function parseNonNegInt(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function parsePosIntOrNull(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null;
  return n;
}

function parseSeasonInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 200) return null;
  return n;
}

function cleanUpdatedAt(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().slice(0, 40);
  return s && Number.isFinite(Date.parse(s)) ? s : null;
}

function parseShow(raw: unknown, fallbackId: number): SeriesGraphShow | null {
  const root = asRecord(raw);
  if (!root) return null;
  const showObj = asRecord(root.show) ?? root;
  const id = parsePosIntOrNull(showObj.tmdb_id ?? showObj.id) ?? fallbackId;
  const rating = parseRating(root.rating ?? root.community_rating ?? showObj.rating ?? showObj.community_rating);
  const votes = parseNonNegInt(root.votes ?? root.vote_count ?? showObj.votes ?? showObj.vote_count);
  const url = safeHttpsUrl(showObj.url ?? root.url);
  const seasonCount =
    parsePosIntOrNull(showObj.season_count ?? showObj.seasons_count ?? root.season_count) ??
    (Array.isArray(showObj.seasons) ? showObj.seasons.length : Array.isArray(root.seasons) ? root.seasons.length : null);
  const updatedAt = cleanUpdatedAt(root.last_updated ?? showObj.last_updated ?? root.updated_at);
  return {
    id,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
    url,
    seasonCount,
    updatedAt,
  };
}

function parseEpisodeList(raw: unknown): SeriesGraphEpisode[] {
  let rawItems: unknown[] = [];
  if (Array.isArray(raw)) {
    rawItems = raw;
  } else {
    const root = asRecord(raw);
    if (!root) return [];
    if (Array.isArray(root.episodes)) {
      rawItems = root.episodes;
    } else if (Array.isArray(root.seasons)) {
      for (const sRaw of root.seasons) {
        const sObj = asRecord(sRaw);
        const sNum = parseSeasonInt(sObj?.season_number ?? sObj?.season);
        if (sObj && sNum !== null && Array.isArray(sObj.episodes)) {
          for (const eRaw of sObj.episodes) {
            const eObj = asRecord(eRaw);
            if (eObj) rawItems.push({ ...eObj, season: eObj.season ?? eObj.season_number ?? sNum });
          }
        }
      }
    }
  }

  const seen = new Set<string>();
  const out: SeriesGraphEpisode[] = [];
  for (const item of rawItems) {
    const obj = asRecord(item);
    if (!obj) continue;
    const season = parseSeasonInt(obj.season ?? obj.season_number);
    const episode = parsePosIntOrNull(obj.episode ?? obj.episode_number);
    if (season === null || episode === null || episode > 5000) continue;
    const key = `${season}:${episode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rating = parseRating(obj.rating ?? obj.community_rating);
    const votes = parseNonNegInt(obj.votes ?? obj.vote_count);
    out.push({
      season,
      episode,
      rating,
      votes,
      confidence: classifyConfidence(rating, votes),
    });
  }

  out.sort((a, b) => (a.season !== b.season ? a.season - b.season : a.episode - b.episode));
  return out;
}

function parseFilm(raw: unknown, fallbackId: number): SeriesGraphFilm | null {
  const root = asRecord(raw);
  if (!root) return null;
  const filmObj = asRecord(root.film) ?? root;
  const id = parsePosIntOrNull(filmObj.tmdb_id ?? filmObj.id) ?? fallbackId;
  const rating = parseRating(root.rating ?? root.community_rating ?? filmObj.rating ?? filmObj.community_rating);
  const votes = parseNonNegInt(root.votes ?? root.vote_count ?? filmObj.votes ?? filmObj.vote_count);
  const url = safeHttpsUrl(filmObj.url ?? root.url);
  const updatedAt = cleanUpdatedAt(root.last_updated ?? filmObj.last_updated ?? root.updated_at);
  return {
    id,
    rating,
    votes,
    confidence: classifyConfidence(rating, votes),
    url,
    updatedAt,
  };
}

function touchLru<T>(map: Map<string, TimedEntry<T>>, key: string, entry: TimedEntry<T>): void {
  map.delete(key);
  map.set(key, entry);
  while (map.size > MEMORY_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function isFeatureDisabledByHealth(): boolean {
  const health = getCachedRuntimeHealth();
  return Boolean(health?.ok && !health.seriesGraphConfigured);
}

function hasCacheStorage(): boolean {
  return typeof caches !== 'undefined' && typeof caches.open === 'function';
}

async function readRatingsCacheStorage<T>(key: string): Promise<TimedEntry<T> | null> {
  if (!hasCacheStorage()) return null;
  try {
    const cache = await caches.open(RATINGS_CACHE_NAME);
    const hit = await cache.match(key);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<TimedEntry<T>>;
    if (typeof parsed?.fetchedAt !== 'number' || !('value' in parsed)) return null;
    return { value: parsed.value as T, fetchedAt: parsed.fetchedAt };
  } catch {
    return null;
  }
}

async function writeRatingsCacheStorage<T>(key: string, entry: TimedEntry<T>): Promise<void> {
  if (!hasCacheStorage()) return;
  try {
    const cache = await caches.open(RATINGS_CACHE_NAME);
    await cache.put(
      key,
      new Response(JSON.stringify(entry), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // Ignore storage quota / private-browsing errors cleanly.
  }
}

function raceWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve(null);
      },
    );
  });
}

async function fetchJsonGuarded(path: string, signal?: AbortSignal): Promise<unknown | null> {
  if (signal?.aborted) return null;
  let release: (() => void) | null = null;
  try {
    release = await defaultResourceGuard.acquire('light', 'series-graph', signal);
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: combined,
    });
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        defaultResourceGuard.reportPressure(`series-graph-${res.status}`);
      }
      return null;
    }
    defaultResourceGuard.reportSuccess();
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    release?.();
  }
}

async function fetchCachedRating<T>(
  path: string,
  parse: (raw: unknown) => T | null,
  signal?: AbortSignal,
): Promise<T | null> {
  if (isFeatureDisabledByHealth() || signal?.aborted) return null;

  const now = Date.now();
  const memHit = ratingsMemory.get(path) as TimedEntry<T> | undefined;
  if (memHit && now - memHit.fetchedAt < RATINGS_FRESH_TTL_MS) {
    return memHit.value;
  }

  let staleCandidate: TimedEntry<T> | null =
    memHit && now - memHit.fetchedAt < RATINGS_MAX_STALE_MS ? memHit : null;

  if (!staleCandidate) {
    const diskHit = await readRatingsCacheStorage<T>(path);
    if (diskHit) {
      if (now - diskHit.fetchedAt < RATINGS_FRESH_TTL_MS) {
        touchLru(ratingsMemory, path, diskHit);
        return diskHit.value;
      }
      if (now - diskHit.fetchedAt < RATINGS_MAX_STALE_MS) {
        staleCandidate = diskHit;
      }
    }
  }

  const existing = inflight.get(path) as Promise<T | null> | undefined;
  if (existing) {
    return raceWithSignal(existing, signal);
  }

  const freshEnoughStale = (): T | null =>
    staleCandidate && Date.now() - staleCandidate.fetchedAt < RATINGS_MAX_STALE_MS
      ? staleCandidate.value
      : null;

  // Shared inflight work runs with an independent timeout lifetime so one
  // caller aborting never cancels another live caller sharing the request.
  const work = (async (): Promise<T | null> => {
    const raw = await fetchJsonGuarded(path);
    if (raw === null) {
      return freshEnoughStale();
    }
    const parsed = parse(raw);
    if (parsed === null) {
      return freshEnoughStale();
    }
    const entry: TimedEntry<T> = { value: parsed, fetchedAt: Date.now() };
    touchLru(ratingsMemory, path, entry);
    void writeRatingsCacheStorage(path, entry);
    return parsed;
  })();

  inflight.set(path, work);
  void work.finally(() => {
    if (inflight.get(path) === work) inflight.delete(path);
  });
  return raceWithSignal(work, signal);
}

async function fetchEphemeralComments(
  path: string,
  defaultSpoiler: boolean,
  signal?: AbortSignal,
): Promise<NormalizedComment[] | null> {
  if (isFeatureDisabledByHealth() || signal?.aborted) return null;

  const now = Date.now();
  const hit = commentsMemory.get(path);
  if (hit && now - hit.fetchedAt < COMMENTS_MEMORY_TTL_MS) {
    return hit.value;
  }

  const existing = inflight.get(path) as Promise<NormalizedComment[] | null> | undefined;
  if (existing) {
    return raceWithSignal(existing, signal);
  }

  const work = (async (): Promise<NormalizedComment[] | null> => {
    const raw = await fetchJsonGuarded(path);
    if (raw === null) return null;
    const normalized = normalizeCommentTree(raw, { maxDepth: 3, defaultSpoiler });
    // Intentionally memory-only: never written to Cache Storage or localStorage.
    touchLru(commentsMemory, path, { value: normalized, fetchedAt: Date.now() });
    return normalized;
  })();

  inflight.set(path, work);
  void work.finally(() => {
    if (inflight.get(path) === work) inflight.delete(path);
  });
  return raceWithSignal(work, signal);
}

function buildCommentQuery(sort: CommentSort = 'best', limit = 20): string {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const safeSort: CommentSort = sort === 'newest' || sort === 'oldest' ? sort : 'best';
  return `?sort=${safeSort}&limit=${safeLimit}`;
}

export function fetchSeriesShow(tmdbId: number, signal?: AbortSignal): Promise<SeriesGraphShow | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return Promise.resolve(null);
  return fetchCachedRating(`/api/series-graph/shows/${tmdbId}`, (raw) => parseShow(raw, tmdbId), signal);
}

export function fetchSeriesEpisodes(
  tmdbId: number,
  options: { readonly season?: number; readonly signal?: AbortSignal } = {},
): Promise<SeriesGraphEpisode[] | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return Promise.resolve(null);
  const query =
    options.season !== undefined && Number.isInteger(options.season) && options.season >= 0 && options.season <= 200
      ? `?season=${options.season}`
      : '';
  return fetchCachedRating(
    `/api/series-graph/shows/${tmdbId}/episodes${query}`,
    (raw) => parseEpisodeList(raw),
    options.signal,
  );
}

export function fetchSeriesComments(
  tmdbId: number,
  options: {
    readonly season?: number;
    readonly episode?: number;
    readonly sort?: CommentSort;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  } = {},
): Promise<NormalizedComment[] | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return Promise.resolve(null);
  const q = buildCommentQuery(options.sort, options.limit);
  if (options.season !== undefined && options.episode !== undefined) {
    if (
      !Number.isInteger(options.season) ||
      options.season < 0 ||
      options.season > 200 ||
      !Number.isInteger(options.episode) ||
      options.episode <= 0 ||
      options.episode > 5000
    ) {
      return Promise.resolve(null);
    }
    return fetchEphemeralComments(
      `/api/series-graph/shows/${tmdbId}/seasons/${options.season}/episodes/${options.episode}/comments${q}`,
      true,
      options.signal,
    );
  }
  return fetchEphemeralComments(`/api/series-graph/shows/${tmdbId}/comments${q}`, true, options.signal);
}

export function fetchFilmSummary(tmdbId: number, signal?: AbortSignal): Promise<SeriesGraphFilm | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return Promise.resolve(null);
  return fetchCachedRating(`/api/series-graph/films/${tmdbId}`, (raw) => parseFilm(raw, tmdbId), signal);
}

export function fetchFilmComments(
  tmdbId: number,
  options: { readonly sort?: CommentSort; readonly limit?: number; readonly signal?: AbortSignal } = {},
): Promise<NormalizedComment[] | null> {
  if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return Promise.resolve(null);
  const q = buildCommentQuery(options.sort, options.limit);
  return fetchEphemeralComments(`/api/series-graph/films/${tmdbId}/comments${q}`, false, options.signal);
}

/** Test seam: clears in-memory caches and inflight deduplication maps. */
export function __resetSeriesGraphCachesForTests(): void {
  ratingsMemory.clear();
  commentsMemory.clear();
  inflight.clear();
}
