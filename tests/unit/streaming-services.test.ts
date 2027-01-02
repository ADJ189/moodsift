// Wave 4 Task 4.1: unit tests for region-aware streaming service persistence and discover filters.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearSavedProviders,
  getSavedProviderIds,
  setSavedProviderIds,
  STREAMING_STORAGE_KEY,
  toggleSavedProvider,
} from '../../src/lib/streaming-services.ts';
import { __resetTmdbCacheForTests, discoverCandidates } from '../../src/lib/tmdb.ts';
import { mockLocalStorage, restoreLocalStorage } from './storage-mock-helper.ts';

test('streaming-services stores provider IDs independently per region and sanitizes corrupt data', () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);
  try {
    assert.equal(STREAMING_STORAGE_KEY, 'cinematch-streaming-services:v1');
    assert.deepEqual(getSavedProviderIds('US'), []);

    setSavedProviderIds('US', [8, 337, 8, -1, Number.NaN]);
    setSavedProviderIds('IN', [119, 2336]);

    assert.deepEqual(getSavedProviderIds('US'), [8, 337]);
    assert.deepEqual(getSavedProviderIds('IN'), [119, 2336]);

    toggleSavedProvider('US', 9);
    assert.deepEqual(getSavedProviderIds('US'), [8, 9, 337]);
    toggleSavedProvider('US', 8);
    assert.deepEqual(getSavedProviderIds('US'), [9, 337]);

    clearSavedProviders('US');
    assert.deepEqual(getSavedProviderIds('US'), []);
    assert.deepEqual(getSavedProviderIds('IN'), [119, 2336]);

    store.set(STREAMING_STORAGE_KEY, '{bad-json');
    assert.deepEqual(getSavedProviderIds('US'), []);
  } finally {
    restoreLocalStorage();
  }
});

test('discoverCandidates emits pipe-joined with_watch_providers, watch_region, and flatrate monetization', async () => {
  __resetTmdbCacheForTests();
  const captured: URL[] = [];
  const prev = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    captured.push(raw.startsWith('/') ? new URL(raw, 'https://moodsift.example') : new URL(raw));
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await discoverCandidates({ format: 'movie', providerIds: [8, 337], watchRegion: 'US' });
  } finally {
    globalThis.fetch = prev;
  }

  assert.ok(captured.length > 0);
  for (const url of captured) {
    assert.equal(url.searchParams.get('with_watch_providers'), '8|337');
    assert.equal(url.searchParams.get('watch_region'), 'US');
    assert.equal(url.searchParams.get('with_watch_monetization_types'), 'flatrate');
  }
});
