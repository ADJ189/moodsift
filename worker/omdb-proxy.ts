// worker/omdb-proxy.ts
//
// Same-origin Cloudflare Worker relay for the optional OMDb API (`/api/omdb`).
// Keeps OMDB_KEY strictly server-side as a Worker secret.

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';
import {
  acquireOmdbQuotaSlot,
  buildOmdbCacheKey,
  DEFAULT_OMDB_DAILY_LIMIT,
  OMDB_HIT_TTL_MS,
  OMDB_MISS_TTL_MS,
  readOmdbGuardCache,
  writeOmdbGuardCache,
  type OmdbGuardNamespace,
} from './omdb-guard.ts';

export const OMDB_PATH = '/api/omdb';
const OMDB_ORIGIN = 'https://www.omdbapi.com/';
const REQUEST_TIMEOUT_MS = 3_500;
const MAX_OMDB_BYTES = 64 * 1024;

export async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export interface OmdbProxyEnv extends CorsEnv {
  OMDB_KEY?: string;
  /** Legacy runtime secret name supported for Workers migrated from Build variables. */
  VITE_OMDB_KEY?: string;
  /** Single named Durable Object providing OMDb cache + daily UTC quota cap. */
  OMDB_GUARD?: OmdbGuardNamespace;
  /** Optional daily UTC upstream quota cap (defaults to 900 for free-tier headroom). */
  OMDB_DAILY_LIMIT?: string;
}

