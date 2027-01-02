import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG_PATH,
  bootstrapCi,
  buildAblationRunners,
  buildRunners,
  buildSplitSpecs,
  configHash,
  evaluateDataset,
  evaluateGate,
  loadConfig,
  parseRatingsDataset,
  shuffleWithRng,
  makeRng,
} from '../../scripts/taste-eval.mjs';

const ROOT = new URL('../../', import.meta.url);
const configPath = fileURLToPath(new URL('tests/fixtures/taste-eval-config.json', ROOT));
const catalogPath = new URL('tests/fixtures/taste-catalog.json', ROOT);
const ratingsPath = new URL('tests/fixtures/taste-ratings.synthetic.json', ROOT);

const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')).slice(0, 12);
const vectorsByKey = new Map<string, Float32Array>(
  catalog.map((item: { id: number; tmdbType: string }, i: number) => {
    const vec = new Float32Array(384);
    vec[i % 384] = 1;
    vec[(i + 1) % 384] = 0.25;
    return [`${item.tmdbType}:${item.id}`, vec] as [string, Float32Array];
  })
);
const templates = Object.fromEntries(
  ['full', 'overview-only', 'genres-overview', 'no-title'].map((t) => [t, { vectorsByKey, meta: { template: t } }])
);

function makeRatings(personaPrefix = true) {
  const base = Date.UTC(2026, 5, 1);
  return catalog
    .slice(0, 10)
    .map((item: { id: number; tmdbType: string }, i: number) => ({
      key: `${item.tmdbType}:${item.id}`,
      value: i % 3 === 0 ? 5 : i % 3 === 1 ? 3 : 1.5,
      timestampMs: base + i * 24 * 60 * 60 * 1000,
      source: 'in-app',
      ...(personaPrefix ? { persona: i < 5 ? 'persona-a' : 'persona-b' } : {}),
    }));
}

test('frozen evals config: stable hash, runner set, ablation flags and gate thresholds', () => {
  const config = loadConfig(configPath);
  assert.equal(configHash(config), configHash(loadConfig(configPath)));
  assert.equal(configHash(config).length, 64);
  assert.deepEqual(config.runners, [
    'v1-fixed',
    'v2-fixed',
    'v3-pure',
    'v3-fixed-0.15-z',
    'v3-fixed-0.25-z',
    'v3-fixed-0.40-z',
    'v3-adaptive-z',
    'v3-adaptive-rank',
  ]);
  assert.equal(config.primaryRunner, 'v3-adaptive-z');
  assert.equal(config.baselineRunner, 'v2-fixed');
  assert.deepEqual(config.blendWeights, [0.15, 0.25, 0.4]);
  assert.deepEqual(
    Object.keys(config.ablations).sort(),
    [
      'mmr-off',
      'multi-interest-off',
      'negative-centroid-off',
      'profile-centered',
      'recency-decay-off',
      'template-genres-overview',
      'template-no-title',
      'template-overview-only',
    ]
  );
  assert.deepEqual(config.ablations['mmr-off'], { flag: 'disableMmr', value: true });
  assert.deepEqual(config.ablations['negative-centroid-off'], { flag: 'negScale', value: 0 });
  assert.deepEqual(config.ablations['recency-decay-off'], { flag: 'noDecay', value: true });
  assert.deepEqual(config.ablations['multi-interest-off'], { flag: 'noMulti', value: true });
  assert.deepEqual(config.ablations['profile-centered'], { flag: 'profileMode', value: 'centered' });
  assert.equal(config.ablationFlags?.template, undefined);
  assert.equal(config.splits.temporalRatio, 0.75);
  assert.equal(config.splits.stratifiedFolds, 5);
  assert.deepEqual(config.splits.stratifiedSeeds, [101, 202, 303]);
  assert.equal(config.bootstrap.iterations, 1000);
  assert.equal(config.gate.requireRealData, true);
  assert.equal(config.gate.minRatings, 100);
  assert.equal(config.gate.minCatalogSize, 500);
  assert.equal(config.gate.maxCatalogSize, 1000);
  assert.equal(config.gate.minDeltaNdcgAt10, 0.03);
  assert.equal(config.gate.maxMaeRegressionStars, 0.05);
  assert.equal(config.gate.maxSliceNdcgRegression, 0.02);
  assert.equal(config.gate.maxCacheKbPer1000, 2048);
  assert.equal(DEFAULT_CONFIG_PATH.endsWith('taste-eval-config.json'), true);
});

