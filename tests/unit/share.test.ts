// Wave 4 Task 4.2: unit tests for Web Share payload builders and fallbacks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildTitleSharePayload,
  buildWatchlistSharePayload,
  shareContent,
} from '../../src/lib/share.ts';

test('buildTitleSharePayload creates clean text and valid https TMDB URL', () => {
  const payload = buildTitleSharePayload(
    { id: 603, tmdbType: 'movie', title: 'The Matrix', year: 1999 },
    'https://moodsift.adj189.workers.dev',
  );
  assert.equal(payload.title, 'The Matrix (1999)');
  assert.ok(payload.text.includes('The Matrix'));
  assert.ok(payload.text.includes('1999'));
  assert.equal(payload.url, 'https://www.themoviedb.org/movie/603');
});

test('buildWatchlistSharePayload summarizes saved titles concisely and caps length', () => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    tmdbType: (i % 2 === 0 ? 'movie' : 'tv') as 'movie' | 'tv',
    title: `Title ${i + 1}`,
    year: 2020,
  }));
  const payload = buildWatchlistSharePayload(items, 'https://moodsift.adj189.workers.dev');
  assert.ok(payload.text.includes('Title 1'));
  assert.ok(payload.text.includes('more'));
  assert.equal(payload.url, 'https://moodsift.adj189.workers.dev/');
});

test('shareContent uses navigator.share, silently ignores AbortError, and falls back to clipboard', async () => {
  const payload = { title: 'Test', text: 'Check this out', url: 'https://moodsift.adj189.workers.dev/' };

  assert.equal(
    await shareContent(payload, {
      share: async () => {},
      writeClipboard: async () => {},
    }),
    'shared',
  );

  assert.equal(
    await shareContent(payload, {
      share: async () => {
        const err = new Error('User cancelled');
        err.name = 'AbortError';
        throw err;
      },
      writeClipboard: async () => {
        throw new Error('should not fall back on AbortError');
      },
    }),
    'cancelled',
  );

  let copiedText = '';
  assert.equal(
    await shareContent(payload, {
      share: undefined,
      writeClipboard: async (text) => {
        copiedText = text;
      },
    }),
    'copied',
  );
  assert.ok(copiedText.includes(payload.text));
  assert.ok(copiedText.includes(payload.url));

  assert.equal(
    await shareContent(payload, {
      share: undefined,
      writeClipboard: undefined,
    }),
    'unavailable',
  );
});
