// worker/index.ts
//
// Moodsift's Cloudflare Worker entry point (Workers Static Assets, run_worker_first: true).
// Every external API, image, WASM, and model request flows through this origin:
//
//   1. /api/health        -> JSON status (never exposes secrets)
//   2. /api/tmdb/*        -> allowlisted TMDB v3 relay (worker/tmdb-proxy.ts)
//   3. /api/omdb          -> optional OMDb relay (worker/omdb-proxy.ts)
//   4. /api/series-graph/* -> optional Series/Films Graph relay (worker/series-graph-proxy.ts)
//   5. /api/img/*         -> allowlisted TMDB image relay (worker/image-proxy.ts)
//   6. /models/*          -> pinned Hugging Face model relay (worker/model-proxy.ts)
//   7. /wasm/*.wasm       -> self-hosted WASM with strict MIME & immutable cache
//   8. /*                 -> static assets via env.ASSETS with COOP/COEP + CSP
//
// Secrets (`TMDB_TOKEN` or `TMDB_KEY`, optional `OMDB_KEY`, optional
// `SERIES_GRAPH_KEY`) live in Cloudflare Worker Secrets — never baked into the
// client bundle.

import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';
import { handleImageProxy, IMAGE_PREFIX } from './image-proxy.ts';
import { handleModelProxy, MODEL_PREFIX } from './model-proxy.ts';
import { handleOmdbProxy, OMDB_PATH, resolveOmdbKey, type OmdbProxyEnv } from './omdb-proxy.ts';
export { OmdbQuotaGuard } from './omdb-guard.ts';
import { checkRateLimit, RELAY_LIMITS } from './rate-limit.ts';
import { handleSeriesGraphProxy, resolveSeriesGraphKey, SERIES_GRAPH_PREFIX, type SeriesGraphProxyEnv } from './series-graph-proxy.ts';
export { SeriesGraphRateLimiter } from './series-graph-limiter.ts';
import { handleTmdbProxy, resolveTmdbAuth, TMDB_PREFIX, type TmdbProxyEnv } from './tmdb-proxy.ts';

export interface Env extends CorsEnv, TmdbProxyEnv, OmdbProxyEnv, SeriesGraphProxyEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const HEALTH_PATH = '/api/health';
const WASM_PREFIX = '/wasm/';

// SHA-256 of the LF-normalized inline boot script in index.html (verified by
// tests/unit/hallmark.test.ts). Keep in sync if the boot script changes.
const BOOT_SCRIPT_CSP_HASH = "'sha256-UFIdoQIZMt2eQgc9PRM0Zj0y0qYBKJdfO3zy2cCBWNE='";

