// Phase 2–4 pure-logic tests: Resource Guard, Catalog Cache, Content Filters,
// Link Resolver, Query Parser, Router, Moods Spaces, Up Next, Adaptive Theme, Settings Schema.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dominantColorFromRgba, guardArtworkAccent } from '../../src/lib/adaptive-theme.ts';
import { BoundedCatalogCache } from '../../src/lib/catalog-cache.ts';
import { applyContentFilters } from '../../src/lib/content-filters.ts';
import { resolveExternalLink } from '../../src/lib/link-resolver.ts';
import { DEFAULT_HOME_SHELVES, reorderShelves, toggleShelfVisibility } from '../../src/lib/mood-spaces.ts';
import { parseNaturalQuery } from '../../src/lib/query-parser.ts';
import { ResourceGuard } from '../../src/lib/resource-guard.ts';
import { formatRoute, parseRoute } from '../../src/lib/router.ts';
import { keysForResetScope, searchSettings, SETTINGS_SECTIONS } from '../../src/lib/settings-schema.ts';
import type { RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { batchMoveToTop, batchRemove, groupSmartBoxSets, reorderQueue, type QueueItem } from '../../src/lib/up-next.ts';

test('content filters: family-safe, runtime, provider, studio, watched/unwatched, shorts', () => {
  const items: RichCatalogItem[] = [
    {
      id: 1, title: 'Family Classic', year: 1999, type: 'movie', tmdbType: 'movie',
      posterPath: null, backdropPath: null, genreIds: [10751], genres: ['family'], vibe: [],
      language: 'en', era: 'mid', voteAverage: 8, voteCount: 500, popularity: 50, overview: '',
      runtimeMin: 95, certification: 'PG', providerIds: [8], studios: ['Pixar'],
    },
    {
      id: 2, title: 'Mature Horror', year: 2022, type: 'movie', tmdbType: 'movie',
      posterPath: null, backdropPath: null, genreIds: [27], genres: ['horror'], vibe: [],
      language: 'en', era: 'recent', voteAverage: 7, voteCount: 400, popularity: 40, overview: '',
      runtimeMin: 110, certification: 'R', providerIds: [337], isShortForm: false,
    },
  ];
  const filtered = applyContentFilters(items, { familySafeOnly: true, providerIds: [8], studiosOrNetworks: ['pixar'], maxRuntimeMin: 100 });
  assert.deepEqual(filtered.map((i) => i.id), [1]);
  const unwatched = applyContentFilters(items, { watchStatus: 'unwatched', ratedKeys: new Set(['movie:1']) });
  assert.deepEqual(unwatched.map((i) => i.id), [2]);
});

test('link resolver: handles TMDB, IMDb, Letterboxd URLs and blocks hostile schemes', () => {
  assert.deepEqual(resolveExternalLink('https://www.themoviedb.org/movie/693134-dune-part-two'), { source: 'tmdb', mediaType: 'movie', id: 693134 });
  assert.deepEqual(resolveExternalLink('https://www.imdb.com/title/tt15239678/'), { source: 'imdb', imdbId: 'tt15239678', kind: 'title' });
  assert.deepEqual(resolveExternalLink('https://letterboxd.com/film/dune-part-two/'), { source: 'letterboxd', slug: 'dune-part-two' });
  assert.deepEqual(resolveExternalLink('tt0133093'), { source: 'imdb', imdbId: 'tt0133093', kind: 'title' });
  assert.equal(resolveExternalLink('javascript:alert(1)'), null);
  assert.equal(resolveExternalLink('https://evil.example/movie/123'), null);
});

test('query parser: extracts genres, negations, format, decade, runtime, family-safe', () => {
  const parsed = parseNaturalQuery('funny 90s movies no horror under 2h family-safe');
  assert.equal(parsed.format, 'movie');
  assert.equal(parsed.era, 'mid');
  assert.equal(parsed.maxRuntimeMin, 120);
  assert.equal(parsed.familySafe, true);
  assert.deepEqual(parsed.excludeGenres, ['horror']);
});

test('router: round-trips deep links safely', () => {
  for (const r of [
    { name: 'landing' as const },
    { name: 'results' as const },
    { name: 'search' as const, query: 'Arrival' },
    { name: 'title' as const, mediaType: 'tv' as const, id: 1399 },
    { name: 'person' as const, id: 287 },
    { name: 'settings' as const, section: 'privacy-data' },
  ]) {
    const formatted = formatRoute(r);
    const [path, qs] = formatted.split('?');
    assert.deepEqual(parseRoute(path!, qs ?? ''), r);
  }
  assert.deepEqual(parseRoute('/unknown/evil/path'), { name: 'landing' });
  assert.deepEqual(parseRoute('/library'), { name: 'landing' });
  assert.deepEqual(parseRoute('/collections'), { name: 'landing' });
});

test('Moods Spaces, Up Next batch edit, and Jellyfin smart Box Sets', () => {
  const moved = reorderShelves(DEFAULT_HOME_SHELVES, 0, 2);
  assert.equal(moved[2]!.id, 'top-shelf');
  const toggled = toggleShelfVisibility(DEFAULT_HOME_SHELVES, 'stretch');
  assert.equal(toggled.find((s) => s.id === 'stretch')?.visible, false);

  const q: QueueItem[] = [
    { key: 'movie:1', title: 'A', year: 2020, tmdbType: 'movie', posterPath: null, addedAt: 1, source: 'manual' },
    { key: 'tv:1', title: 'B', year: 2021, tmdbType: 'tv', posterPath: null, addedAt: 2, source: 'manual' },
    { key: 'movie:2', title: 'C', year: 2022, tmdbType: 'movie', posterPath: null, addedAt: 3, source: 'manual' },
  ];
  assert.deepEqual(reorderQueue(q, 2, 0).map((x) => x.key), ['movie:2', 'movie:1', 'tv:1']);
  assert.deepEqual(batchMoveToTop(q, new Set(['movie:2'])).map((x) => x.key), ['movie:2', 'movie:1', 'tv:1']);
  assert.deepEqual(batchRemove(q, new Set(['tv:1'])).map((x) => x.key), ['movie:1', 'movie:2']);

  const sets = groupSmartBoxSets([
    { id: 10, title: 'Dune: Part Two', year: 2024, type: 'movie', tmdbType: 'movie', posterPath: null, backdropPath: null, genreIds: [], genres: [], vibe: [], language: 'en', era: 'recent', voteAverage: 8.3, voteCount: 4000, popularity: 100, overview: '', collectionId: 726871, collectionName: 'Dune Collection' },
    { id: 11, title: 'Dune', year: 2021, type: 'movie', tmdbType: 'movie', posterPath: null, backdropPath: null, genreIds: [], genres: [], vibe: [], language: 'en', era: 'recent', voteAverage: 7.8, voteCount: 8000, popularity: 90, overview: '', collectionId: 726871, collectionName: 'Dune Collection' },
  ]);
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0]!.items.map((x) => x.year), [2021, 2024]);
});

