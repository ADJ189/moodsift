// src/lib/tmdb.ts
//
// Live TMDB connector. Replaces the old baked-in 30-title catalog: every
// query hits TMDB's /discover endpoints so results actually change with the
// user's answers instead of re-sorting the same fixed list.
//
// Auth: TMDB_TOKEN (v4 read access token) or TMDB_KEY (v3 api key) live on
// the Cloudflare Worker (or local .env via worker/dev-proxy.ts). Zero keys are
// ever shipped inside the client bundle.

import type { CastMember, CatalogItem, Credits, ContentType, CrewMember, Era, Format, Genre, Language, MoodOption, PersonDetails, PersonSummary, Vibe } from './types';
import { getEraDateRange, yearMatchesEra } from './content-filters.ts';
import { mediaKey } from './media-key.ts';
import { getLocale } from './i18n/locale.ts';
import {
  ANIMATION_GENRE_ID,
  GENRE_TO_TMDB_MOVIE,
  GENRE_TO_TMDB_TV,
  MOOD_KEYWORD_MOVIE,
  MOOD_KEYWORD_TV,
  SUBTITLES_RECALL_LANGUAGES,
  TV_COMEDY_GENRE_ID,
  TV_HORROR_KEYWORD_ID,
  VIBE_KEYWORD_MAP,
  classifyEra,
  inferVibe,
  mapGenres,
} from './tmdb/constants.ts';
import { getRegion } from './region.ts';

export { getEraDateRange, TV_HORROR_KEYWORD_ID, VIBE_KEYWORD_MAP };

const API_BASE = '/api/tmdb';
const IMAGE_BASE = '/api/img/';
const SIZES = { xs: 'w92', sm: 'w185', md: 'w342', lg: 'w500', xl: 'w780' } as const;
const REQUEST_TIMEOUT_MS = 9_000;

export const isTmdbConfigured = (import.meta as { env?: { VITE_TMDB_DISABLED?: string } }).env?.VITE_TMDB_DISABLED !== 'true';

export function posterUrl(path: string | null, size: keyof typeof SIZES = 'lg'): string | null {
  if (!path) return null;
  const clean = path.startsWith('/') ? path.slice(1) : path;
  return `${IMAGE_BASE}${SIZES[size]}/${clean}`;
}

export function backdropUrl(path: string | null): string | null {
  if (!path) return null;
  const clean = path.startsWith('/') ? path.slice(1) : path;
  return `${IMAGE_BASE}${SIZES.xl}/${clean}`;
}

/** Allows only valid `https:` URLs for third-party links returned by TMDB. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Public TMDB page for a title — used by the "check before you watch" detail view. */
export function tmdbDetailsUrl(id: number, tmdbType: 'movie' | 'tv'): string {
  return `https://www.themoviedb.org/${tmdbType}/${id}`;
}

// Session-lifetime cache, keyed by the fully-built request URL. TMDB data
// for a given id/query is effectively static for the length of one visit
// (a title's cast, ratings, and similar-titles list don't change minute
// to minute), and several flows can request the exact same URL more than
// once — reopening a detail modal, retyping a search query you already
// ran, switching back to a title you just viewed. `inflight` also
// collapses concurrent duplicate requests (e.g. two UI elements both
// asking for the same title's watch providers on the same render) into
// one network call instead of two.
const responseCache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
const CACHE_MAX = 300; // bounds memory on a very long session; oldest entries drop first

/** Clears the in-memory TMDB session cache (used by unit tests for isolation). */
export function __resetTmdbCacheForTests(): void {
  responseCache.clear();
  inflight.clear();
}

/**
 * Fetches with a hard timeout and one retry. Mobile networks in particular
 * stall requests far more often than they hard-fail them — without a
 * timeout, a single slow request could leave the results screen hanging
 * indefinitely even though five other requests already came back fine.
 */
async function tmdbFetch<T>(path: string, params: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
  const effectiveLocale = getLocale();
  const mergedParams =
    params.language !== undefined || effectiveLocale === 'en-US'
      ? params
      : { ...params, language: effectiveLocale };
  const sp = new URLSearchParams(mergedParams);
  const qs = sp.toString();
  const cacheKey = `${API_BASE}${path}${qs ? `?${qs}` : ''}`;

  const cached = responseCache.get(cacheKey);
  if (cached !== undefined) return cached as T;

  // A cancellable request (live search-as-you-type) must not be shared
  // with other callers — aborting it would cancel theirs too — so it
  // skips the in-flight dedupe, though its result still lands in the cache.
  let result: T;
  if (signal) {
    result = await tmdbFetchUncached<T>(cacheKey, signal);
  } else {
    const existing = inflight.get(cacheKey);
    if (existing) return existing as Promise<T>;
    const promise = tmdbFetchUncached<T>(cacheKey).finally(() => inflight.delete(cacheKey));
    inflight.set(cacheKey, promise);
    result = await promise;
  }
  if (responseCache.size >= CACHE_MAX) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
  responseCache.set(cacheKey, result);
  return result;
}

class TmdbHttpError extends Error {
  readonly status: number;

  constructor(status: number, url: string) {
    super(`TMDB ${status}: ${url}`);
    this.name = 'TmdbHttpError';
    this.status = status;
  }
}

async function tmdbFetchUncached<T>(url: string, signal?: AbortSignal): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
      if (!res.ok) throw new TmdbHttpError(res.status, url);
      return (await res.json()) as T;
    } catch (err) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); // never retry a cancelled request
      // Never retry client/rate-limit responses (4xx, including 404 and 429);
      // only retry network errors, timeouts, and 5xx server failures.
      if (err instanceof TmdbHttpError && err.status < 500) throw err;
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`TMDB request failed: ${url}`);
}

// ── Genre mapping ────────────────────────────────────────────────────────
// TMDB genre ids differ slightly between movie and tv. We map both onto our
// Map TMDB's numeric genre ids into Moodsift's internal vocabulary via `./tmdb/constants.ts`.

export interface DiscoverBatchResult {
  items: CatalogItem[];
  exactCount: number;
  backfillReason: string | null;
}

interface TmdbRawResult {
  id: number;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  genre_ids: number[];
  original_language: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  overview: string;
}

function toCatalogItem(raw: TmdbRawResult, tmdbType: 'movie' | 'tv'): CatalogItem | null {
  const title = raw.title ?? raw.name;
  const dateStr = raw.release_date ?? raw.first_air_date;
  if (!title || !dateStr) return null;
  const year = Number(dateStr.slice(0, 4));
  if (!Number.isSafeInteger(year) || year < 1870 || year > 2100) return null;

  const safeVoteAvg = Number.isFinite(raw.vote_average) ? Math.max(0, Math.min(10, raw.vote_average)) : 0;
  const safeVoteCount = Number.isFinite(raw.vote_count) && raw.vote_count > 0 ? Math.floor(raw.vote_count) : 0;
  const safePopularity = Number.isFinite(raw.popularity) && raw.popularity > 0 ? raw.popularity : 0;

  const genres = mapGenres(raw.genre_ids ?? [], tmdbType, raw.original_language);
  return {
    id: raw.id,
    title,
    year,
    type: tmdbType === 'movie' ? 'movie' : 'series',
    tmdbType,
    posterPath: raw.poster_path,
    backdropPath: raw.backdrop_path,
    genreIds: raw.genre_ids ?? [],
    genres,
    vibe: inferVibe(genres, safeVoteAvg, safePopularity),
    language: raw.original_language,
    era: classifyEra(year),
    voteAverage: safeVoteAvg,
    voteCount: safeVoteCount,
    popularity: safePopularity,
    overview: typeof raw.overview === 'string' ? raw.overview : '',
  };
}

export interface DiscoverFilters {
  mood?: MoodOption;
  vibe?: Vibe;
  era?: Era;
  format?: Format;
  language?: Language;
  contentType?: ContentType;
  providerIds?: readonly number[];
  watchRegion?: string;
}

/** Genre ids implied by contentType, on top of whatever `mood` already set.
 * Combined with mood's id via AND (TMDB's comma-joined `with_genres`) — e.g.
 * mood=comedy + contentType=cartoon asks for animated comedies specifically,
 * not just "anything animated OR anything funny". */
function contentTypeGenreId(contentType: ContentType | undefined): number | null {
  if (contentType === 'anime' || contentType === 'cartoon') return ANIMATION_GENRE_ID;
  if (contentType === 'sitcom') return TV_COMEDY_GENRE_ID;
  return null;
}

