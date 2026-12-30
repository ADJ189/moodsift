// tests/unit/taste-v3-characterisation.test.ts
//
// Phase 6 characterisation tests: documents current Taste v3 runtime caps and
// known gaps using `runV3ShadowEvaluation` with injected dependencies (zero
// network, zero Worker, zero IndexedDB).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyOf } from '../../src/lib/media-key.ts';
import { __resetInMemoryStateForTests, getProfileCatalogItems, recordRating } from '../../src/lib/profile.ts';
import { cosineBatchTs, EMBEDDING_MODEL } from '../../src/lib/taste/embeddings.ts';
import { runShadowComparison } from '../../src/lib/taste/shadow.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { runV3ShadowEvaluation } from '../../src/lib/taste/v3-client.ts';
import type { CatalogItem } from '../../src/lib/types.ts';

function makeItem(id: number, over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id,
    title: `Title ${id}`,
    year: 2020,
    type: 'movie',
    tmdbType: 'movie',
    posterPath: null,
    backdropPath: null,
    genreIds: [878],
    genres: ['scifi'],
    vibe: ['intellectual'],
    language: 'en',
    era: 'recent',
    voteAverage: 7.5,
    voteCount: 1200,
    popularity: 50,
    overview: `Overview for item ${id}`,
    keywords: ['sci-fi'],
    ...over,
  };
}

function makeVec(seed: number, dims = EMBEDDING_MODEL.dims): Float32Array {
  const v = new Float32Array(dims);
  let sum = 0;
  for (let i = 0; i < dims; i++) {
    const val = Math.sin(seed * 1.3 + i * 0.21);
    v[i] = val;
    sum += val * val;
  }
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < dims; i++) v[i] = (v[i] ?? 0) / norm;
  return v;
}

