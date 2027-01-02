import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getLocale,
  isRtlLocale,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  setLocale,
  SUPPORTED_LOCALES,
} from '../../src/lib/i18n/locale.ts';
import { fingerprintEmbeddingText } from '../../src/lib/taste/embedding-cache.ts';
import { __resetTmdbCacheForTests, findByImdbId, findCatalogItem, getEnglishEmbeddingSource } from '../../src/lib/tmdb.ts';
import { mockLocalStorage, restoreLocalStorage } from './storage-mock-helper.ts';

test('locale registry supports 20 global locales and marks Arabic RTL', () => {
  assert.equal(SUPPORTED_LOCALES.length, 20);
  assert.equal(isRtlLocale('ar-SA'), true);
  assert.equal(isRtlLocale('hi-IN'), false);
  assert.equal(isRtlLocale('en-US'), false);
  assert.equal(normalizeLocale('hi'), 'hi-IN');
  assert.equal(normalizeLocale('pt_BR'), 'pt-BR');
  assert.equal(normalizeLocale('xx-YY'), null);
});

test('embedding cache fingerprint isolates English from localized text', () => {
  const enFp = fingerprintEmbeddingText('A sci-fi heist story.', 'full', 'en-US');
  const hiFp = fingerprintEmbeddingText('A sci-fi heist story.', 'full', 'hi-IN');
  assert.notEqual(enFp, hiFp);
  assert.ok(enFp.startsWith('en-US:full:'));
  assert.ok(hiFp.startsWith('hi-IN:full:'));
});

test('TMDB CSV imports and embedding source stay locked to en-US when user locale is non-English', async () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);
  const origFetch = globalThis.fetch;
  const seenUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.includes('/find/')) {
      return new Response(JSON.stringify({ movie_results: [{ id: 1, title: 'Dune', release_date: '2021-10-22', genre_ids: [878], original_language: 'en', vote_average: 8.0, vote_count: 5000, popularity: 100, overview: 'Desert planet.' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/search/movie')) {
      return new Response(JSON.stringify({ results: [{ id: 1, title: 'Dune', release_date: '2021-10-22', genre_ids: [878], original_language: 'en', vote_average: 8.0, vote_count: 5000, popularity: 100, overview: 'Desert planet.' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ id: 1, title: 'Dune', overview: 'English overview.' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  try {
    __resetTmdbCacheForTests();
    setLocale('hi-IN');
    assert.equal(getLocale(), 'hi-IN');
    assert.equal(globalThis.localStorage.getItem(LOCALE_STORAGE_KEY), 'hi-IN');

    await findCatalogItem('Dune', 2021);
    await findByImdbId('tt1160419', false);
    const emb = await getEnglishEmbeddingSource(1, 'movie');

    assert.ok(seenUrls.every((u) => u.includes('language=en-US')), `expected all CSV/embedding calls locked to en-US, got: ${seenUrls.join(', ')}`);
    assert.deepEqual(emb, { title: 'Dune', overview: 'English overview.' });
  } finally {
    setLocale(null);
    globalThis.fetch = origFetch;
    restoreLocalStorage();
  }
});
