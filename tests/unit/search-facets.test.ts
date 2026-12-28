// Unit tests for IMDb-style structured search tokens (director, cast, genre, year range, rating, votes, sort).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNaturalQuery } from '../../src/lib/query-parser.ts';

test('parseNaturalQuery extracts IMDb-style director, cast, genres, year range, rating, votes, lang, and sort', () => {
  const parsed = parseNaturalQuery(
    'director:"Denis Villeneuve" genre:scifi,thriller -genre:horror year:2010-2024 rating>=7.5 votes>=1000 runtime<=160 lang:en type:movie sort:rating'
  );
  assert.equal(parsed.director, 'Denis Villeneuve');
  assert.deepEqual(parsed.includeGenres, ['scifi', 'thriller']);
  assert.deepEqual(parsed.excludeGenres, ['horror']);
  assert.equal(parsed.yearFrom, 2010);
  assert.equal(parsed.yearTo, 2024);
  assert.equal(parsed.minRating, 7.5);
  assert.equal(parsed.minVotes, 1000);
  assert.equal(parsed.maxRuntimeMin, 160);
  assert.equal(parsed.language, 'en');
  assert.equal(parsed.format, 'movie');
  assert.equal(parsed.sort, 'rating');
  assert.equal(parsed.text, '');
});

test('parseNaturalQuery supports bare dir/actor tokens alongside free-text title queries', () => {
  const parsed = parseNaturalQuery('dir:nolan actor:"Cillian Murphy" Oppenheimer');
  assert.equal(parsed.director, 'nolan');
  assert.equal(parsed.cast, 'Cillian Murphy');
  assert.equal(parsed.text, 'Oppenheimer');
});