/**
 * Pulls a live candidate pool from TMDB across up to 3 pages per media type,
 * filtered server-side by genre/era/language where TMDB supports it. This is
 * the fix for "same recommendations every time" — the pool is now hundreds
 * of titles wide and actually shifts with the quiz answers, instead of a
 * fixed 30-item array re-sorted in place.
 *
 * `pageOffset` shifts the page window forward (e.g. offset 3 pulls pages
 * 4-6 instead of 1-3) so "show me different picks" can pull a genuinely
 * new batch from TMDB instead of re-sorting the same candidates.
 */
export async function discoverCandidates(
  filters: DiscoverFilters,
  pageOffset = 0
): Promise<CatalogItem[]> {
  // Sitcom is inherently a TV concept — force series-only regardless of the
  // quiz's format answer rather than wasting a request on "sitcom movies".
  // This also resolves the contradictory "movie + sitcom" combination: the
  // content type wins over the format, so it becomes series-only instead of
  // producing an empty job list (and a bogus "No matches").
  const sitcomOnly = filters.contentType === 'sitcom';
  const tvOnlyMood = filters.mood === 'reality';
  const miniseriesOnly = filters.format === 'miniseries';
  const wantMovies = filters.format !== 'series' && !miniseriesOnly && !sitcomOnly && !tvOnlyMood;
  const wantSeries = sitcomOnly || tvOnlyMood || miniseriesOnly || filters.format !== 'movie';
  const resolvedLangCode =
    filters.language &&
    filters.language !== 'english' &&
    filters.language !== 'subtitles' &&
    filters.language !== 'any_lang'
      ? filters.language
      : null;
  const providerList = (filters.providerIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0);
  const watchRegion = (filters.watchRegion ?? getRegion()).trim().toUpperCase();

  const range = filters.era ? getEraDateRange(filters.era) : null;
  const extraGenreId = contentTypeGenreId(filters.contentType);
  const vibeKeywords = filters.vibe ? VIBE_KEYWORD_MAP[filters.vibe] : undefined;
  const hasMoodGenre = filters.mood !== undefined && filters.mood !== 'surprise';

  const jobs: Promise<DiscoverPagesResult>[] = [];
  const additiveJobs: Promise<CatalogItem[]>[] = [];

  const fetchSingleLane = (path: string, params: Record<string, string>, tmdbType: 'movie' | 'tv'): Promise<CatalogItem[]> =>
    tmdbFetch<{ results?: TmdbRawResult[] }>(path, { ...params, page: String(1 + pageOffset) })
      .then((page) =>
        (page.results ?? []).map((raw) => toCatalogItem(raw, tmdbType)).filter((item): item is CatalogItem => item !== null)
      )
      .catch(() => []);

  if (wantMovies) {
    const params: Record<string, string> = {
      sort_by: 'popularity.desc',
      'vote_count.gte': '150',
      include_adult: 'false',
    };
    const genreIds = new Set<number>();
    const movieMoodKw = hasMoodGenre && filters.mood && filters.mood !== 'surprise' ? MOOD_KEYWORD_MOVIE[filters.mood] : undefined;
    if (movieMoodKw) {
      params.with_keywords = movieMoodKw;
    } else if (hasMoodGenre && filters.mood && filters.mood !== 'surprise') {
      genreIds.add(GENRE_TO_TMDB_MOVIE[filters.mood]);
    }
    if (extraGenreId) genreIds.add(extraGenreId);
    if (genreIds.size) params.with_genres = [...genreIds].join(',');

    if (range) {
      params['primary_release_date.gte'] = range[0];
      params['primary_release_date.lte'] = range[1];
    }
    if (filters.contentType === 'anime') params.with_original_language = 'ja';
    else if (filters.language === 'english') params.with_original_language = 'en';
    else if (resolvedLangCode) params.with_original_language = resolvedLangCode;
    if (providerList.length > 0 && /^[A-Z]{2}$/.test(watchRegion)) {
      params.with_watch_providers = providerList.join('|');
      params.watch_region = watchRegion;
      params.with_watch_monetization_types = 'flatrate';
    }

    jobs.push(fetchDiscoverPages('/discover/movie', params, 'movie', pageOffset));

    if (vibeKeywords?.movie.length && !movieMoodKw) {
      additiveJobs.push(fetchSingleLane('/discover/movie', { ...params, with_keywords: vibeKeywords.movie.join('|') }, 'movie'));
    }
    if (filters.language === 'subtitles' && filters.contentType !== 'anime') {
      for (const lang of SUBTITLES_RECALL_LANGUAGES) {
        additiveJobs.push(fetchSingleLane('/discover/movie', { ...params, with_original_language: lang }, 'movie'));
      }
    }
  }

  if (wantSeries) {
    const params: Record<string, string> = {
      sort_by: 'popularity.desc',
      'vote_count.gte': '100',
      include_adult: 'false',
    };
    if (miniseriesOnly) params.with_type = '2';
    const genreIds = new Set<number>();
    const tvMoodKw = hasMoodGenre && filters.mood && filters.mood !== 'surprise' ? MOOD_KEYWORD_TV[filters.mood] : undefined;
    if (tvMoodKw) {
      // TMDB treats horror/romance/true_story/standup/superhero on TV via keywords.
      params.with_keywords = tvMoodKw;
    } else if (hasMoodGenre && filters.mood && filters.mood !== 'surprise') {
      genreIds.add(GENRE_TO_TMDB_TV[filters.mood]);
    }
    if (extraGenreId) genreIds.add(extraGenreId);
    if (genreIds.size) params.with_genres = [...genreIds].join(',');

    if (range) {
      params['first_air_date.gte'] = range[0];
      params['first_air_date.lte'] = range[1];
    }
    if (filters.contentType === 'anime') params.with_original_language = 'ja';
    else if (filters.language === 'english') params.with_original_language = 'en';
    else if (resolvedLangCode) params.with_original_language = resolvedLangCode;
    if (providerList.length > 0 && /^[A-Z]{2}$/.test(watchRegion)) {
      params.with_watch_providers = providerList.join('|');
      params.watch_region = watchRegion;
      params.with_watch_monetization_types = 'flatrate';
    }

    jobs.push(fetchDiscoverPages('/discover/tv', params, 'tv', pageOffset));

    if (vibeKeywords?.tv.length && !tvMoodKw) {
      additiveJobs.push(fetchSingleLane('/discover/tv', { ...params, with_keywords: vibeKeywords.tv.join('|') }, 'tv'));
    }
    if (filters.language === 'subtitles' && filters.contentType !== 'anime') {
      for (const lang of SUBTITLES_RECALL_LANGUAGES) {
        additiveJobs.push(fetchSingleLane('/discover/tv', { ...params, with_original_language: lang }, 'tv'));
      }
    }
  }

  const [results, extras] = await Promise.all([Promise.all(jobs), Promise.all(additiveJobs)]);
  const failed = results.reduce((n, r) => n + r.failedPages, 0);
  const total = results.reduce((n, r) => n + r.totalPages, 0);
  // Every page failing is an outage (network/auth/rate limit), not "no
  // matches" — surface it so the UI can offer a retry instead of lying.
  if (total > 0 && failed === total) throw new TmdbUnavailableError();
  const seen = new Set<string>();
  const combined: CatalogItem[] = [];
  for (const item of [...results.flatMap((r) => r.items), ...extras.flat()]) {
    const k = mediaKey(item.tmdbType, item.id);
    if (seen.has(k)) continue;
    seen.add(k);
    combined.push(item);
  }
  return combined;
}

/** Cap for the landing gallery — a decorative showcase, not a catalog. */
const SHOWCASE_MAX = 8;

/**
 * A small, popularity-ordered set of titles for the landing-page gallery.
 *
 * Deliberately NOT `discoverCandidates()`: that pipeline pulls several pages
 * per media type to feed the scoring engine, which is far more traffic than
 * a decorative carousel needs. This makes exactly one request per media type
 * (two total), through the same `tmdbFetch` so auth, timeout, retry and the
 * session cache behave identically.
 *
 * These are *popular* titles, not recommendations — nothing here is scored
 * against anyone's taste, and callers must not present it as personalised.
 *
 * Only titles with a poster are returned (it is a visual gallery). Movies and
 * series are balanced (up to four each, topped up from the other type if one
 * runs short) and interleaved so the deck alternates; within each type the
 * order is TMDB popularity. A title with a backdrop is preferred over a
 * poster-only one when there is a choice, but poster-only is still allowed.
 *
 * Pass a signal to cancel on navigation; an abort rejects with `AbortError`.
 * Rejects with `TmdbUnavailableError` only if *both* requests fail.
 */
