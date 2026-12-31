// worker/series-graph-proxy.ts
//
// Same-origin Cloudflare Worker relay for the read-only Series Graph &
// Films Graph Community Ratings API (`/api/series-graph/*`).
// Keeps SERIES_GRAPH_KEY strictly server-side as a Worker secret (no VITE_*
// fallback), enforces a strict endpoint + param allowlist, caps response sizes
// per route, and splits Cache-Control between ratings (6h) and comments (no-store).

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';
import { readBoundedText } from './omdb-proxy.ts';

export const SERIES_GRAPH_PREFIX = '/api/series-graph/';
const SERIES_GRAPH_ORIGIN = 'https://api.seriesgraph.com/v1';
const REQUEST_TIMEOUT_MS = 4_000;
const RATINGS_CACHE_CONTROL = 'public, max-age=3600, s-maxage=21600'; // 1h browser / 6h edge (inside 1–12h rule)

const SHOW_ID_RE = /^[1-9]\d{0,9}$/;
const SEASON_RE = /^(?:0|[1-9]\d{0,2})$/; // allows Season 0 (specials) up to 999
const EPISODE_RE = /^[1-9]\d{0,3}$/;
const VALID_SORTS = new Set(['best', 'newest', 'oldest']);

export type SeriesGraphRouteKind =
  | 'show'
  | 'episodes'
  | 'show-comments'
  | 'episode-comments'
  | 'film'
  | 'film-comments';

export interface ParsedSeriesGraphRoute {
  readonly ok: true;
  readonly kind: SeriesGraphRouteKind;
  readonly routePath: string;
  readonly maxBytes: number;
  readonly cacheable: boolean;
}

export interface SeriesGraphProxyEnv extends CorsEnv {
  /** Cloudflare Worker secret only — intentionally no VITE_* fallback. */
  SERIES_GRAPH_KEY?: string;
}

function cleanSecret(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function resolveSeriesGraphKey(env: SeriesGraphProxyEnv): string {
  return cleanSecret(env.SERIES_GRAPH_KEY);
}

export function parseSeriesGraphRoute(
  pathname: string,
): ParsedSeriesGraphRoute | { ok: false; status: 400 | 404 } {
  if (!pathname.startsWith(SERIES_GRAPH_PREFIX)) return { ok: false, status: 404 };
  const routePath = pathname.slice(SERIES_GRAPH_PREFIX.length - 1); // leading '/'
  if (routePath.includes('%') || routePath.includes('..') || routePath.includes('\\') || routePath.includes('//')) {
    return { ok: false, status: 400 };
  }

  const segs = routePath.split('/').filter(Boolean);

  if (segs[0] === 'shows' && segs[1] && SHOW_ID_RE.test(segs[1])) {
    if (segs.length === 2) {
      return { ok: true, kind: 'show', routePath, maxBytes: 32 * 1024, cacheable: true };
    }
    if (segs.length === 3 && segs[2] === 'episodes') {
      return { ok: true, kind: 'episodes', routePath, maxBytes: 512 * 1024, cacheable: true };
    }
    if (segs.length === 3 && segs[2] === 'comments') {
      return { ok: true, kind: 'show-comments', routePath, maxBytes: 256 * 1024, cacheable: false };
    }
    if (
      segs.length === 6 &&
      segs[2] === 'seasons' &&
      segs[3] !== undefined &&
      SEASON_RE.test(segs[3]) &&
      segs[4] === 'episodes' &&
      segs[5] !== undefined &&
      EPISODE_RE.test(segs[5])
    ) {
      return { ok: false, status: 404 };
    }
    if (
      segs.length === 7 &&
      segs[2] === 'seasons' &&
      segs[3] !== undefined &&
      SEASON_RE.test(segs[3]) &&
      Number(segs[3]) <= 200 &&
      segs[4] === 'episodes' &&
      segs[5] !== undefined &&
      EPISODE_RE.test(segs[5]) &&
      Number(segs[5]) <= 5000 &&
      segs[6] === 'comments'
    ) {
      return { ok: true, kind: 'episode-comments', routePath, maxBytes: 256 * 1024, cacheable: false };
    }
    return { ok: false, status: 404 };
  }

  if (segs[0] === 'films' && segs[1] && SHOW_ID_RE.test(segs[1])) {
    if (segs.length === 2) {
      return { ok: true, kind: 'film', routePath, maxBytes: 32 * 1024, cacheable: true };
    }
    if (segs.length === 3 && segs[2] === 'comments') {
      return { ok: true, kind: 'film-comments', routePath, maxBytes: 256 * 1024, cacheable: false };
    }
    return { ok: false, status: 404 };
  }

  return { ok: false, status: 404 };
}

function sanitizeRetryAfter(raw: string | null): string {
  const n = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(n) || n < 1) return '2';
  return String(Math.min(300, n));
}

