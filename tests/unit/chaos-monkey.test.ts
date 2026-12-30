// Chaos Monkey & Fuzzing Suite (`tests/unit/chaos-monkey.test.ts`)
// Deterministic seeded fault-injection & hostile-payload tests hammering every
// core boundary so nothing crashes, hangs, leaks secrets, or corrupts state.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoundedCatalogCache } from '../../src/lib/catalog-cache.ts';
import { applyContentFilters } from '../../src/lib/content-filters.ts';
import { parseImdbCsv } from '../../src/lib/imdb.ts';
import { parseLetterboxdCsv } from '../../src/lib/letterboxd.ts';
import { resolveExternalLink } from '../../src/lib/link-resolver.ts';
import { sanitizeWorkspace } from '../../src/lib/mood-spaces.ts';
import { decodeProfileRecord, encodeProfileRecord } from '../../src/lib/profile-codec.ts';
import { parseNaturalQuery } from '../../src/lib/query-parser.ts';
import { ResourceGuard } from '../../src/lib/resource-guard.ts';
import { formatRoute, parseRoute } from '../../src/lib/router.ts';
import { sanitizeErrorEvent, scrubSensitiveText } from '../../src/lib/sentry-privacy.ts';
import { rankCandidatesV2 } from '../../src/lib/taste/reference-v2.ts';
import type { RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { enqueueItem, groupSmartBoxSets, reorderQueue } from '../../src/lib/up-next.ts';

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Chaos Monkey: rankCandidatesV2 survives hostile/malformed TMDB payloads', () => {
  const rng = mulberry32(20261227);
  const eras = ['classic', 'mid', 'recent', 'any', undefined, 'BOGUS'] as const;
  const hostile: unknown[] = [null, undefined, 42, 'oops', {}, []];

  for (let i = 0; i < 250; i++) {
    hostile.push({
      id: i % 10 === 0 ? Number.NaN : i % 7 === 0 ? Number.POSITIVE_INFINITY : i % 5 === 0 ? 7 : i,
      tmdbType: i % 3 === 0 ? 'tv' : i % 11 === 0 ? 'hack' : 'movie',
      type: i % 3 === 0 ? 'series' : 'movie',
      title: i % 8 === 0 ? '<script>alert(1)</script>' : `Chaos ${i}`,
      year: i % 9 === 0 ? Number.NaN : 1900 + Math.floor(rng() * 140),
      genres: i % 6 === 0 ? null : ['thriller', 'UNKNOWN', '__proto__', 'constructor'],
      genreIds: i % 4 === 0 ? [999999, -1, Number.NaN] : [28, 53],
      vibe: ['dark'],
      language: i % 5 === 0 ? '' : 'en',
      era: eras[i % eras.length],
      voteAverage: i % 7 === 0 ? -50 : i % 5 === 0 ? Number.NaN : rng() * 12,
      voteCount: i % 6 === 0 ? -10 : Math.floor(rng() * 5000),
      popularity: i % 8 === 0 ? Number.POSITIVE_INFINITY : rng() * 500,
      overview: '',
      posterPath: null,
      backdropPath: null,
    });
  }

  const out = rankCandidatesV2(hostile as RichCatalogItem[], {
    quiz: { mood: 'thriller', era: 'recent' },
    ratings: [{ key: 'movie:5', value: 5 }, { key: 'bad-key', value: Number.NaN as never }],
    sessionSeed: 7,
    sliceSize: 24,
    explorationCount: 2,
  });

  const keys = new Set<string>();
  for (const r of out) {
    assert.ok(r.matchPct >= 1 && r.matchPct <= 99, `matchPct out of range: ${r.matchPct}`);
    assert.ok(Number.isFinite(r.rawScore), `non-finite rawScore: ${r.rawScore}`);
    assert.equal(r.item.era, 'recent', 'era hard filter leaked under chaos');
    assert.equal(keys.has(r.key), false, `duplicate key leaked: ${r.key}`);
    keys.add(r.key);
  }
  assert.doesNotThrow(() => applyContentFilters(hostile as RichCatalogItem[], { familySafeOnly: true, era: 'any' }));
  assert.doesNotThrow(() => groupSmartBoxSets(hostile as RichCatalogItem[]));
});

test('Chaos Monkey: CSV importers handle BOM storms, broken quotes, Infinity/NaN, and hostile rows', () => {
  const bombs = [
    '',
    '\uFEFF\uFEFF\uFEFFName,Year,Rating\n"unterminated quote,2020,4.5',
    'Name,Year,Rating\n"A""B\nC",2020,Infinity\n"D",NaN,-99\n"E",2021,5.0\r\n"F",2022,0',
    'Const,Title,Year,Your Rating,Title Type\ntt0000001,"Movie",2020,10,Movie\ntt0000002,"Bad",2020,999,Movie\ntt0000003,"Ep",2020,8,TV Episode\ntt0000004,"Game",2020,8,Video Game',
    'not,a,ratings,file\n1,2,3,4',
    '\r\n'.repeat(50),
  ];
  for (const b of bombs) {
    assert.doesNotThrow(() => parseLetterboxdCsv(b));
    assert.doesNotThrow(() => parseImdbCsv(b));
  }
  const imdb = parseImdbCsv(bombs[3]!);
  assert.equal(imdb.rows.length, 1);
  assert.equal(imdb.rows[0]!.rating, 5);
});

