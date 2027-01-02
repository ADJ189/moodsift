#!/usr/bin/env node
/**
 * scripts/prepare-movielens-eval.mjs — Offline MovieLens → Moodsift eval adapter.
 *
 * Converts locally downloaded MovieLens `ratings.csv` + `links.csv` (+ optional
 * `movies.csv` and/or TMDB metadata JSON) into the `{ catalog, ratings }` JSON
 * format expected by `scripts/taste-eval.mjs --mode=dataset`.
 *
 * Invariants:
 *   - Uses composite `movie:<tmdbId>` keys exclusively (never bare numeric IDs).
 *   - Preserves half-star ratings (0.5–5.0) and millisecond timestamps.
 *   - Filters to users with >= `minRatings` (default 30) matched TMDB titles.
 *   - Zero network calls, zero app runtime imports; Node 26 strip-only safe.
 *
 * Usage:
 *   node scripts/prepare-movielens-eval.mjs \
 *     --ratings=data-private/ml-latest-small/ratings.csv \
 *     --links=data-private/ml-latest-small/links.csv \
 *     [--movies=data-private/ml-latest-small/movies.csv] \
 *     [--tmdb-meta=data-private/tmdb-meta.json] \
 *     [--min-ratings=30] [--max-users=20] \
 *     --out-catalog=data-private/ml-catalog.json \
 *     --out-ratings=data-private/ml-ratings.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCsv } from '../src/lib/imdb.ts';

const ML_GENRE_MAP = {
  action: 'action',
  adventure: 'adventure',
  animation: 'animation',
  children: 'family',
  comedy: 'comedy',
  crime: 'crime',
  documentary: 'documentary',
  drama: 'drama',
  fantasy: 'fantasy',
  'film-noir': 'mystery',
  horror: 'horror',
  imax: 'action',
  musical: 'music',
  mystery: 'mystery',
  romance: 'romance',
  'sci-fi': 'scifi',
  thriller: 'thriller',
  war: 'war',
  western: 'western',
};

function eraFromYear(year) {
  if (!Number.isFinite(year) || year <= 0) return 'mid';
  if (year < 2000) return 'classic';
  if (year < 2016) return 'mid';
  return 'recent';
}

function parseTitleAndYear(rawTitle, movieId) {
  const clean = String(rawTitle ?? '').trim();
  const match = /\((\d{4})\)$/.exec(clean);
  if (match && match.index > 0 && /\s/.test(clean[match.index - 1])) {
    return {
      title: clean.slice(0, match.index).trim() || `Movie ${movieId}`,
      year: Number.parseInt(match[1], 10),
    };
  }
  return { title: clean || `Movie ${movieId}`, year: 2000 };
}

function rowsToObjects(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0 || (row.length === 1 && !row[0].trim())) continue;
    const obj = {};
    for (let c = 0; c < header.length; c++) obj[header[c]] = (row[c] ?? '').trim();
    out.push(obj);
  }
  return out;
}

/** Pure converter: CSV strings (+ optional TMDB enrichment map keyed by `movie:<tmdbId>`)
 * -> `{ catalog, ratings, stats }`. */
