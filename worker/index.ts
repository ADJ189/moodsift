// worker/index.ts
//
// Moodsift's Cloudflare Worker entry point. Deploys as a real Worker
// (Workers Static Assets) with two responsibilities:
//
//   1. Serve built `dist/` static assets via the `ASSETS` binding while
//      stamping COOP/COEP (`credentialless`) and CSP headers for every
//      response (enabling SharedArrayBuffer for multi-threaded on-device WASM).
//   2. Relay approved, pinned model files under /models/ from Hugging Face
//      through the Moodsift origin (worker/model-proxy.ts).
//
// The unused Workers AI re-ranking route was intentionally removed:
// all ranking runs deterministically on the user's device.
//
// TMDB/OMDb keys are VITE_-prefixed build-time variables baked into the client
// bundle at `npm run build` — never Worker secrets.

import * as Sentry from '@sentry/cloudflare';
import { handleModelProxy, MODEL_PREFIX } from './model-proxy.ts';

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  CF_VERSION_METADATA?: { id: string; tag?: string };
}

const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://esm.sh https://cdn.jsdelivr.net https://fastly.jsdelivr.net https://unpkg.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://image.tmdb.org",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://api.themoviedb.org https://www.omdbapi.com https://huggingface.co https://*.huggingface.co https://*.hf.co https://esm.sh https://cdn.jsdelivr.net https://fastly.jsdelivr.net https://unpkg.com https://*.ingest.us.sentry.io https://*.ingest.sentry.io",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

const ISOLATION_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'Content-Security-Policy-Report-Only': CSP_REPORT_ONLY,
};

export default Sentry.withSentry(
  (env: Env) => {
    const dsn = env.SENTRY_DSN?.trim();
    if (!dsn) return undefined;
    const environment = env.SENTRY_ENVIRONMENT?.trim() || 'production';
    return {
      dsn,
      environment,
      release: env.SENTRY_RELEASE?.trim() || env.CF_VERSION_METADATA?.id,
      sendClientReports: false,
      maxBreadcrumbs: 0,
      beforeBreadcrumb: () => null,
      dataCollection: {
        userInfo: false,
        urlQueryParams: false,
      },
    };
  },
  {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);

      // Model files must reach the Worker before static assets; /models/ is
      // not a directory in dist/.
      if (url.pathname.startsWith(MODEL_PREFIX)) {
        return handleModelProxy(request, url);
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      for (const [key, value] of Object.entries(ISOLATION_HEADERS)) headers.set(key, value);
      // Fetch Standard forbids passing a non-null body with null-body status codes.
      const nullBody =
        assetResponse.status === 101 ||
        assetResponse.status === 204 ||
        assetResponse.status === 205 ||
        assetResponse.status === 304;
      return new Response(nullBody ? null : assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    },
  }
);
