// worker/image-proxy.ts
//
// Same-origin Cloudflare Worker proxy for TMDB artwork (`/api/img/{size}/{file}`).
// Eliminates cross-origin image failures under strict COEP/CSP and allows
// tightening `img-src` to `'self' data: blob:`.

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';

export const IMAGE_PREFIX = '/api/img/';
const IMAGE_ORIGIN = 'https://image.tmdb.org/t/p';
const ALLOWED_SIZES = new Set(['w92', 'w185', 'w342', 'w500', 'w780', 'original']);
const SAFE_FILENAME_RE = /^[A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/i;
const REQUEST_TIMEOUT_MS = 8_000;

export type ImageFetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ImageProxyOptions {
  fetchImpl?: ImageFetchLike;
}

export function parseImagePath(
  pathname: string
): { ok: true; size: string; filename: string } | { ok: false; status: 400 | 404 } {
  if (!pathname.startsWith(IMAGE_PREFIX)) return { ok: false, status: 404 };
  const rest = pathname.slice(IMAGE_PREFIX.length);
  const parts = rest.split('/');
  if (parts.length !== 2) return { ok: false, status: 400 };
  const [size = '', filename = ''] = parts;
  if (!ALLOWED_SIZES.has(size)) return { ok: false, status: 400 };
  if (!SAFE_FILENAME_RE.test(filename)) return { ok: false, status: 400 };
  return { ok: true, size, filename };
}

export async function handleImageProxy(
  request: Request,
  url: URL,
  env: CorsEnv = {},
  options: ImageProxyOptions = {}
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

  const parsed = parseImagePath(url.pathname);
  if (!parsed.ok) {
    return jsonError(request, parsed.status, 'invalid-image-path', env);
  }

  const upstreamUrl = `${IMAGE_ORIGIN}/${parsed.size}/${parsed.filename}`;
  const fetchImpl: ImageFetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl(upstreamUrl, {
      method: request.method,
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
      redirect: 'error',
      signal,
    });
  } catch (err) {
    const code = err instanceof Error ? err.name : 'unknown';
    console.error('Image proxy upstream failure:', code);
    return jsonError(request, 502, 'image-upstream-failed', env);
  }

  const rawType = (upstream.headers.get('content-type') ?? '').toLowerCase();
  const mime = rawType.split(';')[0]?.trim() ?? '';
  const allowedRaster = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);
  if (!upstream.ok) {
    if (upstream.status === 404) return jsonError(request, 404, 'image-not-found', env);
    return jsonError(request, 502, 'image-upstream-failed', env);
  }
  if (!allowedRaster.has(mime)) {
    return jsonError(request, 502, 'invalid-image-content-type', env);
  }

  const headers = new Headers({
    'Content-Type': mime,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'public, max-age=31536000, immutable',
  });
  const contentLength = upstream.headers.get('content-length');
  // Avoid mismatch if fetch() transparently decoded a compressed upstream body.
  if (contentLength && !upstream.headers.get('content-encoding')) {
    headers.set('Content-Length', contentLength);
  }
  applyCorsHeaders(headers, request, env);

  const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new Response(nullBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}
