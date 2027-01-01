import { expect, test } from '@playwright/test';
import worker, { type Env } from '../worker/index';

const ORIGIN = 'https://moodsift.example';

function env(over: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: async () => new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }) },
    ...over,
  };
}

test.describe('Worker static assets & security headers', () => {
  test('asset responses carry isolation, referrer, and enforced tight same-origin CSP headers', async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/`), env());
    expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(res.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain('https://api.themoviedb.org');
    expect(csp).not.toContain('https://image.tmdb.org');
    expect(csp).not.toContain('https://www.omdbapi.com');
    expect(csp).not.toContain('https://esm.sh');
    for (const host of [
      'https://huggingface.co',
      'https://cdn.jsdelivr.net',
      'https://fastly.jsdelivr.net',
      'https://unpkg.com',
      'https://*.ingest.us.sentry.io',
    ]) {
      expect(csp).toContain(host);
    }
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("worker-src 'self' blob:");
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) ?? '';
    expect(scriptSrc).not.toContain('blob:');
    expect(scriptSrc).not.toContain('https://cdn.jsdelivr.net');
    expect(scriptSrc).not.toContain('https://fastly.jsdelivr.net');
    expect(scriptSrc).not.toContain('https://unpkg.com');
    expect(scriptSrc).not.toContain('https://esm.sh');
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).toMatch(/'sha256-[A-Za-z0-9+/=]+'/);
    expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
    expect(res.headers.get('Permissions-Policy')).toContain('geolocation=()');
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
  });

  test('blocks .map and percent-encoded %2emap / %252emap asset requests with 404', async () => {
    for (const path of ['/assets/index.js.map', '/assets/index.js%2emap', '/assets/index.js%252emap', '/assets/INDEX.JS.MAP']) {
      const res = await worker.fetch(new Request(`${ORIGIN}${path}`), env());
      expect(res.status, path).toBe(404);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  test('only dedicated on-device AI worker bundles allow blob: in script-src and connect-src', async () => {
    const jsAssets = env({
      ASSETS: { fetch: async () => new Response('export {}', { status: 200, headers: { 'Content-Type': 'text/javascript' } }) },
    });
    const directiveOf = async (path: string, name: string): Promise<string> => {
      const res = await worker.fetch(new Request(`${ORIGIN}${path}`), jsAssets);
      const csp = res.headers.get('Content-Security-Policy') ?? '';
      return csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? '';
    };

    for (const workerPath of ['/assets/ai-worker-7WCaAep1.js', '/assets/embedding-worker-Bc7hvlRv.js']) {
      expect(await directiveOf(workerPath, 'script-src')).toContain('blob:');
      expect(await directiveOf(workerPath, 'connect-src')).toContain('blob:');
    }
    for (const nonAiPath of ['/', '/assets/index-abc123.js', '/assets/engine-worker-Cbu1kn59.js']) {
      expect(await directiveOf(nonAiPath, 'script-src')).not.toContain('blob:');
      expect(await directiveOf(nonAiPath, 'connect-src')).not.toContain('blob:');
    }
  });

  test('null-body asset responses (204, 304) receive isolation headers without throwing', async () => {
    for (const status of [204, 304] as const) {
      const res = await worker.fetch(
        new Request(`${ORIGIN}/asset`),
        env({ ASSETS: { fetch: async () => new Response(null, { status }) } })
      );
      expect(res.status).toBe(status);
      expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
      expect(res.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
    }
  });

  test('/wasm/*.wasm responses enforce application/wasm, CORP, and immutable caching', async () => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/wasm/moodsift_core.wasm`),
      env({ ASSETS: { fetch: async () => new Response(new Uint8Array([0, 97, 115, 109]), { status: 200 }) } })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/wasm');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(res.headers.get('Cache-Control')).toContain('immutable');
  });

  test('/api/health reports secret configuration without exposing values', async () => {
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/health`),
      env({ TMDB_TOKEN: 'secret-token', OMDB_KEY: 'secret-omdb' })
    );
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain('secret-token');
    expect(body).not.toContain('secret-omdb');
    expect(JSON.parse(body)).toEqual({
      ok: true,
      tmdbConfigured: true,
      omdbConfigured: true,
      seriesGraphConfigured: false,
    });
  });
});
