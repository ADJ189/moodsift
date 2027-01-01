// worker/omdb-proxy.ts
//
// Same-origin Cloudflare Worker relay for the optional OMDb API (`/api/omdb`).
// Keeps OMDB_KEY strictly server-side as a Worker secret.

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';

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

export type OmdbFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OmdbProxyOptions {
  fetchImpl?: OmdbFetchLike;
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
      if (parsed.Response === 'True') cacheControl = 'public, max-age=86400, s-maxage=86400';
    } catch {
      cacheControl = 'no-store';
    }
  }
  // Never cache unvalidated HEAD/null-body 200 responses: OMDb signals failed
  // lookups with HTTP 200 + {"Response":"False"}, which cannot be inspected without a body.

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
