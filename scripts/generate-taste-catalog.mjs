#!/usr/bin/env node
// scripts/generate-taste-catalog.mjs
//
// Deterministic Taste v3 fixture catalog + synthetic ratings generator.
// Track A harness only: no app imports, no network, no product behavior.
//
// Usage:
//   node scripts/generate-taste-catalog.mjs            # write fixtures
//   node scripts/generate-taste-catalog.mjs --check    # verify byte-identical fixtures
//   node scripts/generate-taste-catalog.mjs --hash     # print hashes only

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CATALOG_PATH = resolve(ROOT, 'tests/fixtures/taste-catalog.json');
export const RATINGS_PATH = resolve(ROOT, 'tests/fixtures/taste-ratings.synthetic.json');

export const CATALOG_SEED = 0x5eedc0de;
export const RATINGS_SEED = 0x5eedbeef;
export const FIXTURE_NOW_MS = Date.UTC(2026, 11, 30);
export const EXPANDED_GENRES = [
  'action', 'adventure', 'animation', 'anime', 'cartoon', 'comedy', 'crime',
  'documentary', 'drama', 'family', 'fantasy', 'history', 'horror', 'music',
  'mystery', 'romance', 'scifi', 'sitcom', 'thriller', 'war', 'western',
];
const GENRE_IDS = {
  action: 28, adventure: 12, animation: 16, anime: 16, cartoon: 16,
  comedy: 35, crime: 80, documentary: 99, drama: 18, family: 10751,
  fantasy: 14, history: 36, horror: 27, music: 10402, mystery: 9648,
  romance: 10749, scifi: 878, sitcom: 35, thriller: 53, war: 10752, western: 37,
};

export const THEMES = [
  { id: 'orbital', vibe: 'intellectual', keywords: ['space station', 'distress signal', 'orbit', 'alien artifact'], phrase: 'A lone crew chases a strange signal across a failing orbital station' },
  { id: 'heist', vibe: 'dark', keywords: ['heist', 'vault', 'crew', 'double cross'], phrase: 'A careful crew plans a vault job that turns on a double cross' },
  { id: 'grief', vibe: 'intellectual', keywords: ['grief', 'memory', 'family', 'letter'], phrase: 'A family sorts through memory and grief after an unexpected letter' },
  { id: 'coming-of-age', vibe: 'feelgood', keywords: ['coming of age', 'friendship', 'summer', 'first love'], phrase: 'A summer friendship and a first love reshape a small town' },
  { id: 'wilderness', vibe: 'epic', keywords: ['wilderness', 'survival', 'storm', 'river'], phrase: 'A storm traps travelers in the wilderness beyond the river' },
  { id: 'courtroom', vibe: 'dark', keywords: ['courtroom', 'trial', 'witness', 'verdict'], phrase: 'A courtroom trial hinges on a witness who changes a verdict' },
  { id: 'kitchen', vibe: 'light', keywords: ['kitchen', 'restaurant', 'recipe', 'rival'], phrase: 'A restaurant kitchen rivalry grows around one secret recipe' },
  { id: 'cyberpunk', vibe: 'dark', keywords: ['cyberpunk', 'hacker', 'neon', 'megacity'], phrase: 'A hacker uncovers a neon megacity conspiracy in a cyberpunk chase' },
];

