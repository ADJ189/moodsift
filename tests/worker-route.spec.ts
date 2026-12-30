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
    expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=');
    expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain('https://api.themoviedb.org');
    expect(csp).not.toContain('https://image.tmdb.org');
    expect(csp).not.toContain('https://www.omdbapi.com');
    expect(csp).not.toContain('https://huggingface.co');
    for (const host of [
      'https://esm.sh',
      'https://cdn.jsdelivr.net',
      'https://unpkg.com',
      'https://*.ingest.us.sentry.io',
    ]) {
      expect(csp).toContain(host);
    }
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("worker-src 'self' blob:");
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
    expect(JSON.parse(body)).toEqual({ ok: true, tmdbConfigured: true, omdbConfigured: true });
  });
});