test('characterisation: 200 profile ratings / 150 candidates capped at 32 profile + 32 candidates', async () => {
  const profileCatalog: RichCatalogItem[] = Array.from({ length: 200 }, (_, i) =>
    makeItem(1000 + i, {
      genres: i % 2 === 0 ? ['scifi'] : ['horror'],
      vibe: i % 2 === 0 ? ['intellectual'] : ['dark'],
    }) as unknown as RichCatalogItem
  );
  const candidates: CatalogItem[] = Array.from({ length: 150 }, (_, i) =>
    makeItem(2000 + i, {
      genres: i % 2 === 0 ? ['scifi'] : ['horror'],
      vibe: i % 2 === 0 ? ['intellectual'] : ['dark'],
    })
  );
  const now = Date.UTC(2026, 11, 30);
  const ratings: RatingSignal[] = profileCatalog.map((p, i) => ({
    key: keyOf(p),
    value: i % 2 === 0 ? 4.5 : 1.5,
    timestampMs: now - (200 - i) * 24 * 60 * 60 * 1000,
    source: 'in-app',
  }));

  let embeddedBatchSize = 0;
  const summary = await runV3ShadowEvaluation(candidates, ratings, { era: 'any' }, {
    nowMs: now,
    profileCatalog,
    deps: {
      getMode: () => 'balanced',
      readCache: async () => null,
      writeCache: async () => {},
      embedTexts: async (texts) => {
        embeddedBatchSize = texts.length;
        return texts.map((_, i) => makeVec(i + 1));
      },
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });

  assert.ok(summary !== null);
  assert.equal(summary.profileTotalRatings, 200);
  assert.equal(summary.profileMatchedRatings, 32, 'MAX_PROFILE_PER_CALL caps matched ratings at 32');
  assert.equal(summary.profileEmbeddedCount, 32, 'MAX_PROFILE_PER_CALL caps embedded profile items at 32');
  assert.equal(embeddedBatchSize, 64, '32 profile + 32 candidates = 64 texts embedded per call');
  assert.equal(summary.v3Holdout.evaluatedRatings, 50, 'all 200 profile ratings enter stride holdout (50) even though only 32 have vectors');
  assert.ok(Number.isFinite(summary.v2Holdout.ndcgAtK));
  assert.ok(Number.isFinite(summary.v3Holdout.ndcgAtK));
  console.log(
    `[CHAR scale] total=${summary.profileTotalRatings} matched=${summary.profileMatchedRatings} ` +
      `embedded=${summary.profileEmbeddedCount} batch=${embeddedBatchSize} ` +
      `vectorFractionProfile=${(summary.profileEmbeddedCount / summary.profileTotalRatings).toFixed(3)} ` +
      `v2H_eval=${summary.v2Holdout.evaluatedRatings} v3H_eval=${summary.v3Holdout.evaluatedRatings} ` +
      `v2H_ndcg=${summary.v2Holdout.ndcgAtK.toFixed(3)} v3H_ndcg=${summary.v3Holdout.ndcgAtK.toFixed(3)} ` +
      `v2H_mae=${summary.v2Holdout.mae.toFixed(3)} v3H_mae=${summary.v3Holdout.mae.toFixed(3)}`
  );
});

test('characterisation: candidates after position 32 are never embedded or seen by v3', async () => {
  const profileCatalog: RichCatalogItem[] = Array.from({ length: 8 }, (_, i) =>
    makeItem(3000 + i, { genres: ['scifi'], vibe: ['intellectual'] }) as unknown as RichCatalogItem
  );
  const candidates: CatalogItem[] = Array.from({ length: 50 }, (_, i) =>
    makeItem(4000 + i, {
      title: i >= 32 ? `TAIL_BEST_${i}` : `HEAD_${i}`,
      genres: i >= 32 ? ['scifi'] : ['comedy'],
      voteAverage: i >= 32 ? 9.5 : 5.0,
    })
  );
  const ratings: RatingSignal[] = profileCatalog.map((p, i) => ({
    key: keyOf(p),
    value: i % 2 === 0 ? 5 : 4,
    source: 'in-app',
  }));

  let seenTexts: string[] = [];
  const summary = await runV3ShadowEvaluation(candidates, ratings, { era: 'any' }, {
    profileCatalog,
    deps: {
      getMode: () => 'balanced',
      readCache: async () => null,
      writeCache: async () => {},
      embedTexts: async (texts) => {
        seenTexts = [...texts];
        return texts.map((_, i) => makeVec(i + 1));
      },
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });

  assert.ok(summary !== null);
  assert.equal(seenTexts.some((t) => t.includes('TAIL_BEST_')), false);
  const tailKeys = new Set<string>(candidates.slice(32).map(keyOf));
  assert.equal(summary.blendedTopKeys.some((k) => tailKeys.has(k)), false);
  console.log(
    `[CHAR slice] totalCands=${candidates.length} embeddedTexts=${seenTexts.length} ` +
      `tailSeen=${seenTexts.some((t) => t.includes('TAIL_BEST_'))}`
  );
});

test('characterisation: calibration-only seed ratings (<4) leave v3 in insufficient-ratings fallback while v1 runs', async () => {
  const candidates: CatalogItem[] = Array.from({ length: 12 }, (_, i) =>
    makeItem(5000 + i, { genres: i % 2 === 0 ? ['scifi'] : ['drama'] })
  );
  const ratings: RatingSignal[] = [
    { key: 'movie:155', value: 5, source: 'in-app' },
    { key: 'movie:680', value: 4, source: 'in-app' },
    { key: 'movie:299534', value: 4.5, source: 'in-app' },
  ];

  let embedCalled = false;
  const summary = await runV3ShadowEvaluation(candidates, ratings, { mood: 'scifi', era: 'any' }, {
    profileCatalog: [],
    deps: {
      getMode: () => 'balanced',
      readCache: async () => null,
      writeCache: async () => {},
      embedTexts: async () => {
        embedCalled = true;
        return null;
      },
    },
  });

  assert.equal(summary, null);
  assert.equal(embedCalled, false);

  const shadow = runShadowComparison(candidates, { quiz: { mood: 'scifi', era: 'any' }, ratings, profileCatalog: [] }, 'auto', 10);
  assert.equal(shadow.activeEngine, 'v1');
  assert.ok(shadow.v1Items.length > 0);
  assert.equal(shadow.profileCoverage.matchedRatings, 0);
  console.log(
    `[CHAR seeds] ratings=${ratings.length} v3Summary=${String(summary)} embedCalled=${embedCalled} ` +
      `shadowActive=${shadow.activeEngine} v1Count=${shadow.v1Items.length} matched=${shadow.profileCoverage.matchedRatings}`
  );
});

test('fix: 4 calibration-only seed ratings with empty profileCatalog short-circuits without embedding candidates', async () => {
  const candidates: CatalogItem[] = Array.from({ length: 12 }, (_, i) =>
    makeItem(6000 + i, { genres: i % 2 === 0 ? ['scifi'] : ['drama'] })
  );
  const ratings: RatingSignal[] = [
    { key: 'movie:155', value: 5, source: 'in-app' },
    { key: 'movie:680', value: 4, source: 'in-app' },
    { key: 'movie:299534', value: 4.5, source: 'in-app' },
    { key: 'tv:66732', value: 5, source: 'in-app' },
  ];

  let embedCount = 0;
  const summary = await runV3ShadowEvaluation(candidates, ratings, { mood: 'scifi', era: 'any' }, {
    profileCatalog: [],
    deps: {
      getMode: () => 'balanced',
      readCache: async () => null,
      writeCache: async () => {},
      embedTexts: async (texts) => {
        embedCount = texts.length;
        return texts.map((_, i) => makeVec(i + 1));
      },
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });

  assert.equal(summary, null, 'short-circuits cleanly when < 4 rated items have metadata');
  assert.equal(embedCount, 0, 'does not waste embedding work on candidates with 0 matched profile items');
  console.log(`[FIX seeds4] summary=${String(summary)} embeddedCands=${embedCount}`);
});

test('fix: profile preserves expanded Taste v2/v3 genres across recordRating/getProfileCatalogItems', () => {
  __resetInMemoryStateForTests();
  const item = makeItem(7001, {
    tmdbType: 'tv',
    type: 'series',
    title: 'Hidden Kingdom 1',
    genres: ['adventure', 'family', 'western'] as unknown as CatalogItem['genres'],
  });
  recordRating(item, 4.5, 'result');
  const stored = getProfileCatalogItems().find((p) => p.tmdbType === 'tv' && p.id === 7001);
  assert.ok(stored);
  assert.deepEqual(stored.genres, ['adventure', 'family', 'western']);
});
