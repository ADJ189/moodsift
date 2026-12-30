// Unit test (Node `node --test` / Bun `bun test`): the storage codec
// writes and reads plain versioned JSON (v3) records only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeProfileRecord, encodeProfileRecord, RECORD_MARKER } from '../../src/lib/profile-codec.ts';

test('profile record round-trips typical, Unicode and emoji JSON as plain v3 JSON', () => {
  const profiles = [
    '{"version":1,"ratings":{},"watchlist":[]}',
    JSON.stringify({ name: 'Zoë — 日本語', history: [{ title: 'Amélie' }] }),
    JSON.stringify({ emoji: '🎬🍿🌙', note: 'ünïcode' }),
    JSON.stringify({ padding: 'x'.repeat(20_000) }),
  ];
  for (const json of profiles) {
    const record = encodeProfileRecord(json);
    assert.equal(typeof record, 'string');
    assert.equal(record!.startsWith(`${RECORD_MARKER}3|json|`), true);
    const decoded = decodeProfileRecord(record!);
    assert.deepEqual(decoded, { ok: true, json });
  }
});

test('max-size profile JSON stays well under a 5 MB localStorage budget', () => {
  const maxProfile = {
    version: 1,
    displayName: 'Max History User',
    history: Array.from({ length: 1000 }, (_, i) => ({
      id: i + 1,
      tmdbType: i % 2 === 0 ? 'movie' : 'tv',
      title: `Sample Movie Title ${i + 1}`,
      year: 2000 + (i % 25),
      posterPath: `/poster_${i + 1}.jpg`,
      genres: ['drama', 'scifi'],
      vibe: ['thoughtful'],
      language: 'en',
      era: 'recent',
      voteAverage: 7.5,
      popularity: 42.1,
      rating: 4,
      ratedAt: 1700000000000 + i,
      source: 'result',
    })),
    watchlist: Array.from({ length: 200 }, (_, i) => ({
      id: 5000 + i,
      tmdbType: 'movie',
      title: `Saved Title ${i}`,
      year: 2022,
      posterPath: `/w_${i}.jpg`,
      addedAt: 1700000000000 + i,
    })),
    dismissedKeys: Array.from({ length: 500 }, (_, i) => `movie:${10000 + i}`),
  };
  const record = encodeProfileRecord(JSON.stringify(maxProfile))!;
  assert.ok(record.length < 1_000_000, `max profile record ${record.length} chars exceeded 1M headroom`);
});

test('decode accepts only v3 json and rejects legacy v2/v1 records cleanly', () => {
  assert.deepEqual(decodeProfileRecord('{"plain":true}'), { ok: false, reason: 'not-a-record' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|1|lz-utf16|abc'), { ok: false, reason: 'unsupported-version' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|lz-utf16|abc'), { ok: false, reason: 'unsupported-version' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|json|abc'), { ok: false, reason: 'unsupported-version' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|3|lz-utf16|abc'), { ok: false, reason: 'unsupported-codec' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|3|json|'), { ok: false, reason: 'corrupt' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|3|json|{broken'), { ok: false, reason: 'corrupt' });
});

test('H-07: loading two distinct corrupt v2 payloads preserves both backups and erase removes all owned keys', async () => {
  const { __resetInMemoryStateForTests, clearRating, eraseTasteMemory, getProfile, isWatched } = await import('../../src/lib/profile.ts');
  const map = new Map<string, string>();
  const orig = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() { return map.size; },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
    },
  });
  try {
    map.set('cinematch.profile.v1', '{"legacy":true}');
    map.set('cinematch.profile.v2', 'MOODPROFILE|3|json|{corrupt-one');
    __resetInMemoryStateForTests();
    getProfile();
    assert.equal(map.get('cinematch.profile.v2.unreadable'), 'MOODPROFILE|3|json|{corrupt-one');

    map.set('cinematch.profile.v2', 'MOODPROFILE|3|json|{corrupt-two');
    __resetInMemoryStateForTests();
    getProfile();
    assert.equal(map.get('cinematch.profile.v2.unreadable'), 'MOODPROFILE|3|json|{corrupt-one');
    const values = [...map.entries()].filter(([k]) => k.startsWith('cinematch.profile.v2.unreadable.')).map(([, v]) => v);
    assert.equal(values.includes('MOODPROFILE|3|json|{corrupt-two'), true);

    eraseTasteMemory();
    assert.equal(map.has('cinematch.profile.v1'), false);
    assert.equal(map.has('cinematch.profile.v2.unreadable'), false);
    assert.equal([...map.keys()].some((k) => k.startsWith('cinematch.profile.v2.unreadable.')), false);

    // clearRating preserves watched status even when only a history entry existed.
    map.set(
      'cinematch.profile.v2',
      'MOODPROFILE|3|json|' +
        JSON.stringify({
          version: 1,
          id: 'test-id',
          displayName: 'Test',
          avatarColor: '#a78bfa',
          createdAt: 1,
          lastVisitAt: 1,
          history: [
            {
              id: 55,
              tmdbType: 'movie',
              title: 'History Only Film',
              year: 2021,
              posterPath: null,
              genres: ['drama'],
              vibe: ['intellectual'],
              language: 'en',
              era: 'recent',
              voteAverage: 7.5,
              popularity: 20,
              rating: 4,
              ratedAt: 1000,
              source: 'result',
            },
          ],
          watchlist: [],
        })
    );
    __resetInMemoryStateForTests();
    clearRating({ id: 55, tmdbType: 'movie' });
    assert.equal(isWatched({ id: 55, tmdbType: 'movie' }), true);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: orig });
  }
});