test('adaptive artwork theme, cache LRU, resource guard, and settings schema contract', async () => {
  const swatch = guardArtworkAccent('#a78bfa');
  assert.ok(swatch && swatch.safe && swatch.contrast >= 4.5);
  assert.equal(guardArtworkAccent('not-a-hex'), null);
  assert.equal(dominantColorFromRgba(new Uint8Array([120, 60, 200, 255])), '#783cc8');

  const cache = new BoundedCatalogCache<string>({ maxEntries: 2, ttlMs: 1000 });
  cache.set('a', '1', 0);
  cache.set('b', '2', 0);
  cache.get('a', 100);
  cache.set('c', '3', 200);
  assert.equal(cache.get('b', 200), null); // evicted LRU
  assert.equal(cache.get('a', 1500), null); // expired

  const guard = new ResourceGuard();
  assert.equal(guard.snapshot().estimateOnly, true);
  assert.equal(await guard.run('light', 'tmdb', async () => 42), 42);

  assert.equal(SETTINGS_SECTIONS.length, 8);
  assert.ok(searchSettings('gecko').some((s) => s.id === 'perf.browserEngine'));
  assert.ok(searchSettings('sentry').some((s) => s.id === 'privacy.diagnostics'));
  const appearanceResetKeys = keysForResetScope('appearance');
  assert.equal(appearanceResetKeys.includes('cinematch.profile.v2'), false, 'appearance reset must never touch profile');
  assert.equal(appearanceResetKeys.includes('cinematch-local-ai:v1'), false, 'appearance reset must never touch AI mode');
  assert.equal(appearanceResetKeys.includes('cinematch-telemetry:v1'), false, 'appearance reset must never touch telemetry');
  const discoveryResetKeys = keysForResetScope('discovery');
  assert.equal(discoveryResetKeys.includes('cinematch-appearance:v1'), false, 'discovery reset must never touch appearance key');
});

