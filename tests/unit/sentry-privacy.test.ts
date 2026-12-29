// Unit test (Node `node --test` / Bun `bun test`): verifies strict allowlist
// scrubbing for anonymous crash-only Sentry reporting (CompressZ model).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isLocalPreviewHostname,
  sanitizeBreadcrumb,
  sanitizeErrorEvent,
  sanitizeRequestUrl,
  scrubSensitiveText,
  scrubThirdPartyQueryUrls,
} from '../../src/lib/sentry-privacy.ts';

test('sanitizeBreadcrumb drops all DOM, fetch, xhr, and console breadcrumbs', () => {
  assert.equal(sanitizeBreadcrumb({ category: 'ui.click', data: { label: 'Rate 5 stars — Barbie' } }), null);
  assert.equal(sanitizeBreadcrumb({ category: 'fetch', data: { url: 'https://api.themoviedb.org/3/search/multi?query=Barbie' } }), null);
  assert.equal(sanitizeBreadcrumb({ category: 'xhr', data: { url: 'https://www.omdbapi.com/?t=Barbie' } }), null);
  assert.equal(sanitizeBreadcrumb({ category: 'console', data: { level: 'info' } }), null);
});

test('scrubThirdPartyQueryUrls strips TMDB/OMDb queries linearly', () => {
  assert.equal(
    scrubThirdPartyQueryUrls('TMDB 500: https://api.themoviedb.org/3/search/multi?query=Barbie&api_key=abc'),
    'TMDB 500: https://api.themoviedb.org/3/search/multi'
  );
  const repeated = 'https://api.themoviedb.org/3/search/multi' + '?'.repeat(5000);
  assert.equal(scrubThirdPartyQueryUrls(repeated), 'https://api.themoviedb.org/3/search/multi');
});

test('scrubSensitiveText redacts paths, API-key params, and quoted strings', () => {
  assert.equal(
    scrubSensitiveText('Failed reading C:\\Users\\Alice\\ratings.csv for "Dune" with api_key=secret123'),
    'Failed reading [path] for "[redacted]" with [redacted-param]'
  );
  assert.equal(scrubSensitiveText('Error in /home/alice/movies/export.csv'), 'Error in [path]');
});

test('sanitizeRequestUrl keeps only origin without query params or path', () => {
  assert.equal(sanitizeRequestUrl('https://moodsift.adj189.workers.dev/search?q=Inception#top'), 'https://moodsift.adj189.workers.dev/');
  assert.equal(sanitizeRequestUrl(undefined), undefined);
});

test('sanitizeErrorEvent uses strict allowlist (drops user, IP, headers, cookies, extra, tags)', () => {
  const clean = sanitizeErrorEvent({
    event_id: 'evt123',
    level: 'error',
    release: 'moodsift@1.14.2',
    message: 'Failed https://www.omdbapi.com/?apikey=123&t=Barbie&y=2023',
    user: { id: 'u1', ip_address: '203.0.113.10', email: 'a@b.com' },
    ip_address: '203.0.113.10',
    extra: { ratings: { 'movie:1': 5 } },
    tags: { mood: 'thriller' },
    breadcrumbs: [{ category: 'ui.click' }],
    request: {
      url: 'https://moodsift.adj189.workers.dev/results?mood=dark',
      headers: { Cookie: 'session=secret', Authorization: 'Bearer xyz' },
      query_string: 'mood=dark',
      cookies: { a: 'b' },
    },
    exception: {
      values: [
        {
          type: 'TypeError',
          value: 'TMDB request failed: https://api.themoviedb.org/3/find/tt1517268?external_source=imdb_id',
          stacktrace: {
            frames: [{ filename: 'https://moodsift.adj189.workers.dev/assets/app.js?v=1', function: 'load', lineno: 42 }],
          },
        },
      ],
    },
  });

  assert.ok(clean);
  assert.equal('user' in clean, false);
  assert.equal('ip_address' in clean, false);
  assert.equal('extra' in clean, false);
  assert.equal('tags' in clean, false);
  assert.equal('breadcrumbs' in clean, false);
  assert.deepEqual(clean.request, { url: 'https://moodsift.adj189.workers.dev/' });
  assert.equal(clean.message, 'Failed https://www.omdbapi.com/');
  assert.equal(clean.exception?.values?.[0]?.value, 'TMDB request failed: https://api.themoviedb.org/3/find/tt1517268');
  assert.equal(
    clean.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename,
    'https://moodsift.adj189.workers.dev/assets/app.js'
  );
});

test('sanitizeErrorEvent returns null immediately when user opted out', () => {
  assert.equal(sanitizeErrorEvent({ message: 'crash' }, { optedOut: true }), null);
});

test('M-07: sanitizeErrorEvent handles malformed exception values and strips signed URLs', () => {
  const clean = sanitizeErrorEvent({
    message: 'Download failed https://cdn.hf.co/model.onnx?X-Amz-Signature=secret123&token=abc',
    exception: {
      values: [null as unknown as Record<string, never>, { type: 'Error', value: '\\\\server\\share\\file.txt' }],
    },
  });
  assert.ok(clean);
  assert.equal(clean.message, 'Download failed https://cdn.hf.co/model.onnx');
  assert.equal(clean.exception?.values?.length, 1);
  assert.equal(clean.exception?.values?.[0]?.value, '[path]');
});

test('isLocalPreviewHostname recognizes localhost, loopback, IPv4-mapped IPv6, and LAN dev hosts', () => {
  assert.equal(isLocalPreviewHostname('localhost'), true);
  assert.equal(isLocalPreviewHostname('LOCALHOST'), true);
  assert.equal(isLocalPreviewHostname('moodsift.local'), true);
  assert.equal(isLocalPreviewHostname('0.0.0.0'), true);
  assert.equal(isLocalPreviewHostname('127.0.0.1'), true);
  assert.equal(isLocalPreviewHostname('127.0.0.2'), true);
  assert.equal(isLocalPreviewHostname('::1'), true);
  assert.equal(isLocalPreviewHostname('[::1]'), true);
  assert.equal(isLocalPreviewHostname('::ffff:127.0.0.1'), true);
  assert.equal(isLocalPreviewHostname('[::ffff:127.0.0.1]'), true);
  assert.equal(isLocalPreviewHostname('[::ffff:7f00:1]'), true);
  assert.equal(isLocalPreviewHostname('::ffff:c0a8:0105'), true);
  assert.equal(isLocalPreviewHostname('10.1.2.3'), true);
  assert.equal(isLocalPreviewHostname('172.16.0.1'), true);
  assert.equal(isLocalPreviewHostname('172.31.255.255'), true);
  assert.equal(isLocalPreviewHostname('192.168.1.5'), true);
  assert.equal(isLocalPreviewHostname('172.32.0.1'), false);
  assert.equal(isLocalPreviewHostname('moodsift.adj189.workers.dev'), false);
  assert.equal(isLocalPreviewHostname('example.com'), false);
  assert.equal(isLocalPreviewHostname(''), false);
});