export async function getLandingShowcase(signal?: AbortSignal): Promise<CatalogItem[]> {
  const base = { sort_by: 'popularity.desc', include_adult: 'false', page: '1' };
  const load = (path: string, voteCount: string, type: 'movie' | 'tv'): Promise<CatalogItem[] | null> =>
    tmdbFetch<{ results?: TmdbRawResult[] }>(path, { ...base, 'vote_count.gte': voteCount }, signal).then(
      (page) => {
        const items: CatalogItem[] = [];
        for (const raw of page.results ?? []) {
          const item = toCatalogItem(raw, type);
          if (item) items.push(item);
        }
        return items;
      },
      (err: unknown) => {
        if (signal?.aborted) throw err; // a cancelled load is not a "failure" — let it propagate
        return null;
      }
    );

  const [movies, shows] = await Promise.all([load('/discover/movie', '150', 'movie'), load('/discover/tv', '100', 'tv')]);
  if (movies === null && shows === null) throw new TmdbUnavailableError();

  const seen = new Set<string>();
  const usable = (list: CatalogItem[] | null): CatalogItem[] =>
    (list ?? [])
      .filter((item) => {
        const key = `${item.tmdbType}:${item.id}`;
        if (!item.posterPath || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => b.popularity - a.popularity);

  const pools = [usable(movies), usable(shows)];
  // Each type's pool: backdrop-having titles first (stable, so popularity
  // order survives inside each group), poster-only titles as the fallback.
  const ranked = pools.map((pool) => [...pool.filter((i) => i.backdropPath), ...pool.filter((i) => !i.backdropPath)]);

  const picked: CatalogItem[][] = [[], []];
  const quota = SHOWCASE_MAX / 2;
  for (let t = 0; t < 2; t++) picked[t] = ranked[t]!.slice(0, quota);
  // Top up from whichever type still has spare titles if the other fell short.
  for (let t = 0; t < 2; t++) {
    const other = 1 - t;
    const spare = ranked[other]!.slice(picked[other]!.length);
    picked[other] = [...picked[other]!, ...spare.slice(0, Math.max(0, quota - picked[t]!.length))];
  }

  // Interleave, leading with whichever type holds the single most popular title.
  const lead = (picked[0]![0]?.popularity ?? -1) >= (picked[1]![0]?.popularity ?? -1) ? 0 : 1;
  const a = picked[lead]!.sort((x, y) => y.popularity - x.popularity);
  const b = picked[1 - lead]!.sort((x, y) => y.popularity - x.popularity);
  const out: CatalogItem[] = [];
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < SHOWCASE_MAX; i++) {
    if (a[i]) out.push(a[i]!);
    if (b[i] && out.length < SHOWCASE_MAX) out.push(b[i]!);
  }
  return out;
}

/** Thrown when every TMDB request for a discovery pass failed. */
export class TmdbUnavailableError extends Error {
  constructor() {
    super('TMDB is unreachable right now.');
    this.name = 'TmdbUnavailableError';
  }
}

interface DiscoverPagesResult {
  items: CatalogItem[];
  failedPages: number;
  totalPages: number;
}

async function fetchDiscoverPages(
  path: string,
  params: Record<string, string>,
  tmdbType: 'movie' | 'tv',
  pageOffset = 0
): Promise<DiscoverPagesResult> {
  const pageNumbers = [1, 2, 3];
  let failedPages = 0;
  const pages = await Promise.all(
    pageNumbers.map((page) =>
      tmdbFetch<{ results: TmdbRawResult[] }>(path, { ...params, page: String(page + pageOffset) }).catch(() => {
        failedPages++;
        return { results: [] as TmdbRawResult[] };
      })
    )
  );
  const items: CatalogItem[] = [];
  for (const page of pages) {
    for (const raw of page.results) {
      const item = toCatalogItem(raw, tmdbType);
      if (item) items.push(item);
    }
  }
  return { items, failedPages, totalPages: pageNumbers.length };
}

/** Used by the rating step to resolve a small, well-known seed list to live posters/ids. */
export async function searchTitle(
  title: string,
  tmdbType: 'movie' | 'tv',
  year?: number
): Promise<{ id: number; posterPath: string | null } | null> {
  const path = tmdbType === 'movie' ? '/search/movie' : '/search/tv';
  const params: Record<string, string> = { query: title };
  if (year) params[tmdbType === 'movie' ? 'year' : 'first_air_date_year'] = String(year);
  const data = await tmdbFetch<{ results: TmdbRawResult[] }>(path, params);
  // With a year supplied, prefer a result whose date actually matches so a
  // remake/namesake doesn't win just by being listed first.
  const dated = (r: TmdbRawResult) => Number((r.release_date ?? r.first_air_date ?? '').slice(0, 4));
  const first = (year ? data.results.find((r) => dated(r) === year) : undefined) ?? data.results[0];
  if (!first) return null;
  return { id: first.id, posterPath: first.poster_path };
}

/**
 * Resolves one title (+ release year) to a full CatalogItem — used by the
 * Letterboxd import, where title-only matching picks the wrong remake.
 * Tries the requested type first, and when the year is known only accepts
 * a result whose date is within a year of it (exports and TMDB sometimes
 * disagree by one year across regional release dates).
 */
export async function findCatalogItem(title: string, year: number, signal?: AbortSignal): Promise<CatalogItem | null> {
  const search = async (filterYear?: number): Promise<CatalogItem[]> => {
    const params: Record<string, string> = { query: title, include_adult: 'false', language: 'en-US' };
    if (filterYear) params.year = String(filterYear);
    const data = await tmdbFetch<{ results: TmdbRawResult[] }>('/search/movie', params, signal);
    // The whole page (up to 20), not just the first few: for a title with
    // many namesakes the right one can sit well down the relevance order.
    return data.results.map((raw) => toCatalogItem(raw, 'movie')).filter((item): item is CatalogItem => item !== null);
  };

  const closest = (items: CatalogItem[]): CatalogItem | null => {
    let best: CatalogItem | null = null;
    let bestDiff = Infinity;
    for (const item of items) {
      const diff = Math.abs(item.year - year);
      if (diff <= 1 && diff < bestDiff) {
        best = item;
        bestDiff = diff;
      }
    }
    return best;
  };

  if (!year) return (await search())[0] ?? null;

  // 1. Ask TMDB to narrow to the stated year — this surfaces an exact
  //    title+year match even among many namesakes.
  const exact = (await search(year)).find((i) => i.year === year);
  if (exact) return exact;

  // 2. Unfiltered, for a film TMDB dates a year off from Letterboxd.
  const loose = closest(await search());
  if (loose) return loose;

  // 3. Last resort: the adjacent years, filtered, so a namesake-heavy
  //    title that is off by one is still found. Closest year wins; ties
  //    keep the earlier-year-first order.
  //    One search failing must not discard the other's result.
  const settled = await Promise.allSettled([search(year - 1), search(year + 1)]);
  const found = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failure = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  // Both failed: surface the error. One failed: use what the other found.
  if (failure && settled.every((r) => r.status === 'rejected')) throw failure.reason;
  return closest(found);
}

/**
 * Resolves an IMDb `tt…` id to a CatalogItem via TMDB's external-id lookup —
 * exact, so there is no title guessing between remakes. Returns null when TMDB
 * has no usable movie/TV entry for it, or the id is not tt followed by 6–10
 * digits. `preferTv` only breaks a tie when TMDB lists
 * both a movie and a TV match for the same id.
 * Request failures (HTTP, network, timeout or JSON parsing) propagate after
 * the connector's retry. An aborted uncached request rejects with AbortError.
 */
export async function findByImdbId(imdbId: string, preferTv: boolean, signal?: AbortSignal): Promise<CatalogItem | null> {
  if (!/^tt\d{5,12}$/.test(imdbId)) return null;
  const data = await tmdbFetch<{ movie_results?: TmdbRawResult[]; tv_results?: TmdbRawResult[] }>(
    `/find/${imdbId}`,
    { external_source: 'imdb_id', language: 'en-US' },
    signal
  );
  const movie = (data.movie_results ?? []).map((r) => toCatalogItem(r, 'movie')).find((i): i is CatalogItem => i !== null) ?? null;
  const tv = (data.tv_results ?? []).map((r) => toCatalogItem(r, 'tv')).find((i): i is CatalogItem => i !== null) ?? null;
  return preferTv ? (tv ?? movie) : (movie ?? tv);
}

/**
 * Resolves an IMDb `nm…` person id to a TMDB PersonSummary via TMDB's
 * external-id lookup. Returns null when no matching person exists or the id is invalid.
 */
export async function findPersonByImdbId(imdbId: string, signal?: AbortSignal): Promise<PersonSummary | null> {
  if (!/^nm\d{5,12}$/.test(imdbId)) return null;
  const data = await tmdbFetch<{ person_results?: TmdbPersonSearchRaw[] }>(
    `/find/${imdbId}`,
    { external_source: 'imdb_id' },
    signal
  );
  const hit = (data.person_results ?? []).find((p) => Number.isSafeInteger(p.id) && p.id > 0 && !!p.name);
  if (!hit) return null;
  const knownFor = (Array.isArray(hit.known_for) ? hit.known_for : [])
    .map((k) => (typeof k.title === 'string' ? k.title : typeof k.name === 'string' ? k.name : ''))
    .filter(Boolean)
    .slice(0, 3);
  return {
    id: hit.id,
    name: hit.name,
    profilePath: hit.profile_path ?? null,
    knownForDepartment: hit.known_for_department ?? '',
    ...(knownFor.length ? { knownFor } : {}),
  };
}

interface TmdbMultiSearchRaw extends TmdbRawResult {
  media_type: 'movie' | 'tv' | 'person';
}

/**
 * Free-text search across movies and TV in one call, for the "search a
 * title" screen. Filters out `person` results (TMDB's /search/multi mixes
 * actors/directors into the same endpoint) and anything with too few
 * votes to be a meaningful search match, but keeps the threshold low
 * (unlike discoverCandidates' 100-150) since a direct name search should
 * still surface a title the user is specifically looking for even if
 * it's obscure.
 */
export async function searchMulti(query: string, signal?: AbortSignal): Promise<CatalogItem[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const data = await tmdbFetch<{ results: TmdbMultiSearchRaw[] }>(
    '/search/multi',
    { query: trimmed, include_adult: 'false' },
    signal
  );
  const items: CatalogItem[] = [];
  for (const raw of data.results) {
    if (raw.media_type !== 'movie' && raw.media_type !== 'tv') continue;
    const item = toCatalogItem(raw, raw.media_type);
    if (item) items.push(item);
  }
  return items;
}

/**
 * "People don't have the same taste every time" — rather than run a
 * single title through our own quiz-calibrated genre/vibe engine (which
 * is tuned for *this user's* stated preferences, not for "what's
 * actually similar to this specific title"), this defers to TMDB's own
 * similarity data: /recommendations (collaborative-filtering — what
 * users who engaged with this title also engaged with) merged with
 * /similar (genre/keyword/cast overlap) as a fallback for when
 * recommendations is thin, which it often is for less mainstream titles.
 * Deduped, with the source title itself excluded.
 */
function matchesDiscoverFilters(item: CatalogItem, filters?: DiscoverFilters): boolean {
  if (!filters) return true;
  if (filters.era && filters.era !== 'any' && !yearMatchesEra(item.year, item.era, filters.era)) return false;
  const sitcomOnly = filters.contentType === 'sitcom';
  const tvOnlyMood = filters.mood === 'reality';
  const miniseriesOnly = filters.format === 'miniseries';
  const wantMovies = filters.format !== 'series' && !miniseriesOnly && !sitcomOnly && !tvOnlyMood;
  const wantSeries = sitcomOnly || tvOnlyMood || miniseriesOnly || filters.format !== 'movie';
  const resolvedLangCode =
    filters.language &&
    filters.language !== 'english' &&
    filters.language !== 'subtitles' &&
    filters.language !== 'any_lang'
      ? filters.language
      : null;
  if (item.tmdbType === 'movie' && !wantMovies) return false;
  if (item.tmdbType === 'tv' && !wantSeries) return false;
  if (filters.contentType === 'anime') {
    if (item.language !== 'ja' || !item.genres.includes('anime')) return false;
  } else if (filters.contentType === 'cartoon') {
    if (!item.genres.includes('cartoon')) return false;
  } else if (filters.contentType === 'sitcom') {
    if (!item.genres.includes('sitcom')) return false;
  } else if (filters.language === 'english' && item.language !== 'en') {
    return false;
  } else if (resolvedLangCode && item.language !== resolvedLangCode) {
    return false;
  }
  return true;
}

export async function getSimilarTitles(
  id: number,
  tmdbType: 'movie' | 'tv',
  filters?: DiscoverFilters
): Promise<CatalogItem[]> {
  if (filters) {
    const sitcomOnly = filters.contentType === 'sitcom';
    const wantMovies = filters.format !== 'series' && !sitcomOnly;
    const wantSeries = sitcomOnly || filters.format !== 'movie';
    if ((tmdbType === 'movie' && !wantMovies) || (tmdbType === 'tv' && !wantSeries)) return [];
  }
  let failures = 0;
  const soft = () => {
    failures++;
    return { results: [] as TmdbRawResult[] };
  };
  const [recs, similar] = await Promise.all([
    tmdbFetch<{ results: TmdbRawResult[] }>(`/${tmdbType}/${id}/recommendations`, {}).catch(soft),
    tmdbFetch<{ results: TmdbRawResult[] }>(`/${tmdbType}/${id}/similar`, {}).catch(soft),
  ]);
  // Both sources failing is an outage, not "TMDB has nothing similar" —
  // callers can tell the two apart and offer a retry for the former.
  if (failures === 2) throw new TmdbUnavailableError();

  const seen = new Set<number>([id]);
  const items: CatalogItem[] = [];
  // Recommendations first — it's the stronger signal — similar only fills gaps.
  for (const raw of [...recs.results, ...similar.results]) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const item = toCatalogItem(raw, tmdbType);
    if (item && matchesDiscoverFilters(item, filters)) items.push(item);
  }
  return items;
}