export type SeriesGraphFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface SeriesGraphProxyOptions {
  fetchImpl?: SeriesGraphFetchLike;
}

export async function handleSeriesGraphProxy(
  request: Request,
  url: URL,
  env: SeriesGraphProxyEnv,
  options: SeriesGraphProxyOptions = {},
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

  const parsed = parseSeriesGraphRoute(url.pathname);
  if (!parsed.ok) {
    return jsonError(
      request,
      parsed.status,
      parsed.status === 400 ? 'invalid-series-graph-path' : 'series-graph-route-not-allowed',
      env,
    );
  }

  const key = resolveSeriesGraphKey(env);
  if (!key) {
    return jsonError(request, 503, 'series-graph-not-configured', env);
  }

  const upstreamUrl = new URL(`${SERIES_GRAPH_ORIGIN}${parsed.routePath}`);
  if (parsed.kind === 'episodes') {
    const season = url.searchParams.get('season')?.trim();
    if (season !== undefined && season !== '') {
      if (!SEASON_RE.test(season) || Number(season) > 200) {
        return jsonError(request, 400, 'invalid-season', env);
      }
      upstreamUrl.searchParams.set('season', season);
    }
  } else if (
    parsed.kind === 'show-comments' ||
    parsed.kind === 'episode-comments' ||
    parsed.kind === 'film-comments'
  ) {
    const sort = url.searchParams.get('sort')?.trim();
    if (sort) {
      if (!VALID_SORTS.has(sort)) return jsonError(request, 400, 'invalid-sort', env);
      upstreamUrl.searchParams.set('sort', sort);
    }
    const limit = url.searchParams.get('limit')?.trim();
    if (limit) {
      if (!/^\d{1,2}$/.test(limit)) return jsonError(request, 400, 'invalid-limit', env);
      const n = Number(limit);
      if (n < 1 || n > 50) return jsonError(request, 400, 'invalid-limit', env);
      upstreamUrl.searchParams.set('limit', String(n));
    }
  }

  const fetchImpl: SeriesGraphFetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl(upstreamUrl.toString(), {
      method: request.method,
      headers: {
        Accept: 'application/json',
        'X-API-Key': key,
      },
      redirect: 'error',
      signal,
    });
  } catch (err) {
    const code = err instanceof Error ? err.name : 'unknown';
    console.error('Series Graph proxy upstream failure:', code);
    return jsonError(request, 502, 'series-graph-upstream-failed', env);
  }

  if (upstream.status === 429) {
    await upstream.body?.cancel().catch(() => {});
    return jsonError(request, 429, 'series-graph-rate-limited', env, {
      'Retry-After': sanitizeRetryAfter(upstream.headers.get('retry-after')),
    });
  }

  const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  let body: BodyInit | null = null;
  let cacheControl = 'no-store';

  if (upstream.ok) {
    if (!nullBody) {
      const text = await readBoundedText(upstream, parsed.maxBytes);
      if (text === null) {
        return jsonError(request, 502, 'series-graph-response-too-large', env);
      }
      body = text;
    }
    cacheControl = parsed.cacheable ? RATINGS_CACHE_CONTROL : 'no-store';
  } else if (!nullBody) {
    const text = await readBoundedText(upstream, Math.min(parsed.maxBytes, 16 * 1024));
    body = text ?? '';
  }

  const headers = new Headers({
    'Content-Type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': cacheControl,
  });
  applyCorsHeaders(headers, request, env);

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