function cleanSecret(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function resolveOmdbKey(env: OmdbProxyEnv): string {
  return cleanSecret(env.OMDB_KEY) || cleanSecret(env.VITE_OMDB_KEY);
}

export function resolveOmdbDailyLimit(env: OmdbProxyEnv): number {
  const n = Number.parseInt((env.OMDB_DAILY_LIMIT ?? '').trim(), 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_OMDB_DAILY_LIMIT;
  return Math.min(100_000, n);
}

export type OmdbFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OmdbProxyOptions {
  fetchImpl?: OmdbFetchLike;
  edgeCache?: Cache;
  waitUntil?: (promise: Promise<unknown>) => void;
  nowMs?: number;
}

function resolveDefaultEdgeCache(explicit?: Cache): Cache | undefined {
  if (explicit) return explicit;
  const storage = globalThis.caches as (CacheStorage & { default?: Cache }) | undefined;
  return storage?.default;
}

function buildOmdbHeaders(contentType: string, cacheControl: string, request: Request, env: OmdbProxyEnv): Headers {
  const headers = new Headers({
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': cacheControl,
  });
  applyCorsHeaders(headers, request, env);
  return headers;
}

export async function handleOmdbProxy(
  request: Request,
  url: URL,
  env: OmdbProxyEnv,
  options: OmdbProxyOptions = {}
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

  const key = resolveOmdbKey(env);
  if (!key) {
    return jsonError(request, 503, 'omdb-not-configured', env);
  }

  const title = url.searchParams.get('t')?.trim();
  const imdbId = url.searchParams.get('i')?.trim();
  const year = url.searchParams.get('y')?.trim();
  const type = url.searchParams.get('type')?.trim();

  if (!title && !imdbId) {
    return jsonError(request, 400, 'missing-query', env);
  }
  if (imdbId && !/^tt\d{5,12}$/.test(imdbId)) {
    return jsonError(request, 400, 'invalid-imdb-id', env);
  }
  if (year && !/^\d{4}$/.test(year)) {
    return jsonError(request, 400, 'invalid-year', env);
  }
  if (type && type !== 'movie' && type !== 'series') {
    return jsonError(request, 400, 'invalid-type', env);
  }

  const nowMs = options.nowMs ?? Date.now();
  const cacheKeyStr = buildOmdbCacheKey({ imdbId, title, year, type });
  const edgeCache = resolveDefaultEdgeCache(options.edgeCache);
  const edgeCacheReq = edgeCache ? new Request(`${OMDB_ORIGIN}?${cacheKeyStr}`, { method: 'GET' }) : null;

  // 1. Check PoP edge cache (effective on custom domains; no-op on *.workers.dev).
  if (edgeCache && edgeCacheReq) {
    try {
      const hit = await edgeCache.match(edgeCacheReq);
      if (hit && hit.ok) {
        const headers = buildOmdbHeaders(
          hit.headers.get('content-type') ?? 'application/json; charset=utf-8',
          'public, max-age=86400, s-maxage=86400',
          request,
          env,
        );
        return new Response(request.method === 'HEAD' ? null : hit.body, {
          status: hit.status,
          statusText: hit.statusText,
          headers,
        });
      }
    } catch {
      // Cache lookup errors fall through cleanly to the DO cache/quota path.
    }
  }

  // 2. Check durable server-side cache (works on *.workers.dev too).
  const guardHit = await readOmdbGuardCache(env.OMDB_GUARD, cacheKeyStr, nowMs);
  if (guardHit) {
    const headers = buildOmdbHeaders(guardHit.contentType, guardHit.cacheControl, request, env);
    return new Response(request.method === 'HEAD' ? null : guardHit.body, { status: 200, headers });
  }

  // 3. Enforce daily UTC upstream quota on GET cache misses.
  if (request.method === 'GET') {
    const quota = await acquireOmdbQuotaSlot(env.OMDB_GUARD, resolveOmdbDailyLimit(env), nowMs);
    if (!quota.allowed) {
      return jsonError(request, 429, 'omdb-daily-quota-exceeded', env, {
        'Retry-After': String(quota.retryAfterSec),
      });
    }
  }

  const upstreamUrl = new URL(OMDB_ORIGIN);
  upstreamUrl.searchParams.set('apikey', key);
  if (imdbId) upstreamUrl.searchParams.set('i', imdbId);
  if (title) upstreamUrl.searchParams.set('t', title.slice(0, 150));
  if (year) upstreamUrl.searchParams.set('y', year);
  if (type) upstreamUrl.searchParams.set('type', type);

  const fetchImpl: OmdbFetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl(upstreamUrl.toString(), {
      method: request.method,
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
  } catch (err) {
    const code = err instanceof Error ? err.name : 'unknown';
    console.error('OMDb proxy upstream failure:', code);
    return jsonError(request, 502, 'omdb-upstream-failed', env);
  }

  const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  const contentType = upstream.headers.get('content-type') ?? 'application/json; charset=utf-8';
  let cacheControl = 'no-store';
  let body: BodyInit | null = nullBody ? null : upstream.body;
  if (upstream.ok && !nullBody) {
    const text = await readBoundedText(upstream, MAX_OMDB_BYTES);
    if (text === null) {
      return jsonError(request, 502, 'omdb-response-too-large', env);
    }
    body = text;
    try {
      const parsed = JSON.parse(text) as { Response?: string };
      if (parsed.Response === 'True') {
        cacheControl = 'public, max-age=86400, s-maxage=86400';
        const storePromise = writeOmdbGuardCache(
          env.OMDB_GUARD,
          cacheKeyStr,
          { body: text, cacheControl, contentType, ttlMs: OMDB_HIT_TTL_MS },
          nowMs,
        );
        if (options.waitUntil) options.waitUntil(storePromise);
        else await storePromise;

        if (edgeCache && edgeCacheReq) {
          const edgeRes = new Response(text, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: new Headers({
              'Content-Type': contentType,
              'Cache-Control': cacheControl,
              'X-Content-Type-Options': 'nosniff',
            }),
          });
          const putEdge = edgeCache.put(edgeCacheReq, edgeRes).catch(() => {});
          if (options.waitUntil) options.waitUntil(putEdge);
          else await putEdge;
        }
      } else if (parsed.Response === 'False') {
        // Cache negative lookups inside the guard for 1h so repeated misses
        // cannot burn daily quota, while keeping browser Cache-Control no-store.
        const missPromise = writeOmdbGuardCache(
          env.OMDB_GUARD,
          cacheKeyStr,
          { body: text, cacheControl: 'no-store', contentType, ttlMs: OMDB_MISS_TTL_MS },
          nowMs,
        );
        if (options.waitUntil) options.waitUntil(missPromise);
        else await missPromise;
      }
    } catch {
      cacheControl = 'no-store';
    }
  }
  // Never cache unvalidated HEAD/null-body 200 responses: OMDb signals failed
  // lookups with HTTP 200 + {"Response":"False"}, which cannot be inspected without a body.

  const headers = buildOmdbHeaders(contentType, cacheControl, request, env);
  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
