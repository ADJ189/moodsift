#!/usr/bin/env node
/**
 * scripts/taste-eval.mjs — Multi-engine Taste evaluation harness (v1 / v2 / v3).
 *
 * Usage:
 *   node scripts/taste-eval.mjs --mode=personas   # default: 6 synthetic personas × 5 seeds (zero network)
 *   node scripts/taste-eval.mjs --mode=dataset --ratings=<file> --catalog=<file> [--vectors=<file>]
 *
 * Zero external npm dependencies; Node 26 native strip-only safe.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseLetterboxdCsv } from '../src/lib/letterboxd.ts';
import { RecommendationEngine } from '../src/lib/engine.ts';
import { keyOf } from '../src/lib/media-key.ts';
import {
  blendV3Score,
  buildProfileVector,
  calibrateMatchV3,
  computeAdaptiveBlendWeight,
  cosineBatchTs,
  EMBEDDING_MODEL,
  mmrSelectTs,
  multiInterestMaxSimTs,
  rankNormBatchTs,
  rocchioCentroidTs,
  zscoreBatchTs,
} from '../src/lib/taste/embeddings.ts';
import { evaluateHoldoutWith, intraListDiversity, pairwiseAccuracy } from '../src/lib/taste/eval.ts';
import { rankCandidatesV2 } from '../src/lib/taste/reference-v2.ts';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const eq = a.indexOf('=');
    return eq === -1 ? [a, 'true'] : [a.slice(0, eq), a.slice(eq + 1)];
  })
);
const mode = args.get('--mode') ?? 'personas';
const DIMS = EMBEDDING_MODEL.dims;
const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_LIFE_MS = 180 * DAY_MS;
const NOW = Date.UTC(2026, 11, 30);

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randn(rng) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-7, rng()))) * Math.cos(2 * Math.PI * rng());
}
function normalize(vec) {
  let s = 0;
  for (let i = 0; i < vec.length; i++) s += vec[i] * vec[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / n;
  return out;
}

function runPsychV3(catalog, vectorsByKey, train, quiz, opts = {}) {
  const v2 = rankCandidatesV2(catalog, {
    quiz: { ...quiz, era: 'any' },
    ratings: train,
    nowMs: NOW,
    sliceSize: catalog.length,
    explorationCount: 0,
    disableMmr: opts.disableMmr,
  });
  if (v2.length === 0) return [];
  const trainVecs = [];
  const posW = [];
  const negW = [];
  const likedVecs = [];
  const likedW = [];
  for (const r of train) {
    const v = vectorsByKey.get(r.key);
    if (!v) continue;
    const ageMs = Math.max(0, NOW - (r.timestampMs ?? NOW));
    const decay = opts.noDecay ? 1 : Math.pow(0.5, ageMs / HALF_LIFE_MS);
    const p = r.value >= 3.5 ? ((r.value - 2.5) / 2.5) * decay : 0;
    const n = r.value <= 2.5 && opts.negScale !== 0 ? ((3.0 - r.value) / 2.0) * decay : 0;
    trainVecs.push(v);
    posW.push(p);
    negW.push(n);
    if (p > 0) {
      likedVecs.push(v);
      likedW.push(p);
    }
  }
  if (likedVecs.length === 0) return v2.map((x) => ({ key: x.key, matchPct: x.matchPct }));

  const tMat = new Float64Array(trainVecs.length * DIMS);
  for (let i = 0; i < trainVecs.length; i++) tMat.set(trainVecs[i], i * DIMS);
  const centroid = rocchioCentroidTs(
    trainVecs.length, DIMS, tMat, Float64Array.from(posW), Float64Array.from(negW), opts.negScale ?? 0.45
  );
  const cMat = new Float64Array(v2.length * DIMS);
  for (let i = 0; i < v2.length; i++) {
    const v = vectorsByKey.get(v2[i].key);
    if (v) cMat.set(v, i * DIMS);
  }
  const cSims = cosineBatchTs(v2.length, DIMS, cMat, centroid);
  const lMat = new Float64Array(likedVecs.length * DIMS);
  for (let i = 0; i < likedVecs.length; i++) lMat.set(likedVecs[i], i * DIMS);
  const lSims = multiInterestMaxSimTs(v2.length, likedVecs.length, DIMS, cMat, lMat, Float64Array.from(likedW), 3);

  const combined = new Float64Array(v2.length);
  for (let i = 0; i < v2.length; i++) {
    combined[i] = opts.noMulti ? cSims[i] : 0.65 * cSims[i] + 0.35 * lSims[i];
  }

  const genresByKey = new Map(catalog.map((c) => [keyOf(c), c.genres]));
  const weight = opts.adaptive ? computeAdaptiveBlendWeight(train, genresByKey) : (opts.weight ?? 0.35);
  const norm = opts.norm ?? 'zscore';
  const v2Raw = Float64Array.from(v2.map((x) => x.rawScore));
  const v2N = norm === 'rank' ? rankNormBatchTs(v2Raw) : norm === 'zscore' ? zscoreBatchTs(v2Raw) : v2Raw;
  const sN = norm === 'rank' ? rankNormBatchTs(combined) : norm === 'zscore' ? zscoreBatchTs(combined) : combined;
  const scores = new Float64Array(v2.length);
  for (let i = 0; i < v2.length; i++) {
    scores[i] = vectorsByKey.has(v2[i].key) ? blendV3Score(v2N[i], sN[i], weight, norm !== 'zscore') : v2N[i];
  }

  const order = opts.disableMmr
    ? Array.from({ length: v2.length }, (_, i) => i).sort((a, b) => scores[b] - scores[a])
    : [...mmrSelectTs(v2.length, DIMS, scores, cMat, 0.85, v2.length)];
  return order.map((idx) => ({
    key: v2[idx].key,
    matchPct: calibrateMatchV3(scores[idx], norm),
  }));
}

function buildSyntheticFixture() {
  const THEMES = ['slow-burn-heist', 'found-family', 'winter-dread', 'workplace-satire', 'time-loop', 'cozy-mystery', 'courtroom-tension', 'cosmic-awe'];
  const GENRES = ['scifi', 'thriller', 'crime', 'drama', 'comedy', 'romance', 'horror', 'mystery', 'documentary', 'animation', 'family', 'fantasy'];
  const V1_MAP = { scifi: 'scifi', thriller: 'thriller', crime: 'thriller', drama: 'drama', comedy: 'comedy', romance: 'drama', horror: 'horror', mystery: 'thriller', documentary: 'drama', animation: 'cartoon', family: 'cartoon', fantasy: 'adventure' };
  const ERAS = ['classic', 'mid', 'recent'];
  const rng = makeRng(20261230);
  const baseVec = normalize(Float32Array.from({ length: DIMS }, () => randn(rng)));
  const themeVecs = Object.fromEntries(THEMES.map((t) => [t, normalize(Float32Array.from({ length: DIMS }, () => randn(rng)))]));
  const genreVecs = Object.fromEntries(GENRES.map((g) => [g, normalize(Float32Array.from({ length: DIMS }, () => randn(rng)))]));
  const catalog = [];
  const vectorsByKey = new Map();
  const metaByKey = new Map();
  for (let i = 0; i < 240; i++) {
    const g1 = GENRES[i % GENRES.length];
    const g2 = GENRES[(i * 5 + 3) % GENRES.length];
    const genres = g1 === g2 ? [g1] : [g1, g2];
    const theme = THEMES[(i * 3 + Math.floor(i / 12)) % THEMES.length];
    const era = ERAS[i % 3];
    const year = era === 'classic' ? 1975 + (i % 24) : era === 'mid' ? 2000 + (i % 15) : 2016 + (i % 10);
    const tmdbType = i % 5 === 0 ? 'tv' : 'movie';
    let id = 100 + (i % 200);
    if (catalog.some((c) => keyOf(c) === `${tmdbType}:${id}`)) id = 1000 + i;
    const voteAverage = Math.max(4.5, Math.min(9.4, 6.9 + randn(rng) * 1.1));
    const item = {
      id,
      title: `Synth ${id}`,
      year,
      type: tmdbType === 'tv' ? 'series' : 'movie',
      tmdbType,
      posterPath: null,
      backdropPath: null,
      genreIds: [],
      genres,
      v1Genres: [...new Set(genres.map((g) => V1_MAP[g]))],
      vibe: genres.includes('horror') || genres.includes('thriller') ? ['dark'] : genres.includes('comedy') || genres.includes('family') ? ['light', 'feelgood'] : ['intellectual'],
      language: i % 8 === 0 ? 'fr' : 'en',
      era,
      voteAverage: Number(voteAverage.toFixed(1)),
      voteCount: Math.round(120 + rng() * 6000),
      popularity: Math.round(15 + rng() * 180),
      overview: `${genres.join(' ')} story about ${theme.replaceAll('-', ' ')}.`,
      keywords: [theme],
    };
    const raw = new Float32Array(DIMS);
    for (let d = 0; d < DIMS; d++) raw[d] = baseVec[d] * 0.48 + themeVecs[theme][d] * 0.62 + genreVecs[g1][d] * 0.28 + randn(rng) * 0.032;
    const k = keyOf(item);
    catalog.push(item);
    vectorsByKey.set(k, normalize(raw));
    metaByKey.set(k, { theme, genres, era, voteAverage });
  }
  return { catalog, vectorsByKey, metaByKey };
}

function runPersonas() {
  const { catalog, vectorsByKey, metaByKey } = buildSyntheticFixture();
  const toV1 = (c) => ({ ...c, genres: c.v1Genres });
  const byKeyV1 = new Map(catalog.map((c) => [keyOf(c), toV1(c)]));
  const personas = [
    { name: 'genre-loyal', quiz: { mood: 'scifi', era: 'any' }, score: (m) => 3 + (m.genres.includes('scifi') ? 1.6 : 0) + (m.genres.includes('thriller') ? 1.1 : 0) - (m.genres.includes('horror') || m.genres.includes('comedy') ? 1.6 : 0) + (m.voteAverage - 6.8) * 0.35 },
    { name: 'theme-subtle', quiz: { era: 'any' }, score: (m) => 2.8 + (m.theme === 'slow-burn-heist' || m.theme === 'time-loop' ? 2.1 : 0) + (m.theme === 'cosmic-awe' ? 1.2 : 0) - (m.theme === 'winter-dread' || m.theme === 'courtroom-tension' ? 1.9 : 0) },
    { name: 'era-bound-classic', quiz: { era: 'classic' }, score: (m) => 2.6 + (m.era === 'classic' ? 1.6 : -1.4) + (m.genres.includes('crime') || m.genres.includes('mystery') || m.genres.includes('drama') ? 0.9 : 0) },
    { name: 'family-safe', quiz: { company: 'family', era: 'any' }, score: (m) => 2.9 + (m.genres.includes('family') || m.genres.includes('animation') ? 1.8 : 0) + (m.theme === 'found-family' ? 0.9 : 0) - (m.genres.includes('horror') || m.genres.includes('crime') ? 2.2 : 0) },
    { name: 'recency-shift', quiz: { era: 'any' }, score: (m, age) => age > 180 ? 2.8 + (m.genres.includes('horror') || m.genres.includes('thriller') ? 1.8 : 0) - (m.genres.includes('romance') || m.genres.includes('documentary') ? 1.5 : 0) : 2.8 + (m.theme === 'cozy-mystery' || m.genres.includes('documentary') || m.genres.includes('romance') ? 1.9 : 0) - (m.genres.includes('horror') || m.genres.includes('thriller') ? 1.8 : 0) },
    { name: 'polarized-critic', quiz: { mood: 'thriller', era: 'any' }, score: (m) => 2.9 + (m.theme === 'slow-burn-heist' || m.theme === 'cosmic-awe' ? 1.7 : 0) - (m.theme === 'winter-dread' ? 1.9 : 0) + (m.voteAverage >= 7.6 ? 0.9 : m.voteAverage <= 6.2 ? -1 : 0) },
  ];
  const engines = {
    'v1-fixed': (p, tr) => {
      const eng = new RecommendationEngine();
      eng.processQuiz({ ...p.quiz, era: 'any' });
      for (const r of tr) { const it = byKeyV1.get(r.key); if (it) eng.processResultRating(it, r.value); }
      return eng.getResults(catalog.map(toV1), {}).map((x) => ({ key: keyOf(x), matchPct: x.matchPct }));
    },
    'v2-fixed': (p, tr) => rankCandidatesV2(catalog, { quiz: { ...p.quiz, era: 'any' }, ratings: tr, nowMs: NOW, sliceSize: catalog.length, explorationCount: 0 }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
    'v3-pure': (_p, tr) => {
      const liked = tr.filter((r) => r.value >= 4).map((r) => ({ key: r.key, title: '', rating: r.value, vector: vectorsByKey.get(r.key) }));
      const prof = buildProfileVector(liked, DIMS);
      const items = catalog.filter((c) => !tr.some((t) => t.key === keyOf(c)));
      if (!prof) return items.map((c) => ({ key: keyOf(c), matchPct: 50 }));
      const mat = new Float64Array(items.length * DIMS);
      for (let i = 0; i < items.length; i++) mat.set(vectorsByKey.get(keyOf(items[i])), i * DIMS);
      const sims = cosineBatchTs(items.length, DIMS, mat, prof);
      const zs = zscoreBatchTs(sims);
      return items.map((c, i) => ({ key: keyOf(c), score: sims[i], matchPct: calibrateMatchV3(zs[i], 'zscore') })).sort((a, b) => b.score - a.score);
    },
    'v3-adaptive-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: true, norm: 'zscore' }),
    'v3-adaptive-rank': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: true, norm: 'rank' }),
    'v3-fixed-0.40-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: false, weight: 0.4, norm: 'zscore' }),
  };

  const seeds = [101, 202, 303, 404, 505];
  const stats = Object.fromEntries(Object.keys(engines).map((k) => [k, { ndcg: 0, p10: 0, mae: 0, pair: 0, ild: 0, n: 0 }]));

  for (const persona of personas) {
    for (const seed of seeds) {
      const prng = makeRng(seed + persona.name.length * 97);
      const ratings = [...catalog]
        .sort(() => prng() - 0.5)
        .slice(0, 60)
        .map((item, idx) => {
          const age = idx < 36 ? 200 + Math.round(prng() * 360) : 1 + Math.round(prng() * 140);
          const v = Math.round(Math.max(1, Math.min(5, persona.score(metaByKey.get(keyOf(item)), age) + randn(prng) * 0.25)) * 2) / 2;
          return { key: keyOf(item), value: v, timestampMs: NOW - age * DAY_MS, source: 'in-app' };
        })
        .sort((a, b) => a.timestampMs - b.timestampMs);

      const truth = new Map(ratings.slice(45).map((r) => [r.key, r.value]));
      for (const [name, fn] of Object.entries(engines)) {
        const m = evaluateHoldoutWith(ratings, 10, (train) => fn(persona, train), 'temporal');
        const fullOrder = fn(persona, ratings.slice(0, 45));
        stats[name].ndcg += m.ndcgAtK;
        stats[name].p10 += m.precisionAtK;
        stats[name].mae += m.mae;
        stats[name].pair += pairwiseAccuracy(fullOrder.map((x) => x.key), truth);
        stats[name].ild += intraListDiversity(fullOrder.slice(0, 10).map((x) => x.key), vectorsByKey);
        stats[name].n += 1;
      }
    }
  }

  // Determinism check on fixed seed
  const detRatings = catalog.slice(0, 40).map((c, i) => ({ key: keyOf(c), value: i % 2 === 0 ? 5 : 2, source: 'in-app' }));
  const r1 = runPsychV3(catalog, vectorsByKey, detRatings, { era: 'any' }, { adaptive: true }).slice(0, 10).map((x) => x.key);
  const r2 = runPsychV3(catalog, vectorsByKey, detRatings, { era: 'any' }, { adaptive: true }).slice(0, 10).map((x) => x.key);
  const deterministic = JSON.stringify(r1) === JSON.stringify(r2);

  console.log('Taste Multi-Engine Synthetic Benchmark (6 personas × 5 seeds, temporal 75/25 holdout)');
  console.log('Engine            | PairAcc | H-NDCG@10 | H-P@10 | MAE   | ILD');
  console.log('------------------|---------|-----------|--------|-------|------');
  for (const [name, s] of Object.entries(stats)) {
    const n = s.n;
    console.log(`${name.padEnd(17)} | ${((s.pair / n) * 100).toFixed(1).padStart(5)}% | ${(s.ndcg / n).toFixed(3).padStart(9)} | ${(s.p10 / n).toFixed(3).padStart(6)} | ${(s.mae / n).toFixed(3)} | ${(s.ild / n).toFixed(3)}`);
  }
  const cacheKb1k = ((1000 * DIMS * 4) / 1024).toFixed(0);
  console.log(`\nDeterminism: ${deterministic ? 'PASS' : 'FAIL'} | Projected cache / 1,000 titles (${DIMS}-d f32): ~${cacheKb1k} KB`);
  if (!deterministic) process.exit(1);

  const v2Ndcg = stats['v2-fixed'].ndcg / stats['v2-fixed'].n;
  const v3Ndcg = stats['v3-adaptive-z'].ndcg / stats['v3-adaptive-z'].n;
  const v2P10 = stats['v2-fixed'].p10 / stats['v2-fixed'].n;
  const v3P10 = stats['v3-adaptive-z'].p10 / stats['v3-adaptive-z'].n;
  const delta = v3Ndcg - v2Ndcg;
  console.log(`Promotion gate check (v3-adaptive-z vs v2-fixed): ΔNDCG@10=${delta >= 0 ? '+' : ''}${delta.toFixed(3)}, ΔP@10=${(v3P10 - v2P10).toFixed(3)}`);
}

function normalizeTitle(title) {
  return String(title ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function loadDatasetRatings(ratingsPath, rawRatings, catalog) {
  if (ratingsPath.endsWith('.csv')) {
    const byTitleYear = new Map();
    const byTitleUnique = new Map();
    for (const item of catalog) {
      const t = normalizeTitle(item.title);
      if (!t) continue;
      const k = keyOf(item);
      if (item.year > 0 && !byTitleYear.has(`${t}|${item.year}`)) byTitleYear.set(`${t}|${item.year}`, k);
      if (!byTitleUnique.has(t)) byTitleUnique.set(t, k);
      else if (byTitleUnique.get(t) !== k) byTitleUnique.set(t, null);
    }
    return parseLetterboxdCsv(rawRatings).map((r) => {
      const t = normalizeTitle(r.title);
      const resolved =
        (r.year > 0 ? byTitleYear.get(`${t}|${r.year}`) : undefined) ??
        byTitleUnique.get(t) ??
        `title:${r.title}:${r.year}`;
      return { key: resolved, value: r.stars, source: 'letterboxd' };
    });
  }

  const parsed = JSON.parse(rawRatings);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object' && parsed.profile && Array.isArray(parsed.profile.history)) {
    const out = [];
    for (const h of parsed.profile.history) {
      if (!h || typeof h !== 'object') continue;
      if (typeof h.id !== 'number' || (h.tmdbType !== 'movie' && h.tmdbType !== 'tv')) continue;
      const value = typeof h.stars === 'number' && Number.isFinite(h.stars) ? h.stars : h.rating;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const source = h.source === 'import'
        ? (h.provider === 'imdb-csv' ? 'imdb' : 'letterboxd')
        : 'in-app';
      const signal = { key: keyOf({ id: h.id, tmdbType: h.tmdbType }), value, source };
      if (typeof h.ratedAt === 'number' && Number.isFinite(h.ratedAt)) signal.timestampMs = h.ratedAt;
      out.push(signal);
    }
    return out;
  }

  console.error('Unsupported ratings JSON format. Expected a rating-signal array or a Moodsift taste-memory backup object.');
  process.exit(1);
}

function runDataset() {
  const ratingsPath = args.get('--ratings');
  const catalogPath = args.get('--catalog');
  const vectorsPath = args.get('--vectors');
  if (!ratingsPath || !catalogPath) {
    console.error('Usage: node scripts/taste-eval.mjs --mode=dataset --ratings=<csv|json> --catalog=<json> [--vectors=<json>]');
    process.exit(1);
  }
  const rawRatings = readFileSync(resolve(ratingsPath), 'utf8');
  const catalog = JSON.parse(readFileSync(resolve(catalogPath), 'utf8'));
  const ratings = loadDatasetRatings(ratingsPath, rawRatings, catalog);

  const strategy = ratings.every((r) => typeof r.timestampMs === 'number' && Number.isFinite(r.timestampMs))
    ? 'temporal'
    : 'stride';
  const catalogKeys = new Set(catalog.map((c) => keyOf(c)));
  const matchedRatings = ratings.filter((r) => catalogKeys.has(r.key));

  if (matchedRatings.length < 4) {
    console.log(`Loaded ${catalog.length} catalog titles and ${ratings.length} ratings (${matchedRatings.length} matched catalog keys).`);
    console.log('At least 4 ratings matching catalog media keys (`movie:<id>` / `tv:<id>`) are required for holdout metrics.');
    return;
  }

  let vectorsByKey = null;
  if (vectorsPath) {
    const rawVecs = JSON.parse(readFileSync(resolve(vectorsPath), 'utf8'));
    vectorsByKey = new Map(
      Object.entries(rawVecs).map(([k, arr]) => [k, Float32Array.from(arr)])
    );
  }

  const splitIdx = Math.max(1, Math.min(matchedRatings.length - 1, Math.floor(matchedRatings.length * 0.75)));
  const ordered = strategy === 'temporal'
    ? [...matchedRatings].sort((a, b) => a.timestampMs - b.timestampMs)
    : [...matchedRatings];
  const trainSlice = strategy === 'temporal' ? ordered.slice(0, splitIdx) : matchedRatings.filter((_, i) => i % 4 !== 3);
  const holdoutSlice = strategy === 'temporal' ? ordered.slice(splitIdx) : matchedRatings.filter((_, i) => i % 4 === 3);
  const truth = new Map(holdoutSlice.map((r) => [r.key, r.value]));

  const runners = {
    'v2-fixed': (tr) =>
      rankCandidatesV2(catalog, {
        quiz: { era: 'any' },
        ratings: tr,
        nowMs: NOW,
        sliceSize: catalog.length,
        explorationCount: 0,
      }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
  };
  if (vectorsByKey && vectorsByKey.size > 0) {
    runners['v3-adaptive-z'] = (tr) => runPsychV3(catalog, vectorsByKey, tr, { era: 'any' }, { adaptive: true, norm: 'zscore' });
  }

  console.log(`Dataset evaluation (${catalog.length} catalog, ${matchedRatings.length}/${ratings.length} matched ratings, ${strategy} split)`);
  console.log('Engine            | PairAcc | H-NDCG@10 | H-P@10 | MAE   | ILD');
  console.log('------------------|---------|-----------|--------|-------|------');
  for (const [name, fn] of Object.entries(runners)) {
    const m = evaluateHoldoutWith(matchedRatings, 10, fn, strategy);
    const fullOrder = fn(trainSlice);
    const pair = pairwiseAccuracy(fullOrder.map((x) => x.key), truth);
    const ild = vectorsByKey ? intraListDiversity(fullOrder.slice(0, 10).map((x) => x.key), vectorsByKey) : 0;
    console.log(`${name.padEnd(17)} | ${(pair * 100).toFixed(1).padStart(5)}% | ${m.ndcgAtK.toFixed(3).padStart(9)} | ${m.precisionAtK.toFixed(3).padStart(6)} | ${m.mae.toFixed(3)} | ${ild.toFixed(3)}`);
  }
}

if (mode === 'dataset') runDataset();
else runPersonas();