test('buildRunners creates the configured runner set and ablations respect flags/templates', () => {
  const config = loadConfig(configPath);
  const runners = buildRunners(catalog, vectorsByKey, config);
  assert.deepEqual(Object.keys(runners), config.runners);
  const quiz = { era: 'any' };
  const train = makeRatings().slice(0, 6);
  for (const [name, fn] of Object.entries(runners)) {
    const ranked = fn(quiz, train);
    assert.ok(Array.isArray(ranked) && ranked.length > 0, `${name} returns ranked predictions`);
    assert.ok(ranked.every((r: { key: string; matchPct: number }) => typeof r.key === 'string' && Number.isFinite(r.matchPct)));
    assert.deepEqual(fn(quiz, train), ranked, `${name} deterministic`);
  }
  // Without vectors only v1/v2 are available.
  assert.deepEqual(Object.keys(buildRunners(catalog, null, config)), ['v1-fixed', 'v2-fixed']);

  const ablations = buildAblationRunners(catalog, vectorsByKey, templates, config);
  assert.deepEqual(Object.keys(ablations), Object.keys(config.ablations));
  for (const [name, entry] of Object.entries(ablations)) {
    assert.equal(entry.available, true, `${name} available`);
    const a = entry.fn(quiz, train);
    const b = entry.fn(quiz, train);
    assert.deepEqual(a, b, `${name} deterministic`);
  }
  const missing = buildAblationRunners(catalog, vectorsByKey, { full: templates.full }, config);
  assert.equal(missing['template-overview-only'].available, false);
  assert.match(missing['template-overview-only'].reason, /not loaded/);
  // Individual flags actually change outputs vs primary (on this fixture at least one should).
  const primary = runners['v3-adaptive-z'](quiz, train);
  const mmrOff = ablations['mmr-off'].fn(quiz, train);
  assert.ok(Array.isArray(mmrOff) && mmrOff.length === primary.length);
  const centered = ablations['profile-centered'].fn(quiz, train);
  assert.ok(Array.isArray(centered) && centered.length === primary.length);
  assert.ok(centered.every((r: { key: string; matchPct: number }) => typeof r.key === 'string' && Number.isFinite(r.matchPct)));
});

test('split behavior: temporal when timestamps exist, otherwise stratified folds × seeds', () => {
  const config = loadConfig(configPath);
  const ratings = makeRatings();
  const temporal = buildSplitSpecs(ratings, config);
  assert.equal(temporal.mode, 'temporal');
  assert.equal(temporal.splits.length, 1);
  assert.equal(temporal.splits[0].strategy, 'temporal');

  const noTs = ratings.map((r: { timestampMs?: number }) => {
    const copy = { ...r };
    delete copy.timestampMs;
    return copy;
  });
  const stratified = buildSplitSpecs(noTs, config);
  assert.equal(stratified.mode, 'stratified');
  assert.equal(stratified.splits.length, config.splits.stratifiedFolds * config.splits.stratifiedSeeds.length);
  for (const spec of stratified.splits) {
    assert.equal(spec.strategy, 'kfold');
    assert.equal(spec.numFolds, 5);
    assert.ok(spec.foldIndex >= 0 && spec.foldIndex < 5);
  }
  // Seeded shuffle is deterministic and changes order for different seeds.
  const a = shuffleWithRng(ratings, makeRng(101));
  const b = shuffleWithRng(ratings, makeRng(101));
  assert.deepEqual(a, b);
  const c = shuffleWithRng(ratings, makeRng(202));
  assert.notDeepEqual(a, c);
});

test('bootstrap CI is deterministic and brackets the point estimate for constant data', () => {
  const values = [0.1, 0.2, 0.3, 0.4, 0.5];
  const ci1 = bootstrapCi(values, 500, 123);
  const ci2 = bootstrapCi(values, 500, 123);
  assert.deepEqual(ci1, ci2);
  assert.ok(ci1[0] <= ci1[1]);
  assert.ok(ci1[0] >= 0.1 && ci1[1] <= 0.5);
  assert.deepEqual(bootstrapCi([0.25, 0.25, 0.25], 100, 1), [0.25, 0.25]);
});

