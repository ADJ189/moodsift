// Unit test (Node `node --test` / Bun `bun test`): the storage codec
// round-trips without losing the profile.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeProfileRecord, encodeProfileRecord, RECORD_MARKER } from '../../src/lib/profile-codec.ts';

test('profile record round-trips typical, Unicode and emoji JSON', () => {
  const profiles = [
    '{"version":1,"ratings":{},"watchlist":[]}',
    JSON.stringify({ name: 'Zoë — 日本語', history: [{ title: 'Amélie' }] }),
    JSON.stringify({ emoji: '🎬🍿🌙', note: 'ünïcode' }),
    JSON.stringify({ padding: 'x'.repeat(20_000) }),
  ];
  for (const json of profiles) {
    const record = encodeProfileRecord(json);
    assert.equal(typeof record, 'string');
    assert.equal(record!.startsWith(RECORD_MARKER), true);
    const decoded = decodeProfileRecord(record!);
    assert.deepEqual(decoded, { ok: true, json });
  }
});

test('compression actually shrinks a repetitive profile', () => {
  const json = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, title: 'Same title' })) });
  const record = encodeProfileRecord(json)!;
  assert.notEqual(record.length, json.length);
  assert.equal(record.length < json.length, true);
});

test('decode reports a specific reason instead of throwing', () => {
  assert.deepEqual(decodeProfileRecord('{"plain":true}'), { ok: false, reason: 'not-a-record' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|1|lz-utf16|abc'), { ok: false, reason: 'unsupported-version' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|json|abc'), { ok: false, reason: 'unsupported-codec' });
  assert.deepEqual(decodeProfileRecord('MOODPROFILE|2|lz-utf16|'), { ok: false, reason: 'corrupt' });
});