export function prepareMovieLensDataset({
  ratingsCsv,
  linksCsv,
  moviesCsv = '',
  tmdbMetaByKey = {},
  minRatings = 30,
  maxUsers = 20,
}) {
  const linkRows = rowsToObjects(linksCsv);
  const mlToTmdb = new Map();
  for (const row of linkRows) {
    const mlId = row.movieid;
    const tmdbId = Number.parseInt(row.tmdbid, 10);
    if (mlId && Number.isSafeInteger(tmdbId) && tmdbId > 0) {
      mlToTmdb.set(mlId, tmdbId);
    }
  }

  const movieInfo = new Map();
  if (moviesCsv) {
    for (const row of rowsToObjects(moviesCsv)) {
      const { title, year } = parseTitleAndYear(row.title, row.movieid);
      const genres = String(row.genres ?? '')
        .split('|')
        .map((g) => ML_GENRE_MAP[g.trim().toLowerCase()])
        .filter(Boolean);
      movieInfo.set(row.movieid, {
        title,
        year,
        genres: genres.length > 0 ? [...new Set(genres)] : ['drama'],
      });
    }
  }

  const byUser = new Map();
  for (const row of rowsToObjects(ratingsCsv)) {
    const userId = row.userid;
    const tmdbId = mlToTmdb.get(row.movieid);
    if (!userId || !tmdbId) continue;
    const rawRating = Number.parseFloat(row.rating);
    if (!Number.isFinite(rawRating)) continue;
    const value = Math.max(0.5, Math.min(5, Math.round(rawRating * 2) / 2));
    const tsSec = Number.parseInt(row.timestamp, 10);
    const timestampMs = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : undefined;
    if (!byUser.has(userId)) byUser.set(userId, []);
    byUser.get(userId).push({
      movieId: row.movieid,
      tmdbId,
      key: `movie:${tmdbId}`,
      value,
      timestampMs,
    });
  }

  const eligibleUsers = [...byUser.entries()]
    .filter(([, rs]) => rs.length >= minRatings)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, Math.max(1, maxUsers));

  const catalogMap = new Map();
  const ratings = [];
  for (const [userId, rs] of eligibleUsers) {
    // Sort chronologically when timestamps exist; deduplicate per user keeping latest.
    const sorted = [...rs].sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0));
    const latestByKey = new Map();
    for (const r of sorted) latestByKey.set(r.key, r);
    for (const r of latestByKey.values()) {
      const signal = {
        key: r.key,
        value: r.value,
        source: 'in-app',
        persona: `ml-user-${userId}`,
      };
      if (r.timestampMs !== undefined) signal.timestampMs = r.timestampMs;
      ratings.push(signal);

      if (!catalogMap.has(r.key)) {
        const info = movieInfo.get(r.movieId);
        const enriched = tmdbMetaByKey[r.key] ?? {};
        const year = Number.isFinite(enriched.year) ? enriched.year : (info?.year ?? 2000);
        const genres = Array.isArray(enriched.genres) && enriched.genres.length > 0
          ? enriched.genres
          : (info?.genres ?? ['drama']);
        catalogMap.set(r.key, {
          id: r.tmdbId,
          title: typeof enriched.title === 'string' && enriched.title.trim()
            ? enriched.title.trim()
            : (info?.title ?? `Movie ${r.tmdbId}`),
          year,
          type: 'movie',
          tmdbType: 'movie',
          posterPath: enriched.posterPath ?? null,
          backdropPath: enriched.backdropPath ?? null,
          genreIds: Array.isArray(enriched.genreIds) ? enriched.genreIds : [],
          genres,
          vibe: Array.isArray(enriched.vibe) ? enriched.vibe : [],
          language: typeof enriched.language === 'string' ? enriched.language : 'en',
          era: eraFromYear(year),
          voteAverage: Number.isFinite(enriched.voteAverage) ? enriched.voteAverage : 6.8,
          voteCount: Number.isFinite(enriched.voteCount) ? enriched.voteCount : 500,
          popularity: Number.isFinite(enriched.popularity) ? enriched.popularity : 20,
          overview: typeof enriched.overview === 'string' ? enriched.overview : '',
          ...(Array.isArray(enriched.keywords) ? { keywords: enriched.keywords } : {}),
          ...(Array.isArray(enriched.directorIds) ? { directorIds: enriched.directorIds } : {}),
          ...(Array.isArray(enriched.actorIds) ? { actorIds: enriched.actorIds } : {}),
          ...(Number.isFinite(enriched.runtimeMin) ? { runtimeMin: enriched.runtimeMin } : {}),
        });
      }
    }
  }

  return {
    catalog: [...catalogMap.values()],
    ratings: {
      format: 'moodsift-movielens-ratings',
      synthetic: false,
      ratings,
    },
    stats: {
      totalUsersSeen: byUser.size,
      eligibleUsers: eligibleUsers.length,
      catalogSize: catalogMap.size,
      ratingCount: ratings.length,
      minRatings,
    },
  };
}

function parseArgs(argv) {
  const args = {};
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq === -1) args[raw.slice(2)] = 'true';
    else args[raw.slice(2, eq)] = raw.slice(eq + 1);
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ratings || !args.links || !args['out-catalog'] || !args['out-ratings']) {
    console.error('Usage: node scripts/prepare-movielens-eval.mjs --ratings=... --links=... --out-catalog=... --out-ratings=... [--movies=...] [--tmdb-meta=...] [--min-ratings=30] [--max-users=20]');
    process.exit(1);
  }
  const ratingsCsv = readFileSync(resolve(args.ratings), 'utf8');
  const linksCsv = readFileSync(resolve(args.links), 'utf8');
  const moviesCsv = args.movies ? readFileSync(resolve(args.movies), 'utf8') : '';
  const tmdbMetaByKey = args['tmdb-meta'] ? JSON.parse(readFileSync(resolve(args['tmdb-meta']), 'utf8')) : {};
  const minRatings = Math.max(4, Number.parseInt(args['min-ratings'] ?? '30', 10) || 30);
  const maxUsers = Math.max(1, Number.parseInt(args['max-users'] ?? '20', 10) || 20);
  const result = prepareMovieLensDataset({ ratingsCsv, linksCsv, moviesCsv, tmdbMetaByKey, minRatings, maxUsers });

  mkdirSync(dirname(resolve(args['out-catalog'])), { recursive: true });
  mkdirSync(dirname(resolve(args['out-ratings'])), { recursive: true });
  writeFileSync(resolve(args['out-catalog']), `${JSON.stringify(result.catalog, null, 2)}\n`);
  writeFileSync(resolve(args['out-ratings']), `${JSON.stringify(result.ratings, null, 2)}\n`);
  console.log(`[MovieLens] Wrote ${result.stats.catalogSize} titles and ${result.stats.ratingCount} ratings across ${result.stats.eligibleUsers} users (min ${minRatings}).`);
}
