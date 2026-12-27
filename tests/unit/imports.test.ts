// Unit test (Node `node --test` / Bun `bun test`): the rating importers stay
// provider-aware and lossless.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectImportFormat, parseCsv, parseImdbCsv } from '../../src/lib/imdb.ts';
import { parseLetterboxdCsv } from '../../src/lib/letterboxd.ts';

test('CSV parser handles quotes, doubled quotes and embedded newlines', () => {
  const rows = parseCsv('\uFEFFA,B\n"x, y","he said ""hi"""\n"multi\nline",2\n');
  assert.deepEqual(rows[0], ['A', 'B']);
  assert.deepEqual(rows[1], ['x, y', 'he said "hi"']);
  assert.deepEqual(rows[2], ['multi\nline', '2']);
});

test('format detection reads the header, not the filename', () => {
  assert.equal(detectImportFormat('Const,Title,Your Rating\ntt1234567,Heat,9'), 'imdb');
  assert.equal(detectImportFormat('Name,Year,Rating\nHeat,1995,4.5'), 'letterboxd');
  assert.equal(detectImportFormat('Title,Score\nHeat,9'), null);
});

test('IMDb: 1–10 becomes 0.5–5 stars, originals preserved, bad rows counted', () => {
  const csv = [
    'Const,Title,Year,Title Type,Your Rating',
    'tt0113277,Heat,1995,movie,9',
    'tt0944947,Game of Thrones,2011,TV Series,8',
    'tt0000001,Short Thing,1920,short,5',
    'tt0000002,Virtual Thing,2020,video game,7',
    'ttBAD,Typo,2000,movie,5',
    'tt0000003,Out of Range,2000,movie,11',
  ].join('\n');
  const { rows, skipped } = parseImdbCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows.find((r) => r.imdbId === 'tt0113277')?.stars, 4.5);
  assert.equal(rows.find((r) => r.imdbId === 'tt0944947')?.tv, true);
  assert.deepEqual(skipped, { unsupportedType: 1, invalidRating: 1, invalidId: 1 });
});

test('IMDb: later duplicate row wins, so re-importing is idempotent', () => {
  const csv = 'Const,Title,Year,Title Type,Your Rating\ntt0113277,Heat,1995,movie,3\ntt0113277,Heat,1995,movie,10';
  const { rows } = parseImdbCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.rawRating, 10);
  assert.equal(rows[0]!.stars, 5);
});

test('Letterboxd keeps half-star precision and skips unrated rows', () => {
  const csv = 'Name,Year,Rating\n"Amélie",2001,4.5\n"Unrated",2020,\n"Zero",1999,0\n"Too High",2021,9';
  const rows = parseLetterboxdCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { title: 'Amélie', year: 2001, rating: 5, stars: 4.5 });
  assert.deepEqual(rows[1], { title: 'Too High', year: 2021, rating: 5, stars: 5 });
});

test('Letterboxd without Name/Rating headers yields no rows', () => {
  assert.deepEqual(parseLetterboxdCsv('Title,Year,Score\nHeat,1995,4'), []);
  assert.deepEqual(parseLetterboxdCsv('Name,Year'), []);
});

test('Letterboxd strips UTF-8 BOM, supports quoted multiline titles, and ignores Infinity ratings', () => {
  const csv = '\uFEFFName,Year,Rating\n"Line 1\nLine 2, The",2022,3.5\n"Bad",2020,Infinity\n';
  const rows = parseLetterboxdCsv(csv);
  assert.deepEqual(rows, [{ title: 'Line 1\nLine 2, The', year: 2022, rating: 4, stars: 3.5 }]);
});
