import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CATALOG_PATH,
  RATINGS_PATH,
  catalogHash,
  generateCatalog,
  generateRatings,
  ratingsHash,
  validateCatalog,
  validateRatings,
} from '../../scripts/generate-taste-catalog.mjs';

test('fixture catalog and ratings regenerate deterministically', () => {
  const catalog = generateCatalog();
  const ratings = generateRatings(catalog);
  assert.equal(catalog.length, 240);
  assert.equal(ratings.ratings.length, 216);
  assert.equal(ratings.synthetic, true);
  assert.equal(catalogHash(generateCatalog()), catalogHash(catalog));
  assert.equal(ratingsHash(generateRatings(catalog)), ratingsHash(ratings));
  assert.deepEqual(JSON.parse(readFileSync(CATALOG_PATH, 'utf8')), catalog);
  assert.deepEqual(JSON.parse(readFileSync(RATINGS_PATH, 'utf8')), ratings);
  const summary = validateCatalog(catalog);
  assert.equal(summary.count, 240);
  assert.ok(summary.collisions > 0);
  assert.equal(summary.eras, 3);
  assert.equal(summary.genres, 21);
  const ratingSummary = validateRatings(catalog, ratings);
  assert.equal(ratingSummary.count, 216);
  assert.equal(ratingSummary.unmatched, 0);
});

test('validator rejects three deliberately broken catalogs', () => {
  const catalog = generateCatalog();

  const duplicate = structuredClone(catalog);
  duplicate[1] = { ...duplicate[1], id: duplicate[0].id, tmdbType: duplicate[0].tmdbType, type: duplicate[0].type };
  assert.throws(() => validateCatalog(duplicate), /duplicate media key/);

  const missingGenre = structuredClone(catalog).map((item) => ({
    ...item,
    genres: item.genres.filter((g: string) => g !== 'western'),
  }));
  assert.throws(() => validateCatalog(missingGenre), /missing genres: western/);

  const invalid = structuredClone(catalog);
  delete invalid[0].title;
  assert.throws(() => validateCatalog(invalid), /missing title/);
});

test('ratings validator rejects invalid values and unmatched-rating ratio above threshold', () => {
  const catalog = generateCatalog();
  const ratings = generateRatings(catalog);
  const badValue = structuredClone(ratings);
  badValue.ratings[0].value = 9;
  assert.throws(() => validateRatings(catalog, badValue), /invalid rating value/);

  const unmatched = structuredClone(ratings);
  for (let i = 0; i < 20; i++) unmatched.ratings[i].key = 'movie:999999';
  assert.throws(() => validateRatings(catalog, unmatched), /unmatched ratings ratio/);
});

test('private data patterns are ignored but golden vectors remain tracked', () => {
  const ignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');
  assert.match(ignore, /^data-private\/$/m);
  assert.match(ignore, /^\*\.ratings\.csv$/m);
  assert.match(ignore, /^taste-vectors\*\.json$/m);
  assert.equal(/^taste-golden-vectors\.json$/m.test(ignore), false);
});
