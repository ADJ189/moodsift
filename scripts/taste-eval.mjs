#!/usr/bin/env node
/**
 * scripts/taste-eval.mjs — Multi-engine Taste evaluation harness (v1 / v2 / v3).
 *
 * Usage:
 *   node scripts/taste-eval.mjs --mode=personas   # default: 6 synthetic personas × 5 seeds (zero network)
 *   node scripts/taste-eval.mjs --mode=dataset --ratings=<file> --catalog=<file> \
 *     --vectors=<file> | --vectors-dir=<dir> [--template=full] \
 *     [--config=tests/fixtures/taste-eval-config.json] [--json=<path>] [--gate] [--live-verified=true]
 *
 * Zero external npm dependencies; Node 26 native strip-only safe.
 * Import-safe: CLI execution only happens when invoked directly.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
import {
  evaluateFullPoolWith,
  evaluateHoldoutWith,
  intraListDiversity,
  pairwiseAccuracy,
} from '../src/lib/taste/eval.ts';
import { rankCandidatesV2 } from '../src/lib/taste/reference-v2.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DIMS = EMBEDDING_MODEL.dims;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HALF_LIFE_MS = 180 * DAY_MS;
export const NOW = Date.UTC(2026, 11, 30);
export const DEFAULT_CONFIG_PATH = resolve(
  REPO_ROOT,
  'tests/fixtures/taste-eval-config.json'
);
export const AGG_METRICS = [
  'ndcgAtK',
  'ndcgAt24',
  'precisionAtK',
  'recallAtK',
  'mae',
  'pairwiseAccuracy',
  'ild',
  'catalogueCoverage',
];
const COUNT_METRICS = ['evaluatedRatings', 'poolSize', 'relevantCount'];

export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function randn(rng) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-7, rng()))) * Math.cos(2 * Math.PI * rng());
}
export function normalize(vec) {
  let s = 0;
  for (let i = 0; i < vec.length; i++) s += vec[i] * vec[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / n;
  return out;
}
export function round(n, digits = 6) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
export function hashJson(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
const GIT_BINARIES =
  process.platform === 'win32'
    ? [
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'C:\\Program Files\\Git\\bin\\git.exe',
        'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
      ]
    : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'];

/** Best-effort git provenance for machine reports (null when git is unavailable). */
export function gitMetadata() {
  for (const gitBin of GIT_BINARIES) {
    try {
      const commit = execFileSync(gitBin, ['rev-parse', 'HEAD'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const status = execFileSync(gitBin, ['status', '--porcelain'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      return { commit: commit || null, dirty: status.length > 0 };
    } catch {
      // Try next fixed git installation path.
    }
  }
  return { commit: null, dirty: null };
}

export function loadConfig(configPath = DEFAULT_CONFIG_PATH) {
  const config = JSON.parse(readFileSync(resolve(configPath), 'utf8'));
  if (!config || typeof config !== 'object' || !Array.isArray(config.runners)) {
    throw new Error('invalid eval config: missing runners array');
  }
  return config;
}
export function configHash(config) {
  return hashJson(config);
}

// ---- v1 genre mapping (expanded 21-genre vocabulary -> v1 9-genre vocabulary) ----
const V1_GENRE_MAP = {
  action: 'adventure',
  adventure: 'adventure',
  animation: 'cartoon',
  anime: 'anime',
  cartoon: 'cartoon',
  comedy: 'comedy',
  crime: 'thriller',
  documentary: 'drama',
  drama: 'drama',
  family: 'cartoon',
  fantasy: 'adventure',
  history: 'drama',
  horror: 'horror',
  music: 'drama',
  mystery: 'thriller',
  romance: 'drama',
  scifi: 'scifi',
  sitcom: 'sitcom',
  thriller: 'thriller',
  war: 'adventure',
  western: 'adventure',
};
function toV1Item(item) {
  const mapped = [...new Set((item.genres ?? []).map((g) => V1_GENRE_MAP[g] ?? 'drama'))];
  return { ...item, genres: mapped.length > 0 ? mapped : ['drama'] };
}
function rankV1(catalog, train, quiz = {}) {
  const v1Catalog = catalog.map(toV1Item);
  const byKey = new Map(v1Catalog.map((c) => [keyOf(c), c]));
  const eng = new RecommendationEngine();
  eng.processQuiz({ ...quiz, era: 'any' });
  for (const r of train) {
    const it = byKey.get(r.key);
    if (it) eng.processResultRating(it, r.value);
  }
  return eng.getResults(v1Catalog, {}).map((x) => ({ key: keyOf(x), matchPct: x.matchPct }));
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
    const negScale = opts.negScale ?? 0.45;
    let p = 0;
    let n = 0;
    if (opts.profileMode === 'centered') {
      const centered = (r.value - 3.0) / 2.0;
      if (centered > 0) p = centered * decay;
      else if (centered < 0 && negScale !== 0) n = -centered * decay;
    } else {
      p = r.value >= 3.5 ? ((r.value - 2.5) / 2.5) * decay : 0;
      n = negScale !== 0 && r.value <= 2.5 ? ((3.0 - r.value) / 2.0) * decay : 0;
    }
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
    trainVecs.length,
    DIMS,
    tMat,
    Float64Array.from(posW),
    Float64Array.from(negW),
    opts.negScale ?? 0.45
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
    ? Array.from({ length: v2.length }, (_, i) => i).sort((a, b) => scores[b] - scores[a] || v2[a].key.localeCompare(v2[b].key))
    : [...mmrSelectTs(v2.length, DIMS, scores, cMat, 0.85, v2.length)];
  return order.map((idx) => ({
    key: v2[idx].key,
    matchPct: calibrateMatchV3(scores[idx], norm),
  }));
}

function rankV3Pure(catalog, vectorsByKey, train) {
  const liked = train
    .filter((r) => r.value >= 4)
    .map((r) => ({ key: r.key, title: '', rating: r.value, vector: vectorsByKey.get(r.key) }))
    .filter((x) => x.vector);
  const prof = buildProfileVector(liked, DIMS);
  const items = catalog.filter((c) => !train.some((t) => t.key === keyOf(c)));
  if (!prof) return items.map((c) => ({ key: keyOf(c), matchPct: 50 }));
  const mat = new Float64Array(items.length * DIMS);
  for (let i = 0; i < items.length; i++) {
    const v = vectorsByKey.get(keyOf(items[i]));
    if (v) mat.set(v, i * DIMS);
  }
  const sims = cosineBatchTs(items.length, DIMS, mat, prof);
  const zs = zscoreBatchTs(sims);
  return items
    .map((c, i) => ({ key: keyOf(c), score: sims[i], matchPct: calibrateMatchV3(zs[i], 'zscore') }))
    .sort((a, b) => b.score - a.score);
}

export function buildRunners(catalog, vectorsByKey, config) {
  const runners = {
    'v1-fixed': (quiz, train) => rankV1(catalog, train, quiz),
    'v2-fixed': (quiz, train) =>
      rankCandidatesV2(catalog, {
        quiz: { ...quiz, era: 'any' },
        ratings: train,
        nowMs: NOW,
        sliceSize: catalog.length,
        explorationCount: 0,
      }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
  };
  if (!vectorsByKey || vectorsByKey.size === 0) return runners;
  runners['v3-pure'] = (_quiz, train) => rankV3Pure(catalog, vectorsByKey, train);
  for (const weight of config.blendWeights ?? [0.15, 0.25, 0.4]) {
    const name = `v3-fixed-${Number(weight).toFixed(2)}-z`;
    runners[name] = (quiz, train) =>
      runPsychV3(catalog, vectorsByKey, train, quiz, { adaptive: false, weight, norm: 'zscore' });
  }
  runners['v3-adaptive-z'] = (quiz, train) =>
    runPsychV3(catalog, vectorsByKey, train, quiz, { adaptive: true, norm: 'zscore' });
  runners['v3-adaptive-rank'] = (quiz, train) =>
    runPsychV3(catalog, vectorsByKey, train, quiz, { adaptive: true, norm: 'rank' });
  // Preserve configured order and drop unknown names.
  const ordered = {};
  for (const name of config.runners) {
    if (runners[name]) ordered[name] = runners[name];
  }
  return ordered;
}

export function buildAblationRunners(catalog, vectorsByKey, vectorsByTemplate, config) {
  const out = {};
  const primary = vectorsByKey;
  for (const [name, spec] of Object.entries(config.ablations ?? {})) {
    if (!primary) {
      out[name] = { available: false, reason: 'no primary vectors' };
      continue;
    }
    if (spec.flag === 'template') {
      const entry = vectorsByTemplate?.[spec.value];
      if (!entry) {
        out[name] = { available: false, reason: `vectors template "${spec.value}" not loaded` };
        continue;
      }
      out[name] = {
        available: true,
        vectorsByKey: entry.vectorsByKey,
        fn: (quiz, train) =>
          runPsychV3(catalog, entry.vectorsByKey, train, quiz, { adaptive: true, norm: 'zscore' }),
      };
      continue;
    }
    const opts = { adaptive: true, norm: 'zscore', [spec.flag]: spec.value };
    out[name] = {
      available: true,
      vectorsByKey: primary,
      fn: (quiz, train) => runPsychV3(catalog, primary, train, quiz, opts),
    };
  }
  return out;
}

// ---- Synthetic persona fixture (kept for `--mode=personas`) ----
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

export function runPersonas(opts = {}) {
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
    'v2-prev': (p, tr) => rankCandidatesV2(catalog, {
      quiz: { ...p.quiz, era: 'any' },
      ratings: tr,
      nowMs: NOW,
      sliceSize: catalog.length,
      explorationCount: 0,
      weights: { keywordWeight: 0, directorWeight: 0, actorWeight: 0, decadeWeight: 0, runtimeWeight: 0, popularityWeight: 0 },
    }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
    'v2-abi6': (p, tr) => rankCandidatesV2(catalog, { quiz: { ...p.quiz, era: 'any' }, ratings: tr, nowMs: NOW, sliceSize: catalog.length, explorationCount: 0 }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
    'v2-abi6-meta': (p, tr) => rankCandidatesV2(catalog, {
      quiz: { ...p.quiz, era: 'any' },
      ratings: tr,
      nowMs: NOW,
      sliceSize: catalog.length,
      explorationCount: 0,
      weights: { keywordWeight: 0.22, directorWeight: 0.28, actorWeight: 0.14, decadeWeight: 0.04, runtimeWeight: 0.02, popularityWeight: 0.03 },
    }).map((x) => ({ key: x.key, matchPct: x.matchPct })),
    'v3-pure': (_p, tr) => rankV3Pure(catalog, vectorsByKey, tr),
    'v3-fixed-0.15-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: false, weight: 0.15, norm: 'zscore' }),
    'v3-fixed-0.25-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: false, weight: 0.25, norm: 'zscore' }),
    'v3-fixed-0.40-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: false, weight: 0.4, norm: 'zscore' }),
    'v3-adaptive-z': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: true, norm: 'zscore' }),
    'v3-adaptive-rank': (p, tr) => runPsychV3(catalog, vectorsByKey, tr, p.quiz, { adaptive: true, norm: 'rank' }),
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

  const detRatings = catalog.slice(0, 40).map((c, i) => ({ key: keyOf(c), value: i % 2 === 0 ? 5 : 2, source: 'in-app' }));
  const r1 = runPsychV3(catalog, vectorsByKey, detRatings, { era: 'any' }, { adaptive: true }).slice(0, 10).map((x) => x.key);
  const r2 = runPsychV3(catalog, vectorsByKey, detRatings, { era: 'any' }, { adaptive: true }).slice(0, 10).map((x) => x.key);
  const deterministic = JSON.stringify(r1) === JSON.stringify(r2);

  console.log('[SYNTHETIC] Taste Multi-Engine Synthetic Benchmark (6 personas × 5 seeds, temporal 75/25 holdout)');
  console.log('[SYNTHETIC] These numbers are NOT real accuracy evidence.');
  console.log('[SYNTHETIC] Engine            | PairAcc | H-NDCG@10 | H-P@10 | MAE   | ILD');
  console.log('[SYNTHETIC] ------------------|---------|-----------|--------|-------|------');
  for (const [name, s] of Object.entries(stats)) {
    const n = s.n;
    console.log(`[SYNTHETIC] ${name.padEnd(17)} | ${((s.pair / n) * 100).toFixed(1).padStart(5)}% | ${(s.ndcg / n).toFixed(3).padStart(9)} | ${(s.p10 / n).toFixed(3).padStart(6)} | ${(s.mae / n).toFixed(3)} | ${(s.ild / n).toFixed(3)}`);
  }
  const cacheKb1k = ((1000 * DIMS * 4) / 1024).toFixed(0);
  console.log(`\n[SYNTHETIC] Determinism: ${deterministic ? 'PASS' : 'FAIL'} | Projected cache / 1,000 titles (${DIMS}-d f32): ~${cacheKb1k} KB`);
  if (!deterministic) process.exit(1);

  const v2Ndcg = stats['v2-abi6'].ndcg / stats['v2-abi6'].n;
  const v3Ndcg = stats['v3-adaptive-z'].ndcg / stats['v3-adaptive-z'].n;
  const v2P10 = stats['v2-abi6'].p10 / stats['v2-abi6'].n;
  const v3P10 = stats['v3-adaptive-z'].p10 / stats['v3-adaptive-z'].n;
  const delta = v3Ndcg - v2Ndcg;
  console.log(`[SYNTHETIC] Promotion gate check (v3-adaptive-z vs v2-abi6): ΔH-NDCG@10=${delta >= 0 ? '+' : ''}${delta.toFixed(3)}, ΔH-P@10=${(v3P10 - v2P10).toFixed(3)} (synthetic fixture cannot satisfy real gate)`);

  if (opts.jsonPath) {
    const report = {
      format: 'moodsift-taste-eval-report',
      formatVersion: 1,
      mode: 'personas',
      synthetic: true,
      label: 'SYNTHETIC — not real accuracy evidence',
      generatedAt: new Date().toISOString(),
      git: gitMetadata(),
      deterministic,
      runners: Object.fromEntries(
        Object.entries(stats).map(([name, s]) => [
          name,
          {
            n: s.n,
            ndcgAtK: round(s.ndcg / s.n),
            precisionAtK: round(s.p10 / s.n),
            mae: round(s.mae / s.n),
            pairwiseAccuracy: round(s.pair / s.n),
            ild: round(s.ild / s.n),
          },
        ])
      ),
      cost: { cacheKbPer1000: round((1000 * DIMS * 4) / 1024, 1), dims: DIMS },
    };
    mkdirSync(dirname(resolve(opts.jsonPath)), { recursive: true });
    writeFileSync(resolve(opts.jsonPath), `${JSON.stringify(report, null, 2)}\n`);
  }
}

// ---- Dataset loading ----
export function normalizeTitle(title) {
  return String(title ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function loadVectorsFile(vectorsPath) {
  const parsed = JSON.parse(readFileSync(resolve(vectorsPath), 'utf8'));
  let entries;
  let meta = null;
  if (parsed && parsed.format === 'moodsift-taste-vectors' && parsed.vectors && typeof parsed.vectors === 'object') {
    entries = Object.entries(parsed.vectors);
    meta = parsed.meta ?? null;
  } else if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    entries = Object.entries(parsed);
  } else {
    throw new Error(`unsupported vectors file format: ${vectorsPath}`);
  }
  const vectorsByKey = new Map();
  for (const [key, arr] of entries) {
    if (!Array.isArray(arr) || arr.length !== DIMS) {
      throw new Error(`invalid vector for ${key}: expected ${DIMS} dims`);
    }
    vectorsByKey.set(key, Float32Array.from(arr));
  }
  return { vectorsByKey, meta };
}

export function parseRatingsDataset(ratingsPath, rawRatings, catalog) {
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
    const ratings = parseLetterboxdCsv(rawRatings).map((r) => {
      const t = normalizeTitle(r.title);
      const resolved =
        (r.year > 0 ? byTitleYear.get(`${t}|${r.year}`) : undefined) ??
        byTitleUnique.get(t) ??
        `title:${r.title}:${r.year}`;
      return { key: resolved, value: r.stars, source: 'letterboxd' };
    });
    return { ratings, synthetic: false, format: 'letterboxd-csv' };
  }

  const parsed = JSON.parse(rawRatings);
  if (Array.isArray(parsed)) {
    return { ratings: parsed, synthetic: false, format: 'rating-signal-array' };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.ratings)) {
    const synthetic = parsed.synthetic === true || String(parsed.format ?? '').includes('fixture');
    const ratings = parsed.ratings
      .filter((r) => r && typeof r === 'object')
      .map((r) => {
        const out = { key: r.key, value: r.value, source: r.source ?? 'in-app' };
        if (typeof r.timestampMs === 'number' && Number.isFinite(r.timestampMs)) out.timestampMs = r.timestampMs;
        if (typeof r.persona === 'string' && r.persona) out.persona = r.persona;
        if (typeof r.slice === 'string' && r.slice) out.slice = r.slice;
        return out;
      });
    return { ratings, synthetic, format: parsed.format ?? 'ratings-wrapper' };
  }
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
    return { ratings: out, synthetic: parsed.synthetic === true, format: 'taste-memory-backup' };
  }
  throw new Error('Unsupported ratings JSON format. Expected a rating-signal array, fixture wrapper, or Moodsift taste-memory backup object.');
}

export function loadDatasetRatings(ratingsPath, rawRatings, catalog) {
  return parseRatingsDataset(ratingsPath, rawRatings, catalog).ratings;
}

export function validateCatalogForEval(catalog) {
  if (!Array.isArray(catalog) || catalog.length === 0) throw new Error('catalog must be a non-empty array');
  const keys = new Set();
  for (const item of catalog) {
    if (!item || typeof item !== 'object') throw new Error('catalog item must be an object');
    if (!Number.isSafeInteger(item.id) || item.id <= 0) throw new Error(`invalid catalog id: ${String(item.id)}`);
    if (item.tmdbType !== 'movie' && item.tmdbType !== 'tv') throw new Error(`invalid tmdbType for id ${item.id}`);
    if (typeof item.title !== 'string' || !item.title.trim()) throw new Error(`missing title for id ${item.id}`);
    const key = `${item.tmdbType}:${item.id}`;
    if (keys.has(key)) throw new Error(`duplicate catalog media key: ${key}`);
    keys.add(key);
  }
  return { size: catalog.length, keys: keys.size };
}

export function shuffleWithRng(arr, rng) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function buildSplitSpecs(ratings, config) {
  const hasTs = ratings.every((r) => typeof r.timestampMs === 'number' && Number.isFinite(r.timestampMs));
  if (hasTs) {
    return {
      mode: 'temporal',
      splits: [{ name: 'temporal', ratings, strategy: 'temporal' }],
    };
  }
  const folds = Math.max(2, config.splits?.stratifiedFolds ?? 5);
  const seeds = config.splits?.stratifiedSeeds ?? [101, 202, 303];
  const splits = [];
  for (const seed of seeds) {
    const shuffled = shuffleWithRng(ratings, makeRng(seed));
    for (let fold = 0; fold < folds; fold++) {
      splits.push({
        name: `stratified-seed${seed}-fold${fold}`,
        ratings: shuffled,
        strategy: 'kfold',
        foldIndex: fold,
        numFolds: folds,
      });
    }
  }
  return { mode: 'stratified', splits };
}

export function groupSubjects(ratings) {
  const hasLabels = ratings.some(
    (r) => (typeof r.persona === 'string' && r.persona) || (typeof r.slice === 'string' && r.slice)
  );
  if (!hasLabels) return [{ name: 'overall', ratings }];
  const groups = new Map();
  for (const r of ratings) {
    const label = (typeof r.persona === 'string' && r.persona) || (typeof r.slice === 'string' && r.slice) || 'overall';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(r);
  }
  return [...groups.entries()].map(([name, rs]) => ({ name, ratings: rs }));
}

function meanOf(values) {
  if (values.length === 0) return 0;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}
function quantile(sorted, p) {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
export function bootstrapCi(values, iterations = 1000, seed = 20261230, confidence = 0.95) {
  if (values.length === 0) return [0, 0];
  const rng = makeRng(seed);
  const means = [];
  for (let i = 0; i < iterations; i++) {
    let s = 0;
    for (let j = 0; j < values.length; j++) {
      s += values[Math.floor(rng() * values.length)];
    }
    means.push(s / values.length);
  }
  means.sort((a, b) => a - b);
  const alpha = (1 - confidence) / 2;
  return [round(quantile(means, alpha)), round(quantile(means, 1 - alpha))];
}

function aggregateMetrics(rows, metricsList) {
  const out = {};
  for (const m of metricsList) out[m] = round(meanOf(rows.map((r) => r.metrics[m])));
  for (const m of COUNT_METRICS) out[m] = round(meanOf(rows.map((r) => r.metrics[m])), 3);
  return out;
}

function evaluateRunnerRows(runnerFn, subjects, config, vectorsByKey) {
  const rows = [];
  const quiz = { era: 'any' };
  for (const subject of subjects) {
    const spec = buildSplitSpecs(subject.ratings, config);
    for (const split of spec.splits) {
      const metrics = evaluateFullPoolWith(
        split.ratings,
        10,
        (train) => runnerFn(quiz, train),
        {
          strategy: split.strategy,
          foldIndex: split.foldIndex,
          numFolds: split.numFolds,
          vectorsByKey,
        }
      );
      rows.push({ subject: subject.name, split: split.name, metrics });
    }
  }
  return rows;
}

function summarizeRows(rows, subjects, config) {
  const bootstrap = config.bootstrap ?? { iterations: 1000, seed: 20261230, confidence: 0.95 };
  const overall = aggregateMetrics(rows, AGG_METRICS);
  const bootstrapOverall = {};
  for (const m of AGG_METRICS) {
    bootstrapOverall[m] = bootstrapCi(
      rows.map((r) => r.metrics[m]),
      bootstrap.iterations,
      bootstrap.seed,
      bootstrap.confidence
    );
  }
  const perSlice = {};
  const bootstrapPerSlice = {};
  const subjectNames = [...new Set(subjects.map((s) => s.name))];
  for (const name of subjectNames) {
    const sliceRows = rows.filter((r) => r.subject === name);
    if (sliceRows.length === 0) continue;
    perSlice[name] = aggregateMetrics(sliceRows, AGG_METRICS);
    bootstrapPerSlice[name] = {};
    for (const m of AGG_METRICS) {
      bootstrapPerSlice[name][m] = bootstrapCi(
        sliceRows.map((r) => r.metrics[m]),
        bootstrap.iterations,
        bootstrap.seed,
        bootstrap.confidence
      );
    }
  }
  return {
    overall,
    perSlice,
    bootstrap95: { overall: bootstrapOverall, perSlice: bootstrapPerSlice },
  };
}

function computeDeltas(baseRows, otherRows, subjects, config) {
  const bootstrap = config.bootstrap ?? { iterations: 1000, seed: 20261230, confidence: 0.95 };
  const deltaMetrics = AGG_METRICS;
  const overall = {};
  const bootstrapOverall = {};
  for (const m of deltaMetrics) {
    const values = otherRows.map((r, i) => r.metrics[m] - baseRows[i].metrics[m]);
    overall[m] = round(meanOf(values));
    bootstrapOverall[m] = bootstrapCi(values, bootstrap.iterations, bootstrap.seed, bootstrap.confidence);
  }
  const perSlice = {};
  const subjectNames = [...new Set(subjects.map((s) => s.name))];
  for (const name of subjectNames) {
    const valuesByMetric = Object.fromEntries(deltaMetrics.map((m) => [m, []]));
    for (let i = 0; i < otherRows.length; i++) {
      if (otherRows[i].subject !== name) continue;
      for (const m of deltaMetrics) valuesByMetric[m].push(otherRows[i].metrics[m] - baseRows[i].metrics[m]);
    }
    if (valuesByMetric[deltaMetrics[0]].length === 0) continue;
    perSlice[name] = Object.fromEntries(
      deltaMetrics.map((m) => [m, round(meanOf(valuesByMetric[m]))])
    );
  }
  return { overall, perSlice, bootstrap95: { overall: bootstrapOverall } };
}

function vectorMetaSummary(meta) {
  if (!meta) return null;
  const out = {};
  for (const key of ['model', 'modelRepo', 'modelRevision', 'dtype', 'textVersion', 'template', 'dims', 'backend']) {
    if (meta[key] !== undefined) out[key] = meta[key];
  }
  return out;
}

function computeCostMetrics({ catalog, ratings, vectorsByKey, vectorsMeta, templatesMeta }) {
  const metaList = Object.values(templatesMeta ?? {}).filter(Boolean);
  const primaryMeta = vectorsMeta ?? metaList[0] ?? null;
  let p50Per150 = null;
  let p95Per150 = null;
  const batchSamples = [];
  for (const meta of metaList) {
    if (!meta || !Array.isArray(meta.batchMs) || !Array.isArray(meta.batchSizes)) continue;
    for (let i = 0; i < meta.batchMs.length; i++) {
      const size = Number(meta.batchSizes[i]);
      const ms = Number(meta.batchMs[i]);
      if (size > 0 && Number.isFinite(ms)) batchSamples.push((ms / size) * 150);
    }
  }
  if (batchSamples.length > 0) {
    batchSamples.sort((a, b) => a - b);
    p50Per150 = round(quantile(batchSamples, 0.5), 1);
    p95Per150 = round(quantile(batchSamples, 0.95), 1);
  } else if (primaryMeta && Number.isFinite(primaryMeta.wallMs) && primaryMeta.catalogSize > 0) {
    const est = (primaryMeta.wallMs / primaryMeta.catalogSize) * 150;
    p50Per150 = round(est, 1);
    p95Per150 = round(est, 1);
  }
  return {
    catalogSize: catalog.length,
    matchedRatings: ratings.length,
    vectorCount: vectorsByKey?.size ?? 0,
    dims: DIMS,
    bytesPerVector: DIMS * 4,
    cacheKbPer1000: round((1000 * DIMS * 4) / 1024, 1),
    downloadMb: EMBEDDING_MODEL.approxMb,
    embedP50MsPer150: p50Per150,
    embedP95MsPer150: p95Per150,
    backend: primaryMeta?.backend ?? 'unknown',
    costNote: 'Embedding latency is a Node harness CPU estimate per 150-title pool; not a mid-range phone measurement.',
  };
}

export function evaluateGate(report, config = report.config) {
  const gate = config.gate ?? {};
  const criteria = [];
  const push = (id, pass, actual, threshold, note) => {
    criteria.push({ id, pass: Boolean(pass), actual, threshold, ...(note ? { note } : {}) });
  };
  const synthetic = report.synthetic === true;
  push(
    'real-data',
    !synthetic && (gate.requireRealData !== false || !synthetic),
    synthetic ? 'synthetic' : 'real',
    'real ratings only',
    synthetic ? 'Synthetic fixture data can never satisfy the accuracy gate.' : undefined
  );
  push('min-ratings', report.dataset.matchedCount >= (gate.minRatings ?? 100), report.dataset.matchedCount, `>= ${gate.minRatings ?? 100}`);
  push(
    'catalog-size',
    report.dataset.catalogSize >= (gate.minCatalogSize ?? 500) && report.dataset.catalogSize <= (gate.maxCatalogSize ?? 1000),
    report.dataset.catalogSize,
    `${gate.minCatalogSize ?? 500}..${gate.maxCatalogSize ?? 1000}`
  );

  const primary = report.runners[config.primaryRunner];
  const baseline = report.runners[config.baselineRunner];
  if (!primary || !baseline) {
    push('runners-present', false, 'missing primary/baseline runner', 'both present');
  } else {
    const deltaNdcg = primary.deltasVsBaseline?.overall?.ndcgAtK ?? 0;
    push('delta-ndcg@10', deltaNdcg >= (gate.minDeltaNdcgAt10 ?? 0.03), deltaNdcg, `>= ${gate.minDeltaNdcgAt10 ?? 0.03}`);
    const ci = primary.deltasVsBaseline?.bootstrap95?.overall?.ndcgAtK ?? [0, 0];
    if (gate.requireBootstrapCiLowerBoundAboveZero !== false) {
      push('bootstrap-ci-lower', ci[0] > 0, ci[0], '> 0');
    }
    const deltaPrecision = primary.deltasVsBaseline?.overall?.precisionAtK ?? 0;
    push('delta-precision@10', deltaPrecision >= (gate.minDeltaPrecisionAt10 ?? 0), deltaPrecision, `>= ${gate.minDeltaPrecisionAt10 ?? 0}`);
    const sliceNames = Object.keys(primary.deltasVsBaseline?.perSlice ?? {}).filter((n) => n !== 'overall');
    const maxRegression = gate.maxSliceNdcgRegression ?? 0.02;
    if (sliceNames.length === 0) {
      push('slice-regressions', false, 'no slice labels', `every slice regression <= ${maxRegression}`, 'No persona/slice labels found in ratings.');
    } else {
      const regressions = sliceNames.map((name) => ({
        name,
        regression: round(-(primary.deltasVsBaseline.perSlice[name]?.ndcgAtK ?? 0)),
      }));
      const worst = regressions.reduce((a, b) => (b.regression > a.regression ? b : a), regressions[0]);
      push('slice-regressions', worst.regression <= maxRegression, worst, `<= ${maxRegression}`, `worst slice: ${worst.name}`);
    }
    const deltaMae = primary.deltasVsBaseline?.overall?.mae ?? 0;
    push('mae-regression', deltaMae <= (gate.maxMaeRegressionStars ?? 0.05), deltaMae, `<= ${gate.maxMaeRegressionStars ?? 0.05}`);
  }

  push('cost-cache', report.cost.cacheKbPer1000 <= (gate.maxCacheKbPer1000 ?? 2048), report.cost.cacheKbPer1000, `<= ${gate.maxCacheKbPer1000 ?? 2048} KB/1000 titles`);
  push('cost-download', report.cost.downloadMb <= (gate.maxDownloadMb ?? 40), report.cost.downloadMb, `<= ${gate.maxDownloadMb ?? 40} MB`);
  push(
    'cost-embed-recorded',
    typeof report.cost.embedP95MsPer150 === 'number' && Number.isFinite(report.cost.embedP95MsPer150),
    report.cost.embedP95MsPer150,
    'recorded (manual mid-range phone judgement required)'
  );
  const requiredChecks = gate.requiredChecks ?? [];
  for (const check of requiredChecks) {
    push(`check:${check}`, report.checks?.[check] === true, report.checks?.[check] ?? false, true);
  }
  const pass = criteria.every((c) => c.pass);
  return {
    evaluated: true,
    syntheticBlocked: synthetic,
    verdict: pass ? 'pass' : 'fail',
    pass,
    criteria,
  };
}

export function evaluateDataset({
  ratings,
  catalog,
  vectorsByKey = null,
  vectorsByTemplate = null,
  vectorsMeta = null,
  templatesMeta = null,
  config,
  synthetic = false,
  checks = {},
  ratingsFormat = 'json',
  ratingsFileHash = null,
}) {
  const catalogSummary = validateCatalogForEval(catalog);
  const catalogKeys = new Set(catalog.map((c) => keyOf(c)));
  const matchedRatings = ratings.filter((r) => catalogKeys.has(r.key));
  if (matchedRatings.length < 4) {
    throw new Error(`at least 4 ratings matching catalog media keys are required (got ${matchedRatings.length})`);
  }
  const subjects = groupSubjects(matchedRatings);
  const splitMode = buildSplitSpecs(matchedRatings, config).mode;

  const runners = buildRunners(catalog, vectorsByKey, config);
  const runnerRows = {};
  const runnerSummaries = {};
  for (const [name, fn] of Object.entries(runners)) {
    const rows = evaluateRunnerRows(fn, subjects, config, vectorsByKey);
    runnerRows[name] = rows;
    runnerSummaries[name] = summarizeRows(rows, subjects, config);
  }

  const baselineName = config.baselineRunner ?? 'v2-fixed';
  const primaryName = config.primaryRunner ?? 'v3-adaptive-z';
  const baselineRows = runnerRows[baselineName];
  const primaryRows = runnerRows[primaryName];
  if (baselineRows && primaryRows) {
    for (const name of Object.keys(runnerSummaries)) {
      runnerSummaries[name].deltasVsBaseline = computeDeltas(baselineRows, runnerRows[name], subjects, config);
    }
  }

  const ablations = {};
  const ablationRunners = buildAblationRunners(catalog, vectorsByKey, vectorsByTemplate, config);
  for (const [name, entry] of Object.entries(ablationRunners)) {
    if (!entry.available) {
      ablations[name] = { available: false, reason: entry.reason };
      continue;
    }
    const rows = evaluateRunnerRows(entry.fn, subjects, config, entry.vectorsByKey);
    const summary = summarizeRows(rows, subjects, config);
    if (primaryRows) summary.deltasVsPrimary = computeDeltas(primaryRows, rows, subjects, config);
    ablations[name] = { available: true, ...summary };
  }

  const cost = computeCostMetrics({
    catalog,
    ratings: matchedRatings,
    vectorsByKey,
    vectorsMeta,
    templatesMeta,
  });

  const templateMetaSummary = {};
  for (const [template, meta] of Object.entries(templatesMeta ?? {})) {
    templateMetaSummary[template] = vectorMetaSummary(meta);
  }
  const primaryTemplate = vectorsMeta?.template ?? 'full';
  const report = {
    format: 'moodsift-taste-eval-report',
    formatVersion: 1,
    mode: 'dataset',
    generatedAt: new Date().toISOString(),
    git: gitMetadata(),
    synthetic,
    label: synthetic ? 'SYNTHETIC — not real accuracy evidence' : 'REAL RATINGS — maintainer-local',
    configHash: configHash(config),
    config,
    dataset: {
      ratingsFormat,
      ratingsFileHash,
      ratingsHash: hashJson(ratings),
      catalogHash: hashJson(catalog),
      vectorsHash: vectorsByKey
        ? hashJson([...vectorsByKey.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => [k, Array.from(v)]))
        : null,
      ratingsCount: ratings.length,
      matchedCount: matchedRatings.length,
      catalogSize: catalogSummary.size,
      catalogKeys: catalogSummary.keys,
      subjects: subjects.map((s) => s.name),
      splitMode,
      splitSpecs: Object.keys(
        Object.fromEntries(
          subjects.flatMap((s) => buildSplitSpecs(s.ratings, config).splits.map((sp) => [sp.name, true]))
        )
      ),
      temporalRatio: config.splits?.temporalRatio ?? 0.75,
      stratifiedFolds: config.splits?.stratifiedFolds ?? 5,
      stratifiedSeeds: config.splits?.stratifiedSeeds ?? [101, 202, 303],
    },
    model: {
      primaryTemplate,
      templates: templateMetaSummary,
      embeddingModel: {
        family: EMBEDDING_MODEL.family,
        repo: EMBEDDING_MODEL.repo,
        revision: EMBEDDING_MODEL.revision,
        dtype: EMBEDDING_MODEL.dtype,
        dims: EMBEDDING_MODEL.dims,
      },
    },
    checks,
    runners: runnerSummaries,
    ablations,
    cost,
  };
  report.gate = evaluateGate(report, config);
  return report;
}

function printMetricRow(name, summary) {
  const o = summary.overall;
  return `${name.padEnd(22)} | ${o.ndcgAtK.toFixed(3).padStart(9)} | ${o.ndcgAt24.toFixed(3).padStart(9)} | ${o.precisionAtK.toFixed(3).padStart(6)} | ${o.recallAtK.toFixed(3).padStart(6)} | ${o.mae.toFixed(3).padStart(5)} | ${(o.pairwiseAccuracy * 100).toFixed(1).padStart(5)}% | ${o.ild.toFixed(3)} | ${o.catalogueCoverage.toFixed(3)}`;
}

function printDatasetReport(report, { gateOnly = false } = {}) {
  const tag = report.synthetic ? '[SYNTHETIC]' : '[REAL]';
  console.log(`${tag} Dataset evaluation (${report.dataset.catalogSize} catalog, ${report.dataset.matchedCount}/${report.dataset.ratingsCount} matched ratings, ${report.dataset.splitMode} split)`);
  console.log(`${tag} Config hash: ${report.configHash}`);
  if (report.synthetic) console.log(`${tag} WARNING: synthetic fixture data — not real accuracy evidence; accuracy gate cannot pass.`);
  if (!gateOnly) {
    console.log(`${tag} Runner                 | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 |   MAE | PairAcc |   ILD | Coverage`);
    console.log(`${tag} -----------------------|-----------|-----------|--------|--------|-------|---------|-------|---------`);
    for (const [name, summary] of Object.entries(report.runners)) {
      console.log(`${tag} ${printMetricRow(name, summary)}`);
    }
    console.log(`\n${tag} Ablations (vs ${report.config.primaryRunner})`);
    console.log(`${tag} Ablation               | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 |   MAE | PairAcc |   ILD | Coverage`);
    console.log(`${tag} -----------------------|-----------|-----------|--------|--------|-------|---------|-------|---------`);
    for (const [name, ablation] of Object.entries(report.ablations)) {
      if (!ablation.available) {
        console.log(`${tag} ${name.padEnd(22)} | unavailable: ${ablation.reason}`);
        continue;
      }
      console.log(`${tag} ${printMetricRow(name, ablation)}`);
      const d = ablation.deltasVsPrimary?.overall;
      if (d) {
        console.log(
          `${tag}   Δ vs primary          | ${d.ndcgAtK >= 0 ? '+' : ''}${d.ndcgAtK.toFixed(3).padStart(8)} | ${d.ndcgAt24 >= 0 ? '+' : ''}${d.ndcgAt24.toFixed(3).padStart(8)} | ${d.precisionAtK >= 0 ? '+' : ''}${d.precisionAtK.toFixed(3).padStart(6)} | ${d.recallAtK >= 0 ? '+' : ''}${d.recallAtK.toFixed(3).padStart(6)} | ${d.mae >= 0 ? '+' : ''}${d.mae.toFixed(3).padStart(5)} |`
        );
      }
    }
    const p = report.runners[report.config.primaryRunner];
    const b = report.runners[report.config.baselineRunner];
    if (p?.deltasVsBaseline && b) {
      const d = p.deltasVsBaseline.overall;
      const ci = p.deltasVsBaseline.bootstrap95.overall.ndcgAtK;
      console.log(`\n${tag} Primary vs baseline (${report.config.primaryRunner} - ${report.config.baselineRunner}): ΔF-NDCG@10=${d.ndcgAtK >= 0 ? '+' : ''}${d.ndcgAtK.toFixed(3)} (95% CI ${ci[0].toFixed(3)}..${ci[1].toFixed(3)}), ΔF-P@10=${d.precisionAtK >= 0 ? '+' : ''}${d.precisionAtK.toFixed(3)}, ΔMAE=${d.mae >= 0 ? '+' : ''}${d.mae.toFixed(3)}`);
    }
    console.log(`${tag} Cost: cache ~${report.cost.cacheKbPer1000} KB/1000 titles, download ~${report.cost.downloadMb} MB, embed p50/p95 per 150-title pool: ${report.cost.embedP50MsPer150 ?? 'n/a'}/${report.cost.embedP95MsPer150 ?? 'n/a'} ms (${report.cost.backend})`);
  }
  const verdict = report.gate;
  console.log(`\n${tag} Gate verdict: ${verdict.verdict.toUpperCase()}${verdict.syntheticBlocked ? ' (synthetic blocked)' : ''}`);
  for (const c of verdict.criteria) {
    const actual = typeof c.actual === 'object' && c.actual !== null ? JSON.stringify(c.actual) : String(c.actual);
    console.log(`${tag}   ${c.pass ? 'PASS' : 'FAIL'} ${c.id}: actual=${actual} threshold=${c.threshold}${c.note ? ` (${c.note})` : ''}`);
  }
}

export function runDataset(args) {
  const ratingsPath = args.get('--ratings');
  const catalogPath = args.get('--catalog');
  const vectorsPath = args.get('--vectors');
  const vectorsDir = args.get('--vectors-dir');
  const template = args.get('--template') ?? 'full';
  const configPath = args.get('--config') ?? DEFAULT_CONFIG_PATH;
  if (!ratingsPath || !catalogPath) {
    throw new Error('Usage: node scripts/taste-eval.mjs --mode=dataset --ratings=<csv|json> --catalog=<json> [--vectors=<json> | --vectors-dir=<dir>]');
  }
  const config = loadConfig(configPath);
  const rawRatings = readFileSync(resolve(ratingsPath), 'utf8');
  let ratingsFileHash = null;
  if (ratingsPath.endsWith('.json')) {
    try {
      ratingsFileHash = hashJson(JSON.parse(rawRatings));
    } catch {
      ratingsFileHash = createHash('sha256').update(rawRatings).digest('hex');
    }
  } else {
    ratingsFileHash = createHash('sha256').update(rawRatings).digest('hex');
  }
  const catalog = JSON.parse(readFileSync(resolve(catalogPath), 'utf8'));
  validateCatalogForEval(catalog);
  const parsedRatings = parseRatingsDataset(ratingsPath, rawRatings, catalog);
  const ratings = parsedRatings.ratings;
  const catalogKeys = new Set(catalog.map((c) => keyOf(c)));
  const matchedRatings = ratings.filter((r) => catalogKeys.has(r.key));

  if (matchedRatings.length < 4) {
    console.log(`Loaded ${catalog.length} catalog titles and ${ratings.length} ratings (${matchedRatings.length} matched catalog keys).`);
    console.log('At least 4 ratings matching catalog media keys (`movie:<id>` / `tv:<id>`) are required for holdout metrics.');
    return null;
  }

  const templates = ['full', 'overview-only', 'genres-overview', 'no-title'];
  let vectorsByTemplate = {};
  let primaryEntry = null;
  if (vectorsDir) {
    for (const t of templates) {
      const p = resolve(vectorsDir, `${t}.json`);
      if (!existsSync(p)) continue;
      vectorsByTemplate[t] = loadVectorsFile(p);
    }
    primaryEntry = vectorsByTemplate[template] ?? null;
    if (!primaryEntry) throw new Error(`primary vectors template "${template}" not found in ${vectorsDir}`);
  } else if (vectorsPath) {
    primaryEntry = loadVectorsFile(vectorsPath);
    const t = primaryEntry.meta?.template ?? template;
    vectorsByTemplate[t] = primaryEntry;
  }
  const vectorsByKey = primaryEntry?.vectorsByKey ?? null;
  const vectorsMeta = primaryEntry?.meta ?? null;
  const templatesMeta = Object.fromEntries(
    Object.entries(vectorsByTemplate).map(([t, entry]) => [t, entry.meta])
  );
  const checks = {
    phase1Metrics: true,
    phase3Embedding: Boolean(
      vectorsMeta &&
        vectorsMeta.modelRevision === EMBEDDING_MODEL.revision &&
        vectorsMeta.dims === DIMS &&
        vectorsMeta.textVersion !== undefined
    ),
    phase5LiveIntegrityPrivacy: args.get('--live-verified') === 'true',
  };

  const report = evaluateDataset({
    ratings,
    catalog,
    vectorsByKey,
    vectorsByTemplate,
    vectorsMeta,
    templatesMeta,
    config,
    synthetic: parsedRatings.synthetic,
    checks,
    ratingsFormat: parsedRatings.format,
    ratingsFileHash,
  });
  printDatasetReport(report);

  const jsonPath = args.get('--json');
  if (jsonPath) {
    mkdirSync(dirname(resolve(jsonPath)), { recursive: true });
    writeFileSync(resolve(jsonPath), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${report.synthetic ? '[SYNTHETIC]' : '[REAL]'} JSON report: ${resolve(jsonPath)}`);
  }
  if (args.has('--gate') && !report.gate.pass) {
    process.exitCode = 1;
  }
  return report;
}

function parseArgs(argv) {
  return new Map(
    argv.map((a) => {
      const eq = a.indexOf('=');
      return eq === -1 ? [a, 'true'] : [a.slice(0, eq), a.slice(eq + 1)];
    })
  );
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const mode = args.get('--mode') ?? 'personas';
  if (mode === 'dataset') return runDataset(args);
  runPersonas({ jsonPath: args.get('--json') });
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
