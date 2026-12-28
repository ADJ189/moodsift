// worker/cors.ts
//
// Strict CORS helper shared across /api/*, /models/*, and /wasm/* Worker routes.
// Never uses wildcard `*` with credentials. Same-origin requests pass cleanly
// without extra CORS headers; cross-origin requests are allowed only when the
// request Origin exactly matches an entry in `env.ALLOWED_ORIGINS`.

export interface CorsEnv {
  ALLOWED_ORIGINS?: string;
}

const DEFAULT_METHODS = 'GET, HEAD, OPTIONS';
const DEFAULT_HEADERS = 'Content-Type, Range, If-None-Match, If-Modified-Since';
const EXPOSE_HEADERS = 'Content-Length, Content-Range, ETag';

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const u = new URL(trimmed);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        out.add(u.origin);
      }
    } catch {
      // Ignore malformed configured origins.
    }
  }
  return out;
}

export interface OriginCheck {
  allowed: boolean;
  crossOrigin: boolean;
  origin: string | null;
}

export function checkCorsOrigin(request: Request, env: CorsEnv = {}): OriginCheck {
  const originHeader = request.headers.get('origin');
  if (!originHeader) {
    return { allowed: true, crossOrigin: false, origin: null };
  }
  let reqOrigin: string;
  try {
    reqOrigin = new URL(request.url).origin;
  } catch {
    return { allowed: false, crossOrigin: true, origin: originHeader };
  }
  if (originHeader === reqOrigin) {
    return { allowed: true, crossOrigin: false, origin: originHeader };
  }
  const allowedList = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  if (allowedList.has(originHeader)) {
    return { allowed: true, crossOrigin: true, origin: originHeader };
  }
  return { allowed: false, crossOrigin: true, origin: originHeader };
}

export function applyCorsHeaders(headers: Headers, request: Request, env: CorsEnv = {}): void {
  const check = checkCorsOrigin(request, env);
  if (check.allowed && check.crossOrigin && check.origin) {
    headers.set('Access-Control-Allow-Origin', check.origin);
    headers.set('Access-Control-Expose-Headers', EXPOSE_HEADERS);
    appendVaryOrigin(headers);
  } else if (check.crossOrigin) {
    appendVaryOrigin(headers);
  }
}

function appendVaryOrigin(headers: Headers): void {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('Vary', 'Origin');
    return;
  }
  const tokens = existing.split(',').map((t) => t.trim().toLowerCase());
  if (!tokens.includes('origin')) {
    headers.set('Vary', `${existing}, Origin`);
  }
}

export function handleCorsPreflight(
  request: Request,
  env: CorsEnv = {},
  allowMethods: string = DEFAULT_METHODS
): Response {
  const check = checkCorsOrigin(request, env);
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  appendVaryOrigin(headers);
  if (!check.allowed) {
    return new Response(null, { status: 403, headers });
  }
  if (check.origin) {
    headers.set('Access-Control-Allow-Origin', check.origin);
    headers.set('Access-Control-Allow-Methods', allowMethods);
    headers.set('Access-Control-Allow-Headers', DEFAULT_HEADERS);
    headers.set('Access-Control-Max-Age', '86400');
  }
  return new Response(null, { status: 204, headers });
}

export function jsonError(
  request: Request,
  status: number,
  error: string,
  env: CorsEnv = {},
  extra: Record<string, string> = {}
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  applyCorsHeaders(headers, request, env);
  if (request.method === 'HEAD') return new Response(null, { status, headers });
  return new Response(JSON.stringify({ error }), { status, headers });
}
