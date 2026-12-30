// Unit tests for Taste Engine v3 client (shadow-only), ResourceGuard heavy
// serialization, and cosine-batch parity. Runs identically on Bun and Node 26.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBrowserProfile } from '../../src/lib/browser-profile.ts';
import { ResourceGuard } from '../../src/lib/resource-guard.ts';
import { EMBEDDING_MODEL, cosineBatchTs } from '../../src/lib/taste/embeddings.ts';
import type { RatingSignal, RichCatalogItem } from '../../src/lib/taste/spec.ts';
import { evaluateV3Shadow, runV3ShadowEvaluation } from '../../src/lib/taste/v3-client.ts';
import type { CatalogItem } from '../../src/lib/types.ts';
import { cosineBatchWasm } from '../../src/lib/wasm/coreBridge.ts';

function makeVector(seed: number, dims = EMBEDDING_MODEL.dims): Float32Array {
  const vec = new Float32Array(dims);
  let normSq = 0;
  for (let i = 0; i < dims; i++) {
    const v = Math.sin(seed * 1.7 + i * 0.13);
    vec[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < dims; i++) vec[i] = (vec[i] ?? 0) / norm;
  return vec;
}

function makeCatalog(count: number): CatalogItem[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = idx + 1;
    const isSciFi = id % 2 === 0;
    return {
      id,
      title: `Title ${id}`,
      year: 2020,
      type: 'movie',
      tmdbType: 'movie',
      posterPath: null,
      backdropPath: null,
      genreIds: [isSciFi ? 878 : 27],
      genres: [isSciFi ? 'scifi' : 'horror'],
      vibe: [isSciFi ? 'intellectual' : 'dark'],
      language: 'en',
      era: 'recent',
      voteAverage: isSciFi ? 8.1 : 5.6,
      voteCount: 1200,
      popularity: 75,
      overview: isSciFi ? 'Sci-fi mystery across space.' : 'Dark haunted house tale.',
    };
  });
}

test('Taste v3 client: lightweight mode performs zero cache, worker, or cosine calls', async () => {
  const catalog = makeCatalog(12);
  const ratings: RatingSignal[] = catalog.slice(0, 6).map((c) => ({
    key: `movie:${c.id}`,
    value: c.id % 2 === 0 ? 5 : 1,
    source: 'in-app',
  }));
  let touched = false;
  const out = await runV3ShadowEvaluation(catalog, ratings, { era: 'any' }, {
    deps: {
      getMode: () => 'lightweight',
      readCache: async () => { touched = true; return null; },
      writeCache: async () => { touched = true; },
      embedTexts: async () => { touched = true; return null; },
      cosineBatch: async () => { touched = true; return new Float64Array(0); },
    },
  });
  assert.equal(out, null);
  assert.equal(touched, false);
});

test('Taste v3 client: cache hits skip embedTexts and compute holdout-gated shadow metrics', async () => {
  const catalog = makeCatalog(24);
  const ratings: RatingSignal[] = catalog.slice(0, 16).map((c) => ({
    key: `movie:${c.id}`,
    value: c.id % 2 === 0 ? 5 : 1,
    source: 'in-app',
  }));
  const cache = new Map<string, Float32Array>();
  for (const c of catalog) {
    cache.set(`movie:${c.id}`, makeVector(c.id % 2 === 0 ? 1 : 99));
  }
  let embedCalls = 0;
  const summary = await runV3ShadowEvaluation(catalog, ratings, { era: 'any' }, {
    deps: {
      getMode: () => 'balanced',
      readCache: async (k) => cache.get(k) ?? null,
      writeCache: async (k, v) => { cache.set(k, v); },
      embedTexts: async () => {
        embedCalls += 1;
        return null;
      },
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });
  assert.ok(summary !== null);
  assert.equal(embedCalls, 0);
  assert.equal(summary.cachedCount, 24);
  assert.equal(summary.computedCount, 0);
  assert.ok(summary.evaluatedRatings >= 4);
  assert.ok(summary.blendedTopKeys.length > 0);
});

test('Taste v3 client: cache misses invoke embedTexts once and write back', async () => {
  const catalog = makeCatalog(8);
  const ratings: RatingSignal[] = catalog.map((c) => ({
    key: `movie:${c.id}`,
    value: c.id % 2 === 0 ? 5 : 2,
    source: 'in-app',
  }));
  const cache = new Map<string, Float32Array>();
  let embedCalls = 0;
  const summary = await runV3ShadowEvaluation(catalog, ratings, { era: 'any' }, {
    deps: {
      getMode: () => 'balanced',
      readCache: async (k) => cache.get(k) ?? null,
      writeCache: async (k, v) => { cache.set(k, v); },
      embedTexts: async (texts) => {
        embedCalls += 1;
        return texts.map((_, idx) => makeVector(idx + 1));
      },
      cosineBatch: async (n, d, m, q) => cosineBatchTs(n, d, m, q),
    },
  });
  assert.ok(summary !== null);
  assert.equal(embedCalls, 1);
  assert.equal(summary.computedCount, 8);
  assert.equal(cache.size, 8);
});

test('evaluateV3Shadow: never promotes without >= 4 evaluated ratings', () => {
  const catalog = makeCatalog(4) as unknown as RichCatalogItem[];
  const ratings: RatingSignal[] = [
    { key: 'movie:1', value: 5, source: 'in-app' },
    { key: 'movie:2', value: 4, source: 'in-app' },
  ];
  const vectors = new Map<string, Float32Array>(catalog.map((c) => [`movie:${c.id}`, makeVector(c.id)]));
  const res = evaluateV3Shadow(catalog, vectors, ratings, { era: 'any' });
  assert.equal(res.v3BeatsV2, false);
  assert.equal(res.meetsPromotionGate, false);
});

test('evaluateV3Shadow: browser meetsPromotionGate stays false even with strong within-holdout delta', () => {
  const catalog = makeCatalog(20) as unknown as RichCatalogItem[];
  const ratings: RatingSignal[] = catalog.map((c, i) => ({
    key: `movie:${c.id}`,
    value: i % 2 === 0 ? 5 : 1,
    source: 'in-app',
  }));
  const vectors = new Map<string, Float32Array>(
    catalog.map((c, i) => [`movie:${c.id}`, makeVector(i % 2 === 0 ? 1 : 99)])
  );
  const res = evaluateV3Shadow(catalog, vectors, ratings, { era: 'any' });
  assert.equal(res.meetsPromotionGate, false);
});

test('cosineBatchWasm falls back seamlessly to cosineBatchTs in headless runtime', async () => {
  const dims = 4;
  const nItems = 2;
  const matrix = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0]);
  const query = new Float64Array([1, 0, 0, 0]);
  const wasmOut = await cosineBatchWasm(nItems, dims, matrix, query);
  const tsOut = cosineBatchTs(nItems, dims, matrix, query);
  assert.deepEqual([...wasmOut], [...tsOut]);
});

test('ResourceGuard serializes heavy jobs (AI + Taste v3) cleanly', async () => {
  const guard = new ResourceGuard(resolveBrowserProfile('chromium-mobile'));
  let running = 0;
  let peak = 0;
  const job = () =>
    guard.run('heavy', 'ai', async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 15));
      running -= 1;
    });
  await Promise.all([job(), job(), job()]);
  assert.equal(peak, 1);
});