export interface WatchProvider {
  name: string;
  logoPath: string | null;
}

export interface WatchProviders {
  region: string;
  /** Set when the requested region had no data and `region` is a fallback. */
  fallbackFrom?: string;
  link: string | null;
  stream: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
}

interface TmdbWatchProviderRaw {
  provider_name: string;
  logo_path: string | null;
}

interface TmdbWatchProvidersRaw {
  link: string;
  flatrate?: TmdbWatchProviderRaw[];
  rent?: TmdbWatchProviderRaw[];
  buy?: TmdbWatchProviderRaw[];
}

/**
 * TMDB's /watch/providers is powered by JustWatch and is region-locked —
 * results genuinely differ by country because of licensing. The region
 * used is whatever `region.ts`'s getRegion() currently resolves to: a
 * manual pick from the region selector if the user has made one, else a
 * guess from the browser's locale (e.g. "en-US" → "US"), falling back to
 * US, the largest single dataset. Availability data is provided by
 * JustWatch via TMDB, not guaranteed complete or current — always paired
 * with a "check {provider}" link, never presented as a standalone
 * purchase/play action.
 */
export async function getWatchProviders(id: number, tmdbType: 'movie' | 'tv'): Promise<WatchProviders | null> {
  const region = getRegion();
  try {
    const data = await tmdbFetch<{ results: Record<string, TmdbWatchProvidersRaw> }>(
      `/${tmdbType}/${id}/watch/providers`,
      {}
    );
    const entry = data.results[region] ?? data.results.US;
    if (!entry) return null;
    const toList = (arr?: TmdbWatchProviderRaw[]): WatchProvider[] =>
      (arr ?? []).map((p) => ({ name: p.provider_name, logoPath: p.logo_path }));
    return {
      region: data.results[region] ? region : 'US',
      // Set when the chosen region had no entry and we fell back to US, so
      // the UI can say so instead of silently showing another market.
      fallbackFrom: data.results[region] ? undefined : region,
      link: safeHttpsUrl(entry.link),
      stream: toList(entry.flatrate),
      rent: toList(entry.rent),
      buy: toList(entry.buy),
    };
  } catch {
    return null;
  }
}

export function providerLogoUrl(logoPath: string | null): string | null {
  if (!logoPath) return null;
  const clean = logoPath.startsWith('/') ? logoPath.slice(1) : logoPath;
  return `${IMAGE_BASE}w92/${clean}`;
}

export function personImageUrl(profilePath: string | null): string | null {
  if (!profilePath) return null;
  const clean = profilePath.startsWith('/') ? profilePath.slice(1) : profilePath;
  return `${IMAGE_BASE}w185/${clean}`;
}

