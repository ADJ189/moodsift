// worker/tmdb-proxy.ts
//
// Same-origin Cloudflare Worker relay for TMDB API v3 (`/api/tmdb/*`).
// Keeps TMDB_TOKEN / TMDB_KEY strictly server-side as Worker secrets and
// enforces a strict endpoint + query-parameter allowlist so this can never
// act as an open proxy.

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';

export const TMDB_PREFIX = '/api/tmdb/';
const TMDB_API_ORIGIN = 'https://api.themoviedb.org/3';
const REQUEST_TIMEOUT_MS = 9_000;

export interface TmdbProxyEnv extends CorsEnv {
  TMDB_TOKEN?: string;
  TMDB_KEY?: string;
  /** Legacy runtime secret names supported for Workers migrated from Build variables. */
  VITE_TMDB_TOKEN?: string;
  VITE_TMDB_KEY?: string;
}

function cleanSecret(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function resolveTmdbAuth(env: TmdbProxyEnv): { token: string; apiKey: string } {
  const token =
    cleanSecret(env.TMDB_TOKEN).replace(/^Bearer\s+/i, '').trim() ||
    cleanSecret(env.VITE_TMDB_TOKEN).replace(/^Bearer\s+/i, '').trim();
  const apiKey = cleanSecret(env.TMDB_KEY) || cleanSecret(env.VITE_TMDB_KEY);
  return { token, apiKey };
}

export const ALLOWED_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/discover\/(?:movie|tv)$/,
  /^\/search\/(?:movie|tv|multi|person)$/,
  /^\/trending\/(?:movie|tv|all)\/(?:day|week)$/,
  /^\/genre\/(?:movie|tv)\/list$/,
  /^\/find\/tt\d{5,12}$/,
  /^\/(?:movie|tv)\/\d{1,12}$/,
  /^\/(?:movie|tv)\/\d{1,12}\/(?:credits|recommendations|similar|watch\/providers)$/,
  /^\/watch\/providers\/(?:movie|tv)$/,
  /^\/tv\/\d{1,12}\/season\/\d{1,4}$/,
  /^\/person\/\d{1,12}$/,
  /^\/person\/\d{1,12}\/combined_credits$/,
];

export const ALLOWED_QUERY_PARAMS = new Set([
  'language',
  'page',
  'query',
  'include_adult',
  'sort_by',
  'with_genres',
  'without_genres',
  'with_keywords',
  'with_crew',
  'with_cast',
  'with_original_language',
  'with_watch_providers',
  'with_watch_monetization_types',
  'watch_region',
  'with_type',
  'primary_release_date.gte',
  'primary_release_date.lte',
  'first_air_date.gte',
  'first_air_date.lte',
  'vote_average.gte',
  'vote_average.lte',
  'vote_count.gte',
  'vote_count.lte',
  'with_runtime.gte',
  'with_runtime.lte',
  'certification_country',
  'certification.lte',
  'certification',
  'external_source',
  'region',
  'year',
  'first_air_date_year',
  'append_to_response',
]);

const ALLOWED_MONETIZATION_TYPES = new Set(['flatrate', 'free', 'ads', 'rent', 'buy']);

const ALLOWED_APPEND_TO_RESPONSE = new Set(['keywords', 'credits', 'release_dates', 'content_ratings']);

export type TmdbFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function parseTmdbRoute(pathname: string): { ok: true; routePath: string } | { ok: false; status: 400 | 404 } {
  if (!pathname.startsWith(TMDB_PREFIX)) return { ok: false, status: 404 };
  const rawSuffix = pathname.slice(TMDB_PREFIX.length - 1); // leading '/'
  if (rawSuffix.includes('%') || rawSuffix.includes('..') || rawSuffix.includes('\\') || rawSuffix.includes('//')) {
    return { ok: false, status: 400 };
  }
  const routePath = rawSuffix;
  if (!ALLOWED_ROUTE_PATTERNS.some((re) => re.test(routePath))) {
    return { ok: false, status: 404 };
  }
  return { ok: true, routePath };
}

function cacheHeaderForRoute(routePath: string): string {
  if (routePath.startsWith('/search/')) return 'public, max-age=60, s-maxage=120';
  if (routePath.startsWith('/genre/')) return 'public, max-age=86400, s-maxage=86400';
  return 'public, max-age=300, s-maxage=1800';
}

export interface TmdbProxyOptions {
  fetchImpl?: TmdbFetchLike;
}

export async function handleTmdbProxy(
  request: Request,
  url: URL,
  env: TmdbProxyEnv,
  options: TmdbProxyOptions = {}
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonError(request, 405, 'method-not-allowed', env, { Allow: 'GET, HEAD, OPTIONS' });
  }
  const originCheck = checkCorsOrigin(request, env);
  if (!originCheck.allowed) {
    return jsonError(request, 403, 'origin-not-allowed', env);
  }

  const parsed = parseTmdbRoute(url.pathname);
  if (!parsed.ok) {
    return jsonError(request, parsed.status, parsed.status === 400 ? 'invalid-tmdb-path' : 'tmdb-route-not-allowed', env);
  }

  const { token, apiKey } = resolveTmdbAuth(env);
  if (!token && !apiKey) {
    return jsonError(request, 503, 'tmdb-not-configured', env);
  }

  const upstreamUrl = new URL(`${TMDB_API_ORIGIN}${parsed.routePath}`);
  for (const [key, value] of url.searchParams) {
    if (!ALLOWED_QUERY_PARAMS.has(key)) continue;
    if (key === 'include_adult') {
      upstreamUrl.searchParams.set('include_adult', 'false');
      continue;
    }
    if (key === 'with_type') {
      if (/^[0-6]$/.test(value.trim())) {
        upstreamUrl.searchParams.set('with_type', value.trim());
      }
      continue;
    }
    if (key === 'with_watch_monetization_types') {
      const sep = value.includes('|') ? '|' : ',';
      const allowed = [
        ...new Set(
          value
            .split(/[|,]/)
            .map((part) => part.trim().toLowerCase())
            .filter((part) => ALLOWED_MONETIZATION_TYPES.has(part)),
        ),
      ];
      if (allowed.length > 0) {
        upstreamUrl.searchParams.set('with_watch_monetization_types', allowed.join(sep));
      }
      continue;
    }
    if (key === 'append_to_response') {
      const allowed = [
        ...new Set(
          value
            .split(',')
            .map((part) => part.trim())
            .filter((part) => ALLOWED_APPEND_TO_RESPONSE.has(part)),
        ),
      ];
      if (allowed.length > 0) {
        upstreamUrl.searchParams.set('append_to_response', allowed.join(','));
      }
      continue;
    }
    upstreamUrl.searchParams.set(key, value.slice(0, 200));
  }
  if (!token && apiKey) {
    upstreamUrl.searchParams.set('api_key', apiKey);
  }

  const upstreamHeaders = new Headers({ Accept: 'application/json' });
  if (token) upstreamHeaders.set('Authorization', `Bearer ${token}`);

  const fetchImpl: TmdbFetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl(upstreamUrl.toString(), {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'error',
      signal,
    });
  } catch (err) {
    const code = err instanceof Error ? err.name : 'unknown';
    console.error('TMDB proxy upstream failure:', code);
    return jsonError(request, 502, 'tmdb-upstream-failed', env);
  }

  const headers = new Headers({
    'Content-Type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': upstream.ok ? cacheHeaderForRoute(parsed.routePath) : 'no-store',
  });
  applyCorsHeaders(headers, request, env);

  const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new Response(nullBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
