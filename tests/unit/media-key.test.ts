// Unit test (Node `node --test` / Bun `bun test`). Pure module, no browser required.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyOf, keySelector, mediaKey, parseMediaKey } from '../../src/lib/media-key.ts';

test('media keys separate colliding movie and TV ids', () => {
  assert.equal(mediaKey('movie', 1399), 'movie:1399');
  assert.equal(mediaKey('tv', 1399), 'tv:1399');
  assert.equal(keyOf({ id: 1399, tmdbType: 'tv' }), 'tv:1399');
});

test('parseMediaKey round-trips and rejects malformed keys', () => {
  assert.deepEqual(parseMediaKey('tv:42'), { tmdbType: 'tv', id: 42 });
  assert.equal(parseMediaKey('42'), null);
  assert.equal(parseMediaKey('person:42'), null);
  assert.equal(parseMediaKey('movie:-1'), null);
  assert.equal(parseMediaKey('movie:1.5'), null);
});

test('keySelector quotes and strips quotes from the key', () => {
  assert.equal(keySelector('movie:1'), '[data-item="movie:1"]');
  assert.equal(keySelector('movie:1"'), '[data-item="movie:1"]');
});