interface TmdbPersonSearchRaw {
  id: number;
  name: string;
  profile_path: string | null;
  known_for_department: string;
  known_for?: { title?: string; name?: string }[];
}

/** Search for a person (actor, director, etc.) by name. Kept separate
 * from searchMulti() rather than folded in — a title search and a
 * person search want different follow-up actions (similar titles vs. a
 * filmography), so the search screen treats them as parallel result
 * lists rather than one merged, type-ambiguous list. */
export async function searchPeople(query: string, signal?: AbortSignal): Promise<PersonSummary[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const data = await tmdbFetch<{ results: TmdbPersonSearchRaw[] }>(
    '/search/person',
    { query: trimmed, include_adult: 'false' },
    signal
  );
  return data.results
    .filter((p) => p.known_for_department) // filters out near-empty/junk entries
    .map((p) => {
      const knownFor = (Array.isArray(p.known_for) ? p.known_for : [])
        .map((k) => (typeof k.title === 'string' ? k.title : typeof k.name === 'string' ? k.name : ''))
        .filter(Boolean)
        .slice(0, 3);
      return { id: p.id, name: p.name, profilePath: p.profile_path, knownForDepartment: p.known_for_department, ...(knownFor.length ? { knownFor } : {}) };
    });
}

interface TmdbCastRaw {
  id: number;
  name: string;
  character: string;
  profile_path: string | null;
  order: number;
}
interface TmdbCrewRaw {
  id: number;
  name: string;
  job: string;
  profile_path: string | null;
}
interface TmdbCreatedByRaw {
  id: number;
  name: string;
  profile_path: string | null;
}

/**
 * Cast + director(s)/creator(s) for one title. Movies carry directors in
 * the crew list (job === 'Director'); TV shows put creators in a
 * separate top-level `created_by` field instead — TMDB's schema
 * genuinely differs here, not an oversight, so both are checked.
 */
export async function getCredits(id: number, tmdbType: 'movie' | 'tv'): Promise<Credits> {
  const data = await tmdbFetch<{
    cast: TmdbCastRaw[];
    crew: TmdbCrewRaw[];
    created_by?: TmdbCreatedByRaw[];
  }>(`/${tmdbType}/${id}/credits`, {});

  const cast: CastMember[] = [...data.cast]
    .sort((a, b) => a.order - b.order)
    .slice(0, 12)
    .map((c) => ({ id: c.id, name: c.name, character: c.character, profilePath: c.profile_path }));

  const directors: CrewMember[] =
    tmdbType === 'movie'
      ? data.crew
          .filter((c) => c.job === 'Director')
          .map((c) => ({ id: c.id, name: c.name, job: 'Director', profilePath: c.profile_path }))
      : (data.created_by ?? []).map((c) => ({ id: c.id, name: c.name, job: 'Creator', profilePath: c.profile_path }));

  return { cast, directors };
}

interface TmdbPersonDetailsRaw {
  id: number;
  name: string;
  profile_path: string | null;
  known_for_department: string;
  biography: string;
  birthday: string | null;
  place_of_birth: string | null;
}

interface TmdbCombinedCreditRaw extends TmdbRawResult {
  media_type: 'movie' | 'tv';
  job?: string;
}

export async function getPersonDetails(id: number): Promise<PersonDetails> {
  const p = await tmdbFetch<TmdbPersonDetailsRaw>(`/person/${id}`, {});
  return {
    id: p.id,
    name: p.name,
    profilePath: p.profile_path,
    knownForDepartment: p.known_for_department,
    biography: p.biography,
    birthday: p.birthday,
    placeOfBirth: p.place_of_birth,
  };
}

interface TmdbDetailsRaw extends Omit<TmdbRawResult, 'genre_ids'> {
  genres: { id: number; name: string }[];
}

/** Resolves a bare (id, tmdbType) to a full CatalogItem — needed when
 * navigation only carries an id, e.g. jumping to a title from a person's
 * filmography or a "pending search target" set by another screen.
 * /movie/{id} and /tv/{id} return `genres` as {id,name} objects rather
 * than the bare id array /discover and /search return, so this adapts
 * that shape before reusing the same toCatalogItem() mapper. */
export async function getTitleDetails(id: number, tmdbType: 'movie' | 'tv'): Promise<CatalogItem | null> {
  const raw = await tmdbFetch<TmdbDetailsRaw>(`/${tmdbType}/${id}`, {});
  return toCatalogItem({ ...raw, genre_ids: (raw.genres ?? []).map((g) => g.id) }, tmdbType);
}

/**
 * A person's best-known work, for the "best movies & shows" section of
 * their page — ranked by vote average with a vote-count floor (so a
 * one-review 9.8 short film doesn't outrank a broadly-loved title), the
 * same reasoning discoverCandidates() already applies elsewhere.
 */