test('L-02 & M-05 & Search prefixes: prototype guards, workspace shelf persistence, and prefixes', async () => {
  const { sanitizeWorkspace } = await import('../../src/lib/mood-spaces.ts');
  const { highlightMatchRanges } = await import('../../src/lib/search-highlight.ts');

  const proto = parseNaturalQuery('sort:constructor sort:__proto__ p:"Nolan" g:scifi y:2014');
  assert.equal(proto.sort, undefined);
  assert.equal(proto.cast, 'Nolan');
  assert.ok(proto.includeGenres.includes('scifi'));
  assert.equal(proto.year, 2014);

  assert.deepEqual(highlightMatchRanges('Arrival', 'riv'), [
    { text: 'Ar', hit: false },
    { text: 'riv', hit: true },
    { text: 'al', hit: false },
  ]);

  const ws = sanitizeWorkspace({
    version: 1,
    activeSpace: 'date',
    familySafeOnly: true,
    explorationCount: 4,
    shelvesBySpace: {
      date: [{ id: 'stretch', label: 'Stretch', visible: false }],
    },
  });
  assert.equal(ws.familySafeOnly, true);
  assert.equal(ws.explorationCount, 4);
  assert.equal(ws.shelvesBySpace.date?.[0]?.id, 'stretch');
  assert.equal(ws.shelvesBySpace.date?.[0]?.visible, false);
});

test('L-03/L-04/L-05/L-07/M-11: locale region, cache hydrate, unique collection IDs, malformed model URL, CSV caps', async () => {
  const { guessBrowserRegion } = await import('../../src/lib/region.ts');
  const { createCollection } = await import('../../src/lib/up-next.ts');
  const { parseModelUrl } = await import('../../src/lib/ai-integrity.ts');
  const { parseCsv } = await import('../../src/lib/imdb.ts');

  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'zh-Hans-CN', languages: ['zh-Hans-CN'] },
  });
  try {
    assert.equal(guessBrowserRegion(), 'CN');
  } finally {
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
  }

  const cache = new BoundedCatalogCache<string>({ maxEntries: 5, ttlMs: 10_000 });
  assert.equal(
    cache.hydrate([
      { key: 'bad', schemaVersion: 1, value: 'x', createdAt: Number.NaN, expiresAt: Date.now() + 5000 },
      { key: 'ok', schemaVersion: 1, value: 'y', createdAt: Date.now(), expiresAt: Date.now() + 5000 },
    ]),
    1
  );

  const c1 = createCollection('Sci-Fi', ['movie:1']);
  const c2 = createCollection('Sci-Fi', ['movie:2']);
  assert.notEqual(c1.id, c2.id);

  assert.equal(parseModelUrl('https://huggingface.co/a/b/resolve/main/%E0%A4%A.bin'), null);

  const huge = Array.from({ length: 20_005 }, (_, i) => `row-${i},5`).join('\n');
  assert.equal(parseCsv(huge).length, 20_000);
});