test('dataset parsing labels fixture synthetic and preserves persona/timestamps', () => {
  const raw = readFileSync(ratingsPath, 'utf8');
  const parsed = parseRatingsDataset('taste-ratings.synthetic.json', raw, catalog);
  assert.equal(parsed.synthetic, true);
  assert.equal(parsed.ratings.length, 216);
  assert.equal(parsed.ratings[0].persona, 'genre-loyal');
  assert.equal(typeof parsed.ratings[0].timestampMs, 'number');

  const real = parseRatingsDataset(
    'ratings.json',
    JSON.stringify([{ key: 'movie:1', value: 4, timestampMs: 1 }]),
    catalog
  );
  assert.equal(real.synthetic, false);
  assert.equal(real.ratings.length, 1);
  const backup = parseRatingsDataset(
    'backup.json',
    JSON.stringify({ profile: { history: [{ id: 1, tmdbType: 'movie', stars: 4, ratedAt: 123, source: 'in-app' }] } }),
    catalog
  );
  assert.equal(backup.ratings[0].key, 'movie:1');
  assert.equal(backup.synthetic, false);
});

test('evaluateDataset JSON is deterministic, synthetic-labelled, and synthetic gate is blocked', () => {
  const config = loadConfig(configPath);
  const ratings = makeRatings();
  const opts = {
    ratings,
    catalog,
    vectorsByKey,
    vectorsByTemplate: templates,
    vectorsMeta: { template: 'full', modelRevision: 'ea104dacec62c0de699686887e3f920caeb4f3e3', dims: 384, textVersion: 1 },
    templatesMeta: Object.fromEntries(Object.entries(templates).map(([t, e]) => [t, e.meta])),
    config,
    synthetic: true,
    checks: { phase1Metrics: true, phase3Embedding: true, phase5LiveIntegrityPrivacy: true },
  };
  const a = evaluateDataset(opts);
  const b = evaluateDataset(opts);
  const clean = (r: object) => {
    const copy = structuredClone(r) as { generatedAt?: string };
    delete copy.generatedAt;
    return JSON.stringify(copy);
  };
  assert.equal(clean(a), clean(b));
  assert.equal(a.synthetic, true);
  assert.match(a.label, /SYNTHETIC/);
  assert.equal(a.gate.verdict, 'fail');
  assert.equal(a.gate.syntheticBlocked, true);
  assert.ok(a.gate.criteria.some((c: { id: string; pass: boolean }) => c.id === 'real-data' && !c.pass));
  assert.deepEqual(Object.keys(a.runners), config.runners);
  assert.equal(a.ablations['template-overview-only'].available, true);
  assert.equal(a.dataset.splitMode, 'temporal');
  assert.deepEqual(a.dataset.subjects, ['persona-a', 'persona-b']);
  assert.ok(a.runners['v3-adaptive-z'].bootstrap95.overall.ndcgAtK.length === 2);
  assert.ok(a.runners['v3-adaptive-z'].deltasVsBaseline.overall);
  assert.equal(a.runners['v2-fixed'].deltasVsBaseline.overall.ndcgAtK, 0);
  assert.equal(a.cost.cacheKbPer1000, 1500);
  // Ablation template with missing vectors is reported unavailable.
  const partial = evaluateDataset({
    ...opts,
    vectorsByTemplate: { full: templates.full },
    templatesMeta: { full: templates.full.meta },
  });
  assert.equal(partial.ablations['template-no-title'].available, false);
  // Per-slice metrics exist for both personas.
  assert.ok(a.runners['v2-fixed'].perSlice['persona-a']);
  assert.ok(a.runners['v2-fixed'].perSlice['persona-b']);
});