export async function getPersonBestWork(id: number, limit = 12): Promise<CatalogItem[]> {
  const data = await tmdbFetch<{ cast?: TmdbCombinedCreditRaw[]; crew?: TmdbCombinedCreditRaw[] }>(
    `/person/${id}/combined_credits`,
    {}
  );
  const seen = new Set<string>();
  const items: CatalogItem[] = [];
  for (const raw of [...(data.cast ?? []), ...(data.crew ?? [])]) {
    if ((raw.media_type !== 'movie' && raw.media_type !== 'tv') || raw.vote_count < 50) continue;
    const key = mediaKey(raw.media_type, raw.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const item = toCatalogItem(raw, raw.media_type);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.voteAverage - a.voteAverage).slice(0, limit);
}

/** Searches people prioritizing directors (`known_for_department === 'Directing'`). */
export async function searchDirectors(query: string, signal?: AbortSignal): Promise<PersonSummary[]> {
  const people = await searchPeople(query, signal);
  return [...people].sort((a, b) => {
    const aDir = a.knownForDepartment === 'Directing' ? 0 : 1;
    const bDir = b.knownForDepartment === 'Directing' ? 0 : 1;
    return aDir - bDir;
  });
}

/** Returns titles specifically directed by this person (crew.job === 'Director'),
 * deduped by composite media key (`movie:123` / `tv:123`). */
export async function getDirectorWork(id: number, limit = 24): Promise<CatalogItem[]> {
  const data = await tmdbFetch<{ crew?: TmdbCombinedCreditRaw[] }>(
    `/person/${id}/combined_credits`,
    {}
  );
  const seen = new Set<string>();
  const items: CatalogItem[] = [];
  for (const raw of data.crew ?? []) {
    if (raw.job !== 'Director' || (raw.media_type !== 'movie' && raw.media_type !== 'tv')) continue;
    const key = mediaKey(raw.media_type, raw.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const item = toCatalogItem(raw, raw.media_type);
    if (item) items.push(item);
  }
  return items.sort((a, b) => b.voteAverage - a.voteAverage || b.voteCount - a.voteCount).slice(0, limit);
}

export interface TmdbGenreOption {
  id: number;
  name: string;
}

export async function getGenreList(tmdbType: 'movie' | 'tv', signal?: AbortSignal): Promise<TmdbGenreOption[]> {
  const data = await tmdbFetch<{ genres?: TmdbGenreOption[] }>(`/genre/${tmdbType}/list`, {}, signal);
  return data.genres ?? [];
}

const GENRE_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  scifi: ['science fiction', 'sci-fi & fantasy'],
  adventure: ['adventure', 'action & adventure'],
  action: ['action', 'action & adventure'],
  fantasy: ['fantasy', 'sci-fi & fantasy'],
  war: ['war', 'war & politics'],
  anime: ['animation'],
  cartoon: ['animation'],
  sitcom: ['comedy'],
};

/** Maps internal/parsed genre names to TMDB genre ids for a specific media type's list. */
export function resolveGenreIdsForType(
  names: readonly string[],
  genreList: readonly TmdbGenreOption[],
): number[] {
  const byName = new Map(genreList.map((g) => [g.name.toLowerCase(), g.id]));
  const ids = new Set<number>();
  for (const raw of names) {
    const key = raw.toLowerCase().trim();
    const candidates = GENRE_NAME_ALIASES[key] ?? [key];
    for (const candidate of candidates) {
      const id = byName.get(candidate);
      if (typeof id === 'number') {
        ids.add(id);
        break;
      }
    }
  }
  return [...ids];
}

export interface SearchFacetSpec {
  format?: 'movie' | 'tv' | 'both';
  genreIds?: number[];
  genreIdsByType?: { movie?: number[]; tv?: number[] };
  genreMatch?: 'any' | 'all';
  excludeGenreIds?: number[];
  excludeGenreIdsByType?: { movie?: number[]; tv?: number[] };
  keywordsByType?: { movie?: string[]; tv?: string[] };
  familySafe?: boolean;
  directorId?: number;
  castId?: number;
  yearFrom?: number;
  yearTo?: number;
  minRating?: number;
  minVotes?: number;
  maxRuntimeMin?: number;
  language?: string;
  sort?: 'relevance' | 'rating' | 'year' | 'popularity' | 'votes';
  page?: number;
}

const FACET_SORT_MAP: Record<NonNullable<SearchFacetSpec['sort']>, string> = {
  relevance: 'popularity.desc',
  popularity: 'popularity.desc',
  rating: 'vote_average.desc',
  year: 'primary_release_date.desc',
  votes: 'vote_count.desc',
};

function sortMergedItems(items: CatalogItem[], sort: SearchFacetSpec['sort'] = 'relevance'): CatalogItem[] {
  const out = [...items];
  if (sort === 'rating') {
    out.sort((a, b) => b.voteAverage - a.voteAverage || b.voteCount - a.voteCount);
  } else if (sort === 'year') {
    out.sort((a, b) => b.year - a.year || b.popularity - a.popularity);
  } else if (sort === 'votes') {
    out.sort((a, b) => b.voteCount - a.voteCount || b.voteAverage - a.voteAverage);
  } else {
    out.sort((a, b) => b.popularity - a.popularity || b.voteCount - a.voteCount);
  }
  return out;
}

function matchesFacetFilters(
  item: CatalogItem,
  facets: SearchFacetSpec,
  includeIds: number[],
  excludeIds: number[],
): boolean {
  if (facets.format === 'movie' && item.tmdbType !== 'movie') return false;
  if (facets.format === 'tv' && item.tmdbType !== 'tv') return false;
  if (facets.yearFrom && (!item.year || item.year < facets.yearFrom)) return false;
  if (facets.yearTo && (!item.year || item.year > facets.yearTo)) return false;
  if (typeof facets.minRating === 'number' && facets.minRating > 0 && item.voteAverage < facets.minRating) return false;
  const minVotes = typeof facets.minVotes === 'number' && facets.minVotes > 0
    ? facets.minVotes
    : facets.sort === 'rating'
      ? 50
      : 0;
  if (minVotes > 0 && item.voteCount < minVotes) return false;
  if (facets.language && item.language !== facets.language) return false;
  if (facets.familySafe && item.genres.includes('horror')) return false;
  if (includeIds.length > 0) {
    const have = new Set(item.genreIds);
    const ok = facets.genreMatch === 'any'
      ? includeIds.some((id) => have.has(id))
      : includeIds.every((id) => have.has(id));
    if (!ok) return false;
  }
  if (excludeIds.length > 0) {
    const have = new Set(item.genreIds);
    if (excludeIds.some((id) => have.has(id))) return false;
  }
  return true;
}

async function fetchPersonCredits(
  id: number,
  role: 'director' | 'cast',
  signal?: AbortSignal,
): Promise<CatalogItem[]> {
  const data = await tmdbFetch<{ cast?: TmdbCombinedCreditRaw[]; crew?: TmdbCombinedCreditRaw[] }>(
    `/person/${id}/combined_credits`,
    {},
    signal,
  );
  const rawList = role === 'director'
    ? (data.crew ?? []).filter((r) => r.job === 'Director')
    : (data.cast ?? []);
  const seen = new Set<string>();
  const items: CatalogItem[] = [];
  for (const raw of rawList) {
    if (raw.media_type !== 'movie' && raw.media_type !== 'tv') continue;
    const key = mediaKey(raw.media_type, raw.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const item = toCatalogItem(raw, raw.media_type);
    if (item) items.push(item);
  }
  return items;
}

/** IMDb-style structured discover query via the same-origin `/api/tmdb/discover/*` proxy.
 * Uses `/person/{id}/combined_credits` whenever `directorId` is set (strictly
 * `job === 'Director'`) or when `castId` queries TV (since TMDB `/discover/tv`
 * ignores `with_cast`/`with_crew`), and always sorts the merged movie+TV list. */
export async function discoverByFacets(facets: SearchFacetSpec, signal?: AbortSignal): Promise<CatalogItem[]> {
  const types: ('movie' | 'tv')[] =
    facets.format === 'movie' ? ['movie'] : facets.format === 'tv' ? ['tv'] : ['movie', 'tv'];

  const includeFor = (t: 'movie' | 'tv') => [
    ...new Set(facets.genreIdsByType?.[t] ?? facets.genreIds ?? []),
  ];
  const excludeFor = (t: 'movie' | 'tv') => [
    ...new Set([
      ...(facets.excludeGenreIdsByType?.[t] ?? facets.excludeGenreIds ?? []),
      ...(facets.familySafe && t === 'movie' ? [27] : []),
    ]),
  ];

  // Person credits path for director (always strict Director job) or TV cast.
  if (facets.directorId || (facets.castId && types.includes('tv'))) {
    const jobs: Promise<CatalogItem[]>[] = [];
    if (facets.directorId) jobs.push(fetchPersonCredits(facets.directorId, 'director', signal));
    if (facets.castId) jobs.push(fetchPersonCredits(facets.castId, 'cast', signal));
    const lists = await Promise.all(jobs);
    let pool = lists[0] ?? [];
    if (lists.length === 2) {
      const castKeys = new Set(lists[1]!.map((i) => mediaKey(i.tmdbType, i.id)));
      pool = pool.filter((i) => castKeys.has(mediaKey(i.tmdbType, i.id)));
    }
    const filtered = pool.filter((item) =>
      matchesFacetFilters(item, facets, includeFor(item.tmdbType), excludeFor(item.tmdbType)),
    );
    return sortMergedItems(filtered, facets.sort);
  }

  const requests = types.map(async (tmdbType) => {
    const params: Record<string, string> = {
      include_adult: 'false',
      page: String(Math.max(1, facets.page ?? 1)),
      sort_by:
        tmdbType === 'tv' && facets.sort === 'year'
          ? 'first_air_date.desc'
          : FACET_SORT_MAP[facets.sort ?? 'popularity'],
    };
    const incIds = includeFor(tmdbType);
    if (incIds.length > 0) {
      params.with_genres = incIds.join(facets.genreMatch === 'any' ? '|' : ',');
    }
    const excIds = excludeFor(tmdbType);
    if (excIds.length > 0) {
      params.without_genres = excIds.join(',');
    }
    const kwIds = facets.keywordsByType?.[tmdbType];
    if (kwIds && kwIds.length > 0) {
      params.with_keywords = kwIds.join('|');
    }
    if (facets.familySafe && tmdbType === 'movie') {
      params.certification_country = 'US';
      params['certification.lte'] = 'PG-13';
    }
    if (facets.castId && tmdbType === 'movie') params.with_cast = String(facets.castId);
    if (facets.yearFrom) {
      params[tmdbType === 'tv' ? 'first_air_date.gte' : 'primary_release_date.gte'] = `${facets.yearFrom}-01-01`;
    }
    if (facets.yearTo) {
      params[tmdbType === 'tv' ? 'first_air_date.lte' : 'primary_release_date.lte'] = `${facets.yearTo}-12-31`;
    }
    if (typeof facets.minRating === 'number' && facets.minRating > 0) {
      params['vote_average.gte'] = String(facets.minRating);
    }
    if (typeof facets.minVotes === 'number' && facets.minVotes > 0) {
      params['vote_count.gte'] = String(facets.minVotes);
    } else if (facets.sort === 'rating') {
      params['vote_count.gte'] = '200';
    }
    if (typeof facets.maxRuntimeMin === 'number' && facets.maxRuntimeMin > 0) {
      params['with_runtime.lte'] = String(facets.maxRuntimeMin);
    }
    if (facets.language) {
      params.with_original_language = facets.language;
    }

    const data = await tmdbFetch<{ results?: TmdbRawResult[] }>(`/discover/${tmdbType}`, params, signal);
    return (data.results ?? []).map((r) => toCatalogItem(r, tmdbType)).filter((x): x is CatalogItem => x !== null);
  });

  const chunks = await Promise.all(requests);
  const seen = new Set<string>();
  const combined: CatalogItem[] = [];
  for (const list of chunks) {
    for (const item of list) {
      const k = mediaKey(item.tmdbType, item.id);
      if (seen.has(k)) continue;
      seen.add(k);
      combined.push(item);
    }
  }
  return sortMergedItems(combined, facets.sort);
}

export interface TitleEnrichment {
  overview?: string;
  keywords: string[];
  genreIds: number[];
  peopleIds: number[];
  directorIds?: number[];
  actorIds?: number[];
  voteCount: number;
  runtimeMin?: number;
  certification?: string;
}

interface TmdbEnrichmentRaw {
  overview?: string;
  vote_count?: number;
  runtime?: number | null;
  episode_run_time?: number[];
  last_episode_to_air?: { runtime?: number | null } | null;
  genres?: { id: number; name: string }[];
  keywords?: {
    keywords?: { id: number; name: string }[];
    results?: { id: number; name: string }[];
  };
  credits?: {
    cast?: { id: number; name: string }[];
    crew?: { id: number; job?: string }[];
  };
  created_by?: { id: number }[];
  release_dates?: {
    results?: { iso_3166_1?: string; release_dates?: { certification?: string; type?: number }[] }[];
  };
  content_ratings?: {
    results?: { iso_3166_1?: string; rating?: string }[];
  };
}

function extractCertification(raw: TmdbEnrichmentRaw, tmdbType: 'movie' | 'tv'): string | undefined {
  const region = getRegion().toUpperCase();
  const pickRegions = region === 'US' ? ['US'] : [region, 'US'];

  if (tmdbType === 'movie') {
    const groups = raw.release_dates?.results ?? [];
    for (const code of pickRegions) {
      const match = groups.find((g) => g.iso_3166_1?.toUpperCase() === code);
      const dates = (match?.release_dates ?? []).filter((d) => typeof d.certification === 'string' && d.certification.trim().length > 0);
      if (dates.length === 0) continue;
      const preferred = dates.find((d) => d.type === 3) ?? dates.find((d) => d.type === 4) ?? dates[0];
      const cert = preferred?.certification?.trim();
      if (cert) return cert;
    }
    return undefined;
  }

  const ratings = raw.content_ratings?.results ?? [];
  for (const code of pickRegions) {
    const match = ratings.find((r) => r.iso_3166_1?.toUpperCase() === code);
    const cert = match?.rating?.trim();
    if (cert) return cert;
  }
  return undefined;
}

function extractRuntimeMin(raw: TmdbEnrichmentRaw, tmdbType: 'movie' | 'tv'): number | undefined {
  if (tmdbType === 'movie') {
    return typeof raw.runtime === 'number' && Number.isFinite(raw.runtime) && raw.runtime > 0
      ? Math.round(raw.runtime)
      : undefined;
  }
  const ep = Array.isArray(raw.episode_run_time)
    ? raw.episode_run_time.find((m) => typeof m === 'number' && Number.isFinite(m) && m > 0)
    : undefined;
  if (ep !== undefined) return Math.round(ep);
  const last = raw.last_episode_to_air?.runtime;
  return typeof last === 'number' && Number.isFinite(last) && last > 0 ? Math.round(last) : undefined;
}

/** Fetches bounded keywords, top cast/director peopleIds, overview, genreIds,
 * voteCount, runtimeMin, and certification via allowlisted `append_to_response`. */
export async function getTitleEnrichment(
  id: number,
  tmdbType: 'movie' | 'tv',
  signal?: AbortSignal
): Promise<TitleEnrichment | null> {
  try {
    const append = tmdbType === 'tv' ? 'keywords,credits,content_ratings' : 'keywords,credits,release_dates';
    const raw = await tmdbFetch<TmdbEnrichmentRaw>(
      `/${tmdbType}/${id}`,
      { append_to_response: append },
      signal
    );
    const kwList = tmdbType === 'tv' ? (raw.keywords?.results ?? []) : (raw.keywords?.keywords ?? []);
    const keywords = [...new Set(kwList.map((k) => k.name?.trim()).filter((n): n is string => Boolean(n)))].slice(0, 12);
    const genreIds = (raw.genres ?? []).map((g) => g.id).filter((g) => Number.isSafeInteger(g)).slice(0, 10);
    const directors = tmdbType === 'tv'
      ? (raw.created_by ?? []).map((p) => p.id)
      : (raw.credits?.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.id);
    const cast = (raw.credits?.cast ?? []).slice(0, 6).map((c) => c.id);
    const directorIds = [...new Set(directors.filter((p) => Number.isSafeInteger(p) && p >= 0))].slice(0, 4);
    const actorIds = [...new Set(cast.filter((p) => Number.isSafeInteger(p) && p >= 0))].slice(0, 6);
    const peopleIds = [...new Set([...directorIds, ...actorIds])].slice(0, 8);
    const overview = typeof raw.overview === 'string' && raw.overview.trim().length > 0
      ? raw.overview.replace(/\s+/g, ' ').trim().slice(0, 600)
      : undefined;
    const voteCount = Number.isFinite(raw.vote_count) ? Math.max(0, Math.trunc(raw.vote_count!)) : 0;
    const runtimeMin = extractRuntimeMin(raw, tmdbType);
    const certification = extractCertification(raw, tmdbType);
    return {
      overview,
      keywords,
      genreIds,
      peopleIds,
      directorIds,
      actorIds,
      voteCount,
      ...(runtimeMin !== undefined ? { runtimeMin } : {}),
      ...(certification !== undefined ? { certification } : {}),
    };
  } catch {
    return null;
  }
}

/** Popular trending titles for the Watched & Rated quick logger starter grid. */
export async function getTrendingStarter(limit = 20, signal?: AbortSignal): Promise<CatalogItem[]> {
  try {
    const data = await tmdbFetch<{ results?: (TmdbRawResult & { media_type?: string })[] }>(
      '/trending/all/week',
      {},
      signal
    );
    const out: CatalogItem[] = [];
    const seen = new Set<string>();
    for (const r of data.results ?? []) {
      if (r.media_type !== 'movie' && r.media_type !== 'tv') continue;
      const item = toCatalogItem(r, r.media_type);
      if (!item) continue;
      const k = mediaKey(item.tmdbType, item.id);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Fetches explicit English title & overview for English-only embedding models
 * (`bge-small-en-v1.5`) so localized TMDB display text never poisons vectors. */
export async function getEnglishEmbeddingSource(
  id: number,
  tmdbType: 'movie' | 'tv',
  signal?: AbortSignal
): Promise<{ title: string; overview: string } | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const raw = await tmdbFetch<{ title?: string; name?: string; overview?: string }>(
      `/${tmdbType}/${id}`,
      { language: 'en-US' },
      signal
    );
    const title = typeof raw.title === 'string' ? raw.title : typeof raw.name === 'string' ? raw.name : '';
    const overview = typeof raw.overview === 'string' ? raw.overview.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
    if (!title && !overview) return null;
    return { title, overview };
  } catch {
    return null;
  }
}

export interface MultiSourceRecallOptions {
  pageOffset?: number;
  seedOffset?: number;
  topHistoryGenres?: readonly Genre[];
  lovedSeeds?: readonly { id: number; tmdbType: 'movie' | 'tv' }[];
}

function buildQualityRecallParams(filters: DiscoverFilters, tmdbType: 'movie' | 'tv'): Record<string, string> {
  const params: Record<string, string> = {
    sort_by: 'vote_average.desc',
    'vote_count.gte': tmdbType === 'movie' ? '500' : '300',
    include_adult: 'false',
  };
  if (filters.format === 'miniseries' && tmdbType === 'tv') params.with_type = '2';
  const hasMoodGenre = filters.mood !== undefined && filters.mood !== 'surprise';
  const genreIds = new Set<number>();
  const moodKw =
    hasMoodGenre && filters.mood && filters.mood !== 'surprise'
      ? (tmdbType === 'movie' ? MOOD_KEYWORD_MOVIE[filters.mood] : MOOD_KEYWORD_TV[filters.mood])
      : undefined;
  if (moodKw) params.with_keywords = moodKw;
  else if (hasMoodGenre && filters.mood && filters.mood !== 'surprise') {
    genreIds.add(tmdbType === 'movie' ? GENRE_TO_TMDB_MOVIE[filters.mood] : GENRE_TO_TMDB_TV[filters.mood]);
  }
  const extraGenreId = contentTypeGenreId(filters.contentType);
  if (extraGenreId) genreIds.add(extraGenreId);
  if (genreIds.size) params.with_genres = [...genreIds].join(',');
  const range = filters.era ? getEraDateRange(filters.era) : null;
  if (range) {
    params[tmdbType === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte'] = range[0];
    params[tmdbType === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte'] = range[1];
  }
  const resolvedLangCode =
    filters.language && filters.language !== 'english' && filters.language !== 'subtitles' && filters.language !== 'any_lang'
      ? filters.language
      : null;
  if (filters.contentType === 'anime') params.with_original_language = 'ja';
  else if (filters.language === 'english') params.with_original_language = 'en';
  else if (resolvedLangCode) params.with_original_language = resolvedLangCode;
  if (filters.providerIds?.length && filters.watchRegion && /^[A-Z]{2}$/.test(filters.watchRegion)) {
    params.with_watch_providers = [...new Set(filters.providerIds.filter((n) => Number.isSafeInteger(n) && n > 0))].join('|');
    params.watch_region = filters.watchRegion;
    params.with_watch_monetization_types = 'flatrate';
  }
  return params;
}

/** YouTube-style Stage-1 multi-source recall combining:
 *   1. Primary quiz `/discover` query (`popularity.desc`)
 *   2. Quality-sorted `/discover` lane (`vote_average.desc` + higher vote floor)
 *   3. Up to 2 top genres from Taste Memory (skipped when paused/empty)
 *   4. `/similar` for up to 2 highest-rated recent titles (rotated by `seedOffset`)
 * Deduplicates by composite media key and respects `era` hard filter. */
export async function discoverMultiSourceCandidates(
  filters: DiscoverFilters,
  opts: MultiSourceRecallOptions = {}
): Promise<CatalogItem[]> {
  const pageOffset = opts.pageOffset ?? 0;
  const seedOffset = Math.max(0, Math.trunc(opts.seedOffset ?? 0));
  const primary = await discoverCandidates(filters, pageOffset);
  const extraJobs: Promise<CatalogItem[]>[] = [];

  const sitcomOnly = filters.contentType === 'sitcom';
  const tvOnlyMood = filters.mood === 'reality';
  const miniseriesOnly = filters.format === 'miniseries';
  const wantMovies = filters.format !== 'series' && !miniseriesOnly && !sitcomOnly && !tvOnlyMood;
  const wantSeries = sitcomOnly || tvOnlyMood || miniseriesOnly || filters.format !== 'movie';
  const qualityFetch = (path: string, params: Record<string, string>, tmdbType: 'movie' | 'tv') =>
    tmdbFetch<{ results?: TmdbRawResult[] }>(path, { ...params, page: String(1 + pageOffset) })
      .then((p) => (p.results ?? []).map((r) => toCatalogItem(r, tmdbType)).filter((i): i is CatalogItem => i !== null))
      .catch(() => []);
  if (wantMovies) extraJobs.push(qualityFetch('/discover/movie', buildQualityRecallParams(filters, 'movie'), 'movie'));
  if (wantSeries) extraJobs.push(qualityFetch('/discover/tv', buildQualityRecallParams(filters, 'tv'), 'tv'));

  const tasteGenres = (opts.topHistoryGenres ?? [])
    .filter((g) => g !== filters.mood)
    .slice(0, 2);
  for (const g of tasteGenres) {
    extraJobs.push(
      discoverCandidates({ ...filters, mood: g }, pageOffset).catch(() => [])
    );
  }

  const allSeeds = opts.lovedSeeds ?? [];
  const rotatedSeeds =
    allSeeds.length > 2
      ? [...allSeeds.slice(seedOffset % allSeeds.length), ...allSeeds.slice(0, seedOffset % allSeeds.length)].slice(0, 2)
      : allSeeds.slice(0, 2);
  for (const seed of rotatedSeeds) {
    extraJobs.push(
      getSimilarTitles(seed.id, seed.tmdbType, filters).catch(() => [])
    );
  }

  if (extraJobs.length === 0) return primary;
  const extras = await Promise.all(extraJobs);
  const seen = new Set<string>();
  const combined: CatalogItem[] = [];
  for (const item of [...primary, ...extras.flat()]) {
    if (filters.era && filters.era !== 'any' && !yearMatchesEra(item.year, item.era, filters.era)) continue;
    const k = mediaKey(item.tmdbType, item.id);
    if (seen.has(k)) continue;
    seen.add(k);
    combined.push(item);
  }
  return combined;
}

export interface TvSeasonSummary {
  readonly seasonNumber: number;
  readonly name: string;
  readonly episodeCount: number;
  readonly airDate: string | null;
}

export interface TvSeriesMeta {
  readonly id: number;
  readonly numberOfSeasons: number;
  readonly numberOfEpisodes: number;
  readonly status: string;
  readonly firstAirDate: string | null;
  readonly lastAirDate: string | null;
  readonly seasons: readonly TvSeasonSummary[];
}

export interface TvEpisodeMeta {
  readonly seasonNumber: number;
  readonly episodeNumber: number;
  readonly name: string;
  readonly overview: string;
  readonly airDate: string | null;
  readonly runtime: number | null;
  readonly stillPath: string | null;
}

interface TmdbTvMetaRaw {
  number_of_seasons?: number;
  number_of_episodes?: number;
  status?: string;
  first_air_date?: string | null;
  last_air_date?: string | null;
  seasons?: { season_number?: number; name?: string; episode_count?: number; air_date?: string | null }[];
}

interface TmdbSeasonRaw {
  season_number?: number;
  episodes?: {
    episode_number?: number;
    name?: string;
    overview?: string;
    air_date?: string | null;
    runtime?: number | null;
    still_path?: string | null;
  }[];
}

/** Lazy TMDB TV season summary (keeps `CatalogItem` slim on ranking/list paths). */
export async function getTvSeriesMeta(id: number, signal?: AbortSignal): Promise<TvSeriesMeta | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const raw = await tmdbFetch<TmdbTvMetaRaw>(`/tv/${id}`, {}, signal);
    const seasons: TvSeasonSummary[] = Array.isArray(raw.seasons)
      ? raw.seasons
          .filter((s) => Number.isInteger(s.season_number) && (s.season_number as number) >= 0)
          .map((s) => ({
            seasonNumber: s.season_number as number,
            name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Season ${s.season_number}`,
            episodeCount: Number.isFinite(s.episode_count) ? Math.max(0, Math.floor(s.episode_count as number)) : 0,
            airDate: typeof s.air_date === 'string' && s.air_date.trim() ? s.air_date.trim() : null,
          }))
      : [];
    return {
      id,
      numberOfSeasons: Number.isFinite(raw.number_of_seasons) ? Math.max(0, Math.floor(raw.number_of_seasons as number)) : seasons.length,
      numberOfEpisodes: Number.isFinite(raw.number_of_episodes) ? Math.max(0, Math.floor(raw.number_of_episodes as number)) : 0,
      status: typeof raw.status === 'string' ? raw.status : '',
      firstAirDate: typeof raw.first_air_date === 'string' && raw.first_air_date.trim() ? raw.first_air_date.trim() : null,
      lastAirDate: typeof raw.last_air_date === 'string' && raw.last_air_date.trim() ? raw.last_air_date.trim() : null,
      seasons,
    };
  } catch {
    return null;
  }
}

/** Lazy TMDB episode titles/overviews for one season (uses allowlisted `/tv/{id}/season/{n}`). */
export async function getTvSeasonEpisodes(
  id: number,
  seasonNumber: number,
  signal?: AbortSignal,
): Promise<TvEpisodeMeta[]> {
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 999) {
    return [];
  }
  try {
    const raw = await tmdbFetch<TmdbSeasonRaw>(`/tv/${id}/season/${seasonNumber}`, {}, signal);
    if (!Array.isArray(raw.episodes)) return [];
    return raw.episodes
      .filter((e) => Number.isInteger(e.episode_number) && (e.episode_number as number) > 0)
      .map((e) => ({
        seasonNumber,
        episodeNumber: e.episode_number as number,
        name: typeof e.name === 'string' && e.name.trim() ? e.name.trim() : `Episode ${e.episode_number}`,
        overview: typeof e.overview === 'string' ? e.overview.trim() : '',
        airDate: typeof e.air_date === 'string' && e.air_date.trim() ? e.air_date.trim() : null,
        runtime: Number.isFinite(e.runtime) && (e.runtime as number) > 0 ? Math.floor(e.runtime as number) : null,
        stillPath:
          typeof e.still_path === 'string' && e.still_path.trim().startsWith('/')
            ? e.still_path.trim()
            : null,
      }));
  } catch {
    return [];
  }
}