const CSP_DIRECTIVES = [
  "default-src 'self'",
  `script-src 'self' ${BOOT_SCRIPT_CSP_HASH} 'wasm-unsafe-eval'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co https://cdn.jsdelivr.net https://fastly.jsdelivr.net https://unpkg.com https://*.ingest.us.sentry.io https://*.ingest.sentry.io",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
];

const CSP_POLICY = CSP_DIRECTIVES.join('; ');

// Dedicated on-device AI workers (ai-worker, embedding-worker) load
// onnxruntime-web's dynamic loader via `import('blob:...')` and fetch verified
// WASM bytes from `blob:` URLs. Keep `blob:` out of the document and all other
// script responses.
const CSP_AI_WORKER_POLICY = CSP_DIRECTIVES.map((directive) => {
  if (directive.startsWith('script-src ')) {
    return directive.replace("'wasm-unsafe-eval'", "'wasm-unsafe-eval' blob:");
  }
  if (directive.startsWith('connect-src ')) {
    return `${directive} blob:`;
  }
  return directive;
}).join('; ');

const AI_WORKER_SCRIPT_RE = /^\/assets\/(?:ai|embedding)-worker-[^/]+\.js$/;

const ISOLATION_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Content-Security-Policy': CSP_POLICY,
};

function applyIsolationHeaders(headers: Headers, url: URL): void {
  for (const [key, value] of Object.entries(ISOLATION_HEADERS)) headers.set(key, value);
  if (url.protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function isSourceMapPath(pathname: string): boolean {
  let candidate = pathname;
  // Iteratively decode nested percent-encoding (e.g. %252emap) before checking.
  for (let i = 0; i < 5; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(candidate);
    } catch {
      return true;
    }
    if (decoded === candidate) break;
    candidate = decoded;
  }
  if (candidate.includes('%')) return true;
  return candidate.toLowerCase().endsWith('.map');
}

function handleHealth(request: Request, env: Env): Response {
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonError(request, 405, 'method-not-allowed', env, { Allow: 'GET, HEAD, OPTIONS' });
  }
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  applyCorsHeaders(headers, request, env);
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  const tmdbAuth = resolveTmdbAuth(env);
  const body = JSON.stringify({
    ok: true,
    tmdbConfigured: Boolean(tmdbAuth.token || tmdbAuth.apiKey),
    omdbConfigured: Boolean(resolveOmdbKey(env)),
    seriesGraphConfigured: Boolean(resolveSeriesGraphKey(env)),
  });
  return new Response(body, { status: 200, headers });
}

function isNullBodyStatus(status: number): boolean {
  return status === 101 || status === 204 || status === 205 || status === 304;
}

function enforceRateLimit(
  request: Request,
  env: Env,
  rule: (typeof RELAY_LIMITS)[keyof typeof RELAY_LIMITS],
): Response | null {
  const result = checkRateLimit(request, rule);
  if (result.allowed) return null;
  return jsonError(request, 429, 'rate-limit-exceeded', env, {
    'Retry-After': String(result.retryAfterSec),
  });
}

function guardRelayRequest(
  request: Request,
  env: Env,
  rule: (typeof RELAY_LIMITS)[keyof typeof RELAY_LIMITS],
): Response | null {
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
  }
  const originCheck = checkCorsOrigin(request, env);
  if (!originCheck.allowed) {
    return jsonError(request, 403, 'origin-not-allowed', env);
  }
  return enforceRateLimit(request, env, rule);
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

async function dispatch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
  const url = new URL(request.url);

  if (url.pathname === HEALTH_PATH) {
    return handleHealth(request, env);
  }

  if (url.pathname.startsWith(TMDB_PREFIX)) {
    const blocked = guardRelayRequest(request, env, RELAY_LIMITS.tmdb);
    if (blocked) return blocked;
    return handleTmdbProxy(request, url, env);
  }

  if (url.pathname === OMDB_PATH) {
    const blocked = guardRelayRequest(request, env, RELAY_LIMITS.omdb);
    if (blocked) return blocked;
    return handleOmdbProxy(request, url, env, {
      waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : undefined,
    });
  }

  if (url.pathname.startsWith(SERIES_GRAPH_PREFIX)) {
    const blocked = guardRelayRequest(request, env, RELAY_LIMITS.seriesGraph);
    if (blocked) return blocked;
    return handleSeriesGraphProxy(request, url, env, {
      waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : undefined,
    });
  }

  if (url.pathname.startsWith(IMAGE_PREFIX)) {
    const blocked = guardRelayRequest(request, env, RELAY_LIMITS.img);
    if (blocked) return blocked;
    return handleImageProxy(request, url, env);
  }

  if (url.pathname.startsWith(MODEL_PREFIX)) {
    const blocked = guardRelayRequest(request, env, RELAY_LIMITS.model);
    if (blocked) return blocked;
    const res = await handleModelProxy(request, url);
    const headers = new Headers(res.headers);
    applyCorsHeaders(headers, request, env);
    return new Response(request.method === 'HEAD' || isNullBodyStatus(res.status) ? null : res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }

  // L-01: unknown reserved /api/* or /models paths return JSON 404 instead of SPA HTML.
  if (url.pathname.startsWith('/api/') || url.pathname === '/models') {
    return jsonError(request, 404, 'not-found', env);
  }

  // Never serve source maps publicly from static assets (defense-in-depth for H-01,
  // including percent-encoded variants such as /assets/app.js%2emap).
  if (isSourceMapPath(url.pathname)) {
    return new Response(null, {
      status: 404,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (url.pathname.startsWith(WASM_PREFIX) && url.pathname.endsWith('.wasm')) {
    if (request.method === 'OPTIONS') {
      return handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
    }
    const wasmRes = await env.ASSETS.fetch(request);
    const headers = new Headers(wasmRes.headers);
    applyIsolationHeaders(headers, url);
    if (wasmRes.ok) {
      headers.set('Content-Type', 'application/wasm');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
    applyCorsHeaders(headers, request, env);
    return new Response(isNullBodyStatus(wasmRes.status) ? null : wasmRes.body, {
      status: wasmRes.status,
      statusText: wasmRes.statusText,
      headers,
    });
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const contentType = (assetResponse.headers.get('content-type') ?? '').toLowerCase();
  const isHashedAsset = url.pathname.startsWith('/assets/');
  const isMissingAsset =
    isHashedAsset &&
    !url.pathname.toLowerCase().endsWith('.html') &&
    (assetResponse.status === 404 || contentType.includes('text/html'));
  if (isMissingAsset) {
    await assetResponse.body?.cancel().catch(() => {});
    const notFoundHeaders = new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    applyIsolationHeaders(notFoundHeaders, url);
    return new Response(request.method === 'HEAD' ? null : 'Not found', {
      status: 404,
      headers: notFoundHeaders,
    });
  }

  const headers = new Headers(assetResponse.headers);
  applyIsolationHeaders(headers, url);
  if (isHashedAsset && assetResponse.ok) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
  if (url.pathname === '/sw.js') {
    headers.set('Cache-Control', 'no-store');
  }
  if (AI_WORKER_SCRIPT_RE.test(url.pathname)) {
    headers.set('Content-Security-Policy', CSP_AI_WORKER_POLICY);
  }
  // Fetch Standard forbids passing a non-null body with null-body status codes.
  return new Response(isNullBodyStatus(assetResponse.status) ? null : assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    try {
      return await dispatch(request, env, ctx);
    } catch (err) {
      const name = err instanceof Error ? err.name : 'UnknownError';
      console.error('Worker dispatch failure:', name);
      return jsonError(request, 500, 'internal-error', env);
    }
  },
};
