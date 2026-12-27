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
  test('asset responses carry isolation, referrer, enforced frame-ancestors and report-only CSP headers', async () => {
    const res = await worker.fetch(new Request(`${ORIGIN}/`), env());
    expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(res.headers.get('Cross-Origin-Embedder-Policy')).toBe('credentialless');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('Content-Security-Policy')).toBe("frame-ancestors 'self'");
    const ro = res.headers.get('Content-Security-Policy-Report-Only') ?? '';
    for (const host of [
      'https://api.themoviedb.org',
      'https://image.tmdb.org',
      'https://huggingface.co',
      'https://esm.sh',
      'https://cdn.jsdelivr.net',
      'https://unpkg.com',
      'https://*.ingest.us.sentry.io',
    ]) {
      expect(ro).toContain(host);
    }
    expect(ro).toContain("object-src 'none'");
    expect(ro).toContain("worker-src 'self' blob:");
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
});