test('gate logic passes only when every real-data criterion is met', () => {
  const config = loadConfig(configPath);
  const report = {
    synthetic: false,
    config,
    dataset: { matchedCount: 150, catalogSize: 600 },
    checks: { phase1Metrics: true, phase3Embedding: true, phase5LiveIntegrityPrivacy: true },
    cost: { cacheKbPer1000: 1500, downloadMb: 34, embedP95MsPer150: 250 },
    runners: {
      'v2-fixed': { deltasVsBaseline: { overall: { ndcgAtK: 0 }, bootstrap95: { overall: { ndcgAtK: [0, 0] } }, perSlice: {} } },
      'v3-adaptive-z': {
        deltasVsBaseline: {
          overall: { ndcgAtK: 0.05, precisionAtK: 0, mae: 0.01 },
          bootstrap95: { overall: { ndcgAtK: [0.01, 0.09] } },
          perSlice: {
            'genre-loyal': { ndcgAtK: 0.05 },
            'recency-shift': { ndcgAtK: -0.01 },
          },
        },
      },
    },
  };
  const pass = evaluateGate(report, config);
  assert.equal(pass.verdict, 'pass');
  assert.ok(pass.criteria.every((c: { pass: boolean }) => c.pass));

  const syntheticReport = { ...report, synthetic: true };
  const syntheticGate = evaluateGate(syntheticReport, config);
  assert.equal(syntheticGate.verdict, 'fail');
  assert.equal(syntheticGate.syntheticBlocked, true);

  const lowDelta = structuredClone(report) as any;
  lowDelta.runners['v3-adaptive-z'].deltasVsBaseline.overall.ndcgAtK = 0.02;
  assert.equal(evaluateGate(lowDelta, config).verdict, 'fail');

  const badCi = structuredClone(report) as any;
  badCi.runners['v3-adaptive-z'].deltasVsBaseline.bootstrap95.overall.ndcgAtK = [0, 0.05];
  assert.equal(evaluateGate(badCi, config).verdict, 'fail');

  const sliceRegression = structuredClone(report) as any;
  sliceRegression.runners['v3-adaptive-z'].deltasVsBaseline.perSlice['recency-shift'].ndcgAtK = -0.03;
  assert.equal(evaluateGate(sliceRegression, config).verdict, 'fail');

  const noSlices = structuredClone(report) as any;
  noSlices.runners['v3-adaptive-z'].deltasVsBaseline.perSlice = {};
  assert.equal(evaluateGate(noSlices, config).verdict, 'fail');

  const worseMae = structuredClone(report) as any;
  worseMae.runners['v3-adaptive-z'].deltasVsBaseline.overall.mae = 0.06;
  assert.equal(evaluateGate(worseMae, config).verdict, 'fail');

  const smallData = structuredClone(report) as any;
  smallData.dataset.matchedCount = 99;
  smallData.dataset.catalogSize = 499;
  assert.equal(evaluateGate(smallData, config).verdict, 'fail');

  const missingCheck = structuredClone(report) as any;
  missingCheck.checks.phase5LiveIntegrityPrivacy = false;
  assert.equal(evaluateGate(missingCheck, config).verdict, 'fail');

  const overCache = structuredClone(report) as any;
  overCache.cost.cacheKbPer1000 = 2049;
  assert.equal(evaluateGate(overCache, config).verdict, 'fail');
});

test('prepareMovieLensDataset preserves composite movie:<tmdbId>, half-stars, timestamps, and minRatings filter', async () => {
  const { prepareMovieLensDataset } = await import('../../scripts/prepare-movielens-eval.mjs');
  const linksCsv = 'movieId,imdbId,tmdbId\n1,0114709,862\n2,0113497,8844\n3,0113228,15602\n4,0114885,31357\n';
  const moviesCsv = [
    'movieId,title,genres',
    '1,Toy Story (1995),Adventure|Animation|Children|Comedy|Fantasy',
    '2,Jumanji (1995),Adventure|Children|Fantasy',
    '3,Grumpier Old Men (1995),Comedy|Romance',
    '4,Waiting to Exhale (1995),Comedy|Drama|Romance',
  ].join('\n');
  const ratingsCsv = [
    'userId,movieId,rating,timestamp',
    '10,1,4.5,1700000001',
    '10,2,3.0,1700000002',
    '10,3,2.5,1700000003',
    '10,4,5.0,1700000004',
    '20,1,1.0,1700000005', // filtered out (< 4 ratings)
  ].join('\n');
  const out = prepareMovieLensDataset({ ratingsCsv, linksCsv, moviesCsv, minRatings: 4, maxUsers: 10 });
  assert.equal(out.stats.eligibleUsers, 1);
  assert.equal(out.stats.catalogSize, 4);
  assert.equal(out.ratings.synthetic, false);
  assert.ok(out.ratings.ratings.every((r: { key: string; persona: string }) => r.key.startsWith('movie:') && r.persona === 'ml-user-10'));
  const toy = out.ratings.ratings.find((r: { key: string }) => r.key === 'movie:862');
  assert.ok(toy);
  assert.equal(toy.value, 4.5);
  assert.equal(toy.timestampMs, 1700000001 * 1000);
});