test('Chaos Monkey: profile codec resists bit flips, truncation, and garbage payloads', () => {
  const encoded = encodeProfileRecord(JSON.stringify({ v: 1, ratings: { 'movie:1': 5 }, displayName: 'Chaos🎬' }));
  assert.ok(encoded, 'encodeProfileRecord should succeed');
  const round = decodeProfileRecord(encoded);
  assert.equal(round.ok, true);

  const corruptInputs = [
    '',
    'garbage',
    'MOODPROFILE|99|lz-utf16|AAAA',
    encoded.slice(0, Math.floor(encoded.length / 2)),
    encoded.slice(0, 20) + 'XXXX' + encoded.slice(24),
    '\0'.repeat(100),
  ];
  for (const c of corruptInputs) {
    const res = decodeProfileRecord(c);
    assert.equal(res.ok, false, `corrupt input should fail cleanly: ${c.slice(0, 24)}`);
  }
});

test('Chaos Monkey: ResourceGuard handles OOM bursts, aborts, timeouts, and hysteresis recovery', async () => {
  const guard = new ResourceGuard();
  const baseLight = guard.snapshot().lightLimit;

  // Trigger simulated OOM pressure
  await assert.rejects(() =>
    guard.run('heavy', 'wasm', async () => {
      throw new Error('WASM out of memory alloc failed');
    })
  );
  assert.equal(guard.snapshot().reduced, true);
  assert.ok(guard.snapshot().lightLimit < baseLight || guard.snapshot().heavyLimit === 1);

  // Mid-queue abort
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => guard.acquire('heavy', 'ai', ac.signal));

  // Timeout fault injection: slot stays held until underlying work settles, then releases.
  let resolveHung: () => void = () => {};
  const hungPromise = new Promise<void>((r) => {
    resolveHung = r;
  });
  await assert.rejects(
    () =>
      guard.run(
        'light',
        'tmdb',
        () => hungPromise,
        { timeoutMs: 20 }
      ),
    /timed out/i
  );
  assert.equal(guard.snapshot().activeLight, 1);
  resolveHung();
  await hungPromise;
  await new Promise<void>((r) => queueMicrotask(r));

  // Hysteresis recovery requires consecutive successes
  for (let i = 0; i < 6; i++) {
    await guard.run('light', 'tmdb', async () => 'ok');
  }
  assert.equal(guard.snapshot().reduced, false);
  assert.equal(guard.snapshot().activeHeavy, 0);
  assert.equal(guard.snapshot().activeLight, 0);
});

test('Chaos Monkey: Cache, Router, Link Resolver, Query Parser, Workspace, and Queue reject hostile inputs', () => {
  const cache = new BoundedCatalogCache<string>({ maxEntries: 5, ttlMs: 500 });
  assert.equal(
    cache.hydrate([
      null,
      { key: 'stale', schemaVersion: 999, value: 'bad', expiresAt: 9999999999999 },
      { key: 'expired', schemaVersion: 1, value: 'old', expiresAt: 1 },
      { key: 'good', schemaVersion: 1, value: 'ok', createdAt: 1, expiresAt: 9999999999999 },
    ]),
    1
  );
  assert.equal(cache.get('good', 100), 'ok');
  assert.equal(cache.get('stale', 100), null);

  for (const url of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'https://www.themoviedb.org/movie/../../etc/passwd',
    'https://evil.com/title/tt1234567',
    'x'.repeat(20_000),
  ]) {
    assert.equal(resolveExternalLink(url), null);
  }

  for (const path of ['/../etc/passwd', '/title/movie/abc', '/title/invalid/123', '/settings/../../../x', '']) {
    const r = parseRoute(path);
    assert.equal(typeof formatRoute(r), 'string');
  }

  const parsed = parseNaturalQuery('no horror no comedy not drama ' + 'a'.repeat(500));
  assert.ok(parsed.excludeGenres.includes('horror'));
  assert.ok(parsed.text.length <= 300);

  const ws = sanitizeWorkspace({ activeSpace: 'hacker', pins: [{ id: 1 }, null, { id: 'p1', label: 'Ok', kind: 'space', target: 'solo' }] });
  assert.equal(ws.activeSpace, 'solo');
  assert.equal(ws.pins.length, 1);

  assert.deepEqual(enqueueItem([], { key: 'bad', title: 'X', year: 2020, tmdbType: 'movie', posterPath: null, addedAt: 1, source: 'manual' }), []);
  assert.deepEqual(reorderQueue([], -5, 99), []);
});

test('Chaos Monkey: Sentry scrubber neutralizes secrets, paths, and ReDoS probes under load', () => {
  const start = Date.now();
  for (let i = 0; i < 100; i++) {
    const hostileMsg = `api_key=sk_live_${i} C:\\Users\\Secret\\f${i}.csv /home/u${i}/k "Private Title ${i}" https://api.themoviedb.org/3/search/movie${'?'.repeat(2000)}&query=secret`;
    const scrubbed = scrubSensitiveText(hostileMsg);
    assert.ok(!scrubbed.includes(`sk_live_${i}`));
    assert.ok(!scrubbed.includes('Secret\\'));
    assert.ok(!scrubbed.includes(`Private Title ${i}`));
    assert.ok(!scrubbed.includes('query=secret'));
    const evt = sanitizeErrorEvent({ message: hostileMsg, user: { ip_address: '10.0.0.1' }, ip_address: '10.0.0.1' });
    assert.ok(evt && !('user' in evt) && !('ip_address' in evt));
  }
  const elapsed = Date.now() - start;
  assert.ok(elapsed < 2000, `ReDoS / scrubber too slow: ${elapsed} ms`);
});
