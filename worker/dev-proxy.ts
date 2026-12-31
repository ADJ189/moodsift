// worker/dev-proxy.ts
//
// Vite development/preview middleware calling the exact production Worker
// handlers for /api/health, /api/tmdb/*, /api/omdb, /api/series-graph/*, /api/img/*, and /models/*.
// Local .env secrets (TMDB_TOKEN / TMDB_KEY / OMDB_KEY / SERIES_GRAPH_KEY) stay strictly inside
// Node dev tooling and are never baked into dist/.

import { once } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { applyCorsHeaders, checkCorsOrigin, handleCorsPreflight, jsonError, type CorsEnv } from './cors.ts';
import { handleImageProxy, IMAGE_PREFIX } from './image-proxy.ts';
import { handleModelProxy, MODEL_PREFIX } from './model-proxy.ts';
import { handleOmdbProxy, OMDB_PATH, resolveOmdbKey, type OmdbProxyEnv } from './omdb-proxy.ts';
import {
  handleSeriesGraphProxy,
  resolveSeriesGraphKey,
  SERIES_GRAPH_PREFIX,
  type SeriesGraphProxyEnv,
} from './series-graph-proxy.ts';
import { handleTmdbProxy, resolveTmdbAuth, TMDB_PREFIX, type TmdbProxyEnv } from './tmdb-proxy.ts';

type Next = (err?: unknown) => void;

export interface DevProxySecrets extends CorsEnv, TmdbProxyEnv, OmdbProxyEnv, SeriesGraphProxyEnv {}

function requestHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, value);
    }
  }
  return headers;
}

async function pump(body: ReadableStream<Uint8Array>, res: ServerResponse): Promise<void> {
  const reader = body.getReader();
  const onClose = (): void => {
    if (!res.writableEnded) void reader.cancel().catch(() => {});
  };
  res.once('close', onClose);

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await once(res, 'drain');
    }
    res.end();
  } catch (err) {
    res.destroy(err instanceof Error ? err : new Error(String(err)));
  } finally {
    res.off('close', onClose);
    try {
      reader.releaseLock();
    } catch {
      // Already released by cancellation.
    }
  }
}

function makeMiddleware(env: DevProxySecrets) {
  return async function workerProxyMiddleware(req: IncomingMessage, res: ServerResponse, next: Next): Promise<void> {
    const raw = req.url ?? '/';
    let url: URL;
    try {
      url = new URL(raw, `http://${req.headers.host ?? 'localhost'}`);
    } catch {
      next();
      return;
    }

    const isHealth = url.pathname === '/api/health';
    const isTmdb = url.pathname.startsWith(TMDB_PREFIX);
    const isOmdb = url.pathname === OMDB_PATH;
    const isSeriesGraph = url.pathname.startsWith(SERIES_GRAPH_PREFIX);
    const isImg = url.pathname.startsWith(IMAGE_PREFIX);
    const isModel = url.pathname.startsWith(MODEL_PREFIX);

    if (!isHealth && !isTmdb && !isOmdb && !isSeriesGraph && !isImg && !isModel) {
      next();
      return;
    }

    try {
      const request = new Request(url, {
        method: (req.method ?? 'GET').toUpperCase(),
        headers: requestHeaders(req),
      });

      let response: Response;
      if (isHealth) {
        if (request.method === 'OPTIONS') {
          response = handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
        } else {
          const headers = new Headers({
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          applyCorsHeaders(headers, request, env);
          const tmdbAuth = resolveTmdbAuth(env);
          response = new Response(
            request.method === 'HEAD'
              ? null
              : JSON.stringify({
                  ok: true,
                  tmdbConfigured: Boolean(tmdbAuth.token || tmdbAuth.apiKey),
                  omdbConfigured: Boolean(resolveOmdbKey(env)),
                  seriesGraphConfigured: Boolean(resolveSeriesGraphKey(env)),
                }),
            { status: 200, headers }
          );
        }
      } else if (isTmdb) {
        response = await handleTmdbProxy(request, url, env);
      } else if (isOmdb) {
        response = await handleOmdbProxy(request, url, env);
      } else if (isSeriesGraph) {
        response = await handleSeriesGraphProxy(request, url, env);
      } else if (isImg) {
        response = await handleImageProxy(request, url, env);
      } else {
        if (request.method === 'OPTIONS') {
          response = handleCorsPreflight(request, env, 'GET, HEAD, OPTIONS');
        } else if (!checkCorsOrigin(request, env).allowed) {
          response = jsonError(request, 403, 'origin-not-allowed', env);
        } else {
          const proxied = await handleModelProxy(request, url);
          const headers = new Headers(proxied.headers);
          applyCorsHeaders(headers, request, env);
          response = new Response(request.method === 'HEAD' ? null : proxied.body, {
            status: proxied.status,
            statusText: proxied.statusText,
            headers,
          });
        }
      }

      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));

      if (request.method === 'HEAD' || !response.body) {
        res.end();
        return;
      }
      await pump(response.body, res);
    } catch (err) {
      if (!res.headersSent) next(err);
      else res.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  };
}

/** Registers same-origin Worker proxy handlers on both `vite` and `vite preview`. */
export function modelProxyPlugin(secrets: DevProxySecrets = {}): Plugin {
  const middleware = makeMiddleware(secrets);
  const install = (server: { middlewares: { use(fn: typeof middleware): void } }): void => {
    server.middlewares.use(middleware);
  };
  return {
    name: 'moodsift-worker-proxy',
    configureServer: (server) => install(server),
    configurePreviewServer: (server) => install(server),
  };
}