const ADJECTIVES = ['Silent', 'Crimson', 'Last', 'Hidden', 'Bright', 'Distant', 'Broken', 'Golden', 'Quiet', 'Wild', 'Electric', 'Frozen'];
const NOUNS = ['Harbor', 'Lantern', 'Signal', 'Garden', 'Machine', 'Archive', 'Bridge', 'Kingdom', 'Orchard', 'Station', 'Letter', 'Horizon'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

function pickGenres(i, themeIdx) {
  const first = EXPANDED_GENRES[i % EXPANDED_GENRES.length];
  let second = EXPANDED_GENRES[(i * 5 + themeIdx * 3 + 1) % EXPANDED_GENRES.length];
  if (second === first) second = EXPANDED_GENRES[(EXPANDED_GENRES.indexOf(first) + 1) % EXPANDED_GENRES.length];
  const third = EXPANDED_GENRES[(i * 11 + themeIdx * 7 + 2) % EXPANDED_GENRES.length];
  return third !== first && third !== second ? [first, second, third] : [first, second];
}

function makeOverview(theme, genres, i) {
  const base = `${theme.phrase}. A ${genres[0]} story shaped by ${genres[1]} and ${theme.keywords[0]}.`;
  if (i % 23 === 0) return '';
  if (i % 11 === 0) {
    const lang = i % 2 === 0 ? 'fr' : 'es';
    const text = lang === 'fr'
      ? `Un recit ${genres[0]} autour de ${theme.keywords[0]} et de ${theme.keywords[1]}.`
      : `Una historia de ${genres[0]} sobre ${theme.keywords[0]} y ${theme.keywords[1]}.`;
    return i % 29 === 0 ? `${text} ${text} ${text} ${text} ${text} ${text}`.slice(0, 660) : text;
  }
  if (i % 29 === 0) {
    const long = `${base} ${Array.from({ length: 8 }, () => base).join(' ')}`;
    return long.slice(0, 680);
  }
  return base;
}

export function generateCatalog(seed = CATALOG_SEED) {
  const rand = mulberry32(seed);
  const items = [];
  for (let i = 0; i < 240; i++) {
    const tmdbType = i % 2 === 0 ? 'movie' : 'tv';
    const id = Math.floor(i / 2) + 1;
    const themeIdx = i % THEMES.length;
    const theme = THEMES[themeIdx];
    const genres = pickGenres(i, themeIdx);
    const eraIdx = i % 3;
    const era = eraIdx === 0 ? 'classic' : eraIdx === 1 ? 'mid' : 'recent';
    const year = era === 'classic' ? 1962 + ((i * 7) % 28) : era === 'mid' ? 1991 + ((i * 11) % 19) : 2011 + ((i * 13) % 15);
    const language = i % 11 === 0 ? (i % 2 === 0 ? 'fr' : 'es') : i % 13 === 0 ? 'ja' : i % 17 === 0 ? 'ko' : 'en';
    const keywords = i % 31 === 0 ? [] : [...theme.keywords, ...genres];
    const overview = makeOverview(theme, genres, i);
    const genreIds = [...new Set(genres.map((g) => GENRE_IDS[g]).filter(Boolean))];
    items.push({
      id,
      title: `${ADJECTIVES[(i * 3) % ADJECTIVES.length]} ${NOUNS[(i * 7) % NOUNS.length]} ${id}`,
      year,
      type: tmdbType === 'tv' ? 'series' : 'movie',
      tmdbType,
      posterPath: null,
      backdropPath: null,
      genreIds,
      genres,
      vibe: [theme.vibe],
      language,
      era,
      voteAverage: round(5.5 + rand() * 3.5, 1),
      voteCount: Math.floor(50 + rand() * 40000),
      popularity: round(1 + rand() * 99, 1),
      overview,
      keywords,
      peopleIds: [1000 + ((i * 17) % 200), 2000 + ((i * 31) % 200)],
      runtimeMin: 85 + Math.floor(rand() * 70),
    });
  }
  return items;
}

const PERSONAS = [
  { name: 'genre-loyal', theme: 'orbital', liked: ['scifi', 'thriller'], disliked: ['comedy', 'romance'] },
  { name: 'eclectic', theme: 'heist', liked: ['crime', 'adventure'], disliked: ['documentary', 'war'] },
  { name: 'era-bound', theme: 'grief', liked: ['drama', 'history'], disliked: ['horror', 'action'] },
  { name: 'family-safe', theme: 'coming-of-age', liked: ['family', 'animation', 'comedy'], disliked: ['horror', 'crime'] },
  { name: 'recency-shift', theme: 'cyberpunk', liked: ['scifi', 'action'], disliked: ['western', 'classic'] },
  { name: 'polarized', theme: 'courtroom', liked: ['mystery', 'thriller'], disliked: ['music', 'romance'] },
];

export function generateRatings(catalog, seed = RATINGS_SEED) {
  const rand = mulberry32(seed);
  const ratings = [];
  const dayMs = 24 * 60 * 60 * 1000;
  for (let p = 0; p < PERSONAS.length; p++) {
    const persona = PERSONAS[p];
    const chosen = [];
    for (let n = 0; n < 36; n++) {
      const idx = (p * 37 + n * 7 + Math.floor(rand() * 5)) % catalog.length;
      const item = catalog[idx];
      if (chosen.some((x) => x.key === `${item.tmdbType}:${item.id}`)) {
        n -= 1;
        continue;
      }
      chosen.push({ item, key: `${item.tmdbType}:${item.id}` });
    }
    for (let n = 0; n < chosen.length; n++) {
      const { item, key } = chosen[n];
      const genreMatch = item.genres.some((g) => persona.liked.includes(g));
      const genreHate = item.genres.some((g) => persona.disliked.includes(g));
      let value;
      if (persona.name === 'polarized') value = genreMatch ? 5 : genreHate ? 1 : 2.5;
      else if (persona.name === 'recency-shift') value = item.era === 'recent' ? 4.5 : item.era === 'mid' ? 3.5 : 2;
      else if (persona.name === 'era-bound') value = item.era === 'classic' ? 4.5 : item.era === 'mid' ? 4 : 2.5;
      else if (persona.name === 'family-safe') value = genreHate ? 1.5 : genreMatch ? 4.5 : 3.5;
      else if (persona.name === 'genre-loyal') value = genreMatch ? 4.5 : genreHate ? 1.5 : 3;
      else value = genreMatch ? 4.5 : genreHate ? 2 : 3.5;
      const jitter = Math.floor(rand() * 3) - 1;
      value = Math.max(0.5, Math.min(5, value + jitter * 0.5));
      const daysAgo = Math.floor(rand() * 365);
      ratings.push({
        key,
        value,
        timestampMs: FIXTURE_NOW_MS - daysAgo * dayMs,
        source: 'in-app',
        persona: persona.name,
      });
    }
  }
  return {
    format: 'moodsift-taste-ratings-fixture',
    formatVersion: 1,
    synthetic: true,
    note: 'Synthetic persona ratings for harness tests only; never real accuracy evidence.',
    generatedAt: new Date(FIXTURE_NOW_MS).toISOString(),
    ratings,
  };
}

export function catalogHash(catalog = generateCatalog()) {
  return createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
}

export function ratingsHash(ratings = generateRatings(generateCatalog())) {
  return createHash('sha256').update(JSON.stringify(ratings)).digest('hex');
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateCatalog(catalog) {
  if (!Array.isArray(catalog)) throw new Error('catalog must be an array');
  if (catalog.length < 240 || catalog.length > 500) throw new Error(`catalog size ${catalog.length} outside 240..500`);
  const keys = new Set();
  const ids = new Set();
  const eras = new Set();
  const genres = new Set();
  for (const item of catalog) {
    if (!isObj(item)) throw new Error('catalog item must be an object');
    if (!Number.isSafeInteger(item.id) || item.id <= 0) throw new Error(`invalid id: ${String(item.id)}`);
    if (typeof item.title !== 'string' || !item.title.trim()) throw new Error(`missing title for id ${item.id}`);
    if (!Number.isInteger(item.year)) throw new Error(`invalid year for ${item.title}`);
    if (item.tmdbType !== 'movie' && item.tmdbType !== 'tv') throw new Error(`invalid tmdbType for ${item.title}`);
    if (item.type !== (item.tmdbType === 'tv' ? 'series' : 'movie')) throw new Error(`type/tmdbType mismatch for ${item.title}`);
    if (!Array.isArray(item.genres) || item.genres.length === 0) throw new Error(`missing genres for ${item.title}`);
    if (!Array.isArray(item.vibe) || item.vibe.length === 0) throw new Error(`missing vibe for ${item.title}`);
    if (!Array.isArray(item.genreIds)) throw new Error(`missing genreIds for ${item.title}`);
    if (typeof item.language !== 'string' || !item.language) throw new Error(`missing language for ${item.title}`);
    if (!['classic', 'mid', 'recent'].includes(item.era)) throw new Error(`invalid era for ${item.title}`);
    if (!Number.isFinite(item.voteAverage) || !Number.isFinite(item.voteCount) || !Number.isFinite(item.popularity)) {
      throw new Error(`non-finite numeric field for ${item.title}`);
    }
    if (typeof item.overview !== 'string') throw new Error(`missing overview string for ${item.title}`);
    if (!Array.isArray(item.keywords)) throw new Error(`missing keywords array for ${item.title}`);
    const key = `${item.tmdbType}:${item.id}`;
    if (keys.has(key)) throw new Error(`duplicate media key: ${key}`);
    keys.add(key);
    ids.add(item.id);
    eras.add(item.era);
    for (const g of item.genres) genres.add(g);
  }
  if (eras.size < 3) throw new Error('catalog must cover all 3 eras');
  const missingGenres = EXPANDED_GENRES.filter((g) => !genres.has(g));
  if (missingGenres.length > 0) throw new Error(`catalog missing genres: ${missingGenres.join(', ')}`);
  const collisions = [...ids].filter((id) => keys.has(`movie:${id}`) && keys.has(`tv:${id}`));
  if (collisions.length === 0) throw new Error('catalog must include movie/TV numeric ID collisions');
  return { count: catalog.length, keys: keys.size, collisions: collisions.length, eras: eras.size, genres: genres.size };
}

export function validateRatings(catalog, ratingsInput, opts = {}) {
  const maxUnmatchedRatio = opts.maxUnmatchedRatio ?? 0.05;
  const ratings = Array.isArray(ratingsInput) ? ratingsInput : ratingsInput?.ratings;
  if (!Array.isArray(ratings)) throw new Error('ratings must be an array or { ratings: [] }');
  const keys = new Set(catalog.map((c) => `${c.tmdbType}:${c.id}`));
  let unmatched = 0;
  for (const r of ratings) {
    if (!isObj(r)) throw new Error('rating must be an object');
    if (typeof r.key !== 'string' || !/^(movie|tv):[1-9]\d*$/.test(r.key)) throw new Error(`invalid rating key: ${String(r.key)}`);
    if (typeof r.value !== 'number' || !Number.isFinite(r.value) || r.value < 0.5 || r.value > 5) {
      throw new Error(`invalid rating value for ${r.key}: ${String(r.value)}`);
    }
    if (!keys.has(r.key)) unmatched += 1;
  }
  const ratio = ratings.length > 0 ? unmatched / ratings.length : 0;
  if (ratio > maxUnmatchedRatio) {
    throw new Error(`unmatched ratings ratio ${ratio.toFixed(3)} exceeds ${maxUnmatchedRatio}`);
  }
  return { count: ratings.length, unmatched, ratio };
}

export function serializeCatalog(catalog = generateCatalog()) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function serializeRatings(ratings = generateRatings(generateCatalog())) {
  return `${JSON.stringify(ratings, null, 2)}\n`;
}

export function writeFixtures() {
  mkdirSync(dirname(CATALOG_PATH), { recursive: true });
  const catalog = generateCatalog();
  const ratings = generateRatings(catalog);
  validateCatalog(catalog);
  validateRatings(catalog, ratings);
  writeFileSync(CATALOG_PATH, serializeCatalog(catalog));
  writeFileSync(RATINGS_PATH, serializeRatings(ratings));
  return { catalogHash: catalogHash(catalog), ratingsHash: ratingsHash(ratings), catalog, ratings };
}

export function checkFixtures() {
  const catalog = generateCatalog();
  const ratings = generateRatings(catalog);
  validateCatalog(catalog);
  validateRatings(catalog, ratings);
  const expectedCatalog = serializeCatalog(catalog);
  const expectedRatings = serializeRatings(ratings);
  const actualCatalog = readFileSync(CATALOG_PATH, 'utf8');
  const actualRatings = readFileSync(RATINGS_PATH, 'utf8');
  if (actualCatalog !== expectedCatalog) throw new Error('taste-catalog.json is not byte-identical to generator output');
  if (actualRatings !== expectedRatings) throw new Error('taste-ratings.synthetic.json is not byte-identical to generator output');
  return { catalogHash: catalogHash(catalog), ratingsHash: ratingsHash(ratings) };
}

function main(argv = process.argv.slice(2)) {
  const args = new Set(argv);
  if (args.has('--check')) {
    const out = checkFixtures();
    console.log(`Fixtures byte-identical. catalog=${out.catalogHash} ratings=${out.ratingsHash}`);
    return;
  }
  const catalog = generateCatalog();
  const ratings = generateRatings(catalog);
  validateCatalog(catalog);
  validateRatings(catalog, ratings);
  if (args.has('--hash')) {
    console.log(`catalog=${catalogHash(catalog)} ratings=${ratingsHash(ratings)}`);
    return;
  }
  writeFixtures();
  console.log(`Wrote ${catalog.length} catalog items and ${ratings.ratings.length} synthetic ratings.`);
  console.log(`catalog=${catalogHash(catalog)} ratings=${ratingsHash(ratings)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
