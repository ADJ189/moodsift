// Unit test (Node `node --test` / Bun `bun test`): the storage codec
// writes plain versioned JSON (v3) and dual-reads legacy LZ-String (v2) records.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import LZString from 'lz-string';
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

test('dual-read decodes legacy v2 lz-utf16 records and re-encodes as plain v3 json', () => {
  const sample = JSON.stringify({
    version: 1,
    displayName: 'Test Viewer',
    history: [{ id: 603, tmdbType: 'movie', title: 'The Matrix', rating: 5 }],
    watchlist: [{ id: 1399, tmdbType: 'tv', title: 'Game of Thrones' }],
    dismissedKeys: ['movie:999'],
  });
  const legacyV2 = `MOODPROFILE|2|lz-utf16|${LZString.compressToUTF16(sample)}`;
  const decoded = decodeProfileRecord(legacyV2);
  assert.deepEqual(decoded, { ok: true, json: sample });

  const migratedV3 = encodeProfileRecord(decoded.ok ? decoded.json : '');
  assert.equal(migratedV3, `MOODPROFILE|3|json|${sample}`);
  assert.deepEqual(decodeProfileRecord(migratedV3!), { ok: true, json: sample });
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
  // Typical localStorage limit is ~5M UTF-16 chars; worst-case should stay < 1M chars.
  assert.ok(record.length < 1_000_000, `max profile record ${record.length} chars exceeded 1M headroom`);
});

test('decode reports a specific reason instead of throwing', () => {
  assert.deepEqual(decodeProfileRecord('{"plain":true}'), { ok: false, reason: 'not-a-record' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|1|lz-utf16|abc'), { ok: false, reason: 'unsupported-version' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|json|abc'), { ok: false, reason: 'unsupported-codec' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|lz-utf16|'), { ok: false, reason: 'corrupt' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|3|lz-utf16|abc'), { ok: false, reason: 'unsupported-codec' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|3|json|'), { ok: false, reason: 'corrupt' });
});

test('H-07: loading two distinct corrupt v2 payloads preserves both backups', async () => {
  const { __resetInMemoryStateForTests, getProfile } = await import('../../src/lib/profile.ts');
  const map = new Map<string, string>();
  const orig = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
    },
  });
  try {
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
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: orig });
  }
});
