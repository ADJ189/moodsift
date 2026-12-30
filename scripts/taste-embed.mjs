#!/usr/bin/env node
// scripts/taste-embed.mjs
//
// Track A local embedding harness for Taste v3. Uses the same pinned model
// (Xenova/bge-small-en-v1.5, revision, q8) and text builder as the browser
// worker, verifies every downloaded model file against src/data/ai-manifest.json,
// and writes gitignored vector JSON for offline evaluation.
//
// Usage:
//   node scripts/taste-embed.mjs --catalog=<catalog.json> --out=<vectors.json> [--template=full]
//   node scripts/taste-embed.mjs --catalog=<catalog.json> --out-dir=<dir> --templates=full,overview-only,genres-overview,no-title
//   node scripts/taste-embed.mjs --catalog=<catalog.json> --write-golden [--golden=tests/fixtures/taste-golden-vectors.json]
//   node scripts/taste-embed.mjs --check-golden [--golden=tests/fixtures/taste-golden-vectors.json]
//
// Optional: --cache-dir=<dir> (default data-private/model-cache)

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EMBEDDING_MODEL,
  EMBEDDING_TEXT_VERSION,
  buildEmbeddingText,
  cosineSimilarity,
} from '../src/lib/taste/embeddings.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = resolve(ROOT, 'src/data/ai-manifest.json');
const DEFAULT_CACHE_DIR = resolve(ROOT, 'data-private/model-cache');
const DEFAULT_GOLDEN_PATH = resolve(ROOT, 'tests/fixtures/taste-golden-vectors.json');
const MODEL_KEY = 'bge-small-en-v1.5';
const MAX_BATCH = 64;

export function loadManifest(path = MANIFEST_PATH) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const model = raw.models?.[MODEL_KEY];
  if (!model) throw new Error(`manifest missing ${MODEL_KEY}`);
  if (model.revision !== EMBEDDING_MODEL.revision) {
    throw new Error(`manifest revision ${model.revision} does not match EMBEDDING_MODEL.revision ${EMBEDDING_MODEL.revision}`);
  }
  const files = model.dtypes?.[EMBEDDING_MODEL.dtype]?.files;
  if (!Array.isArray(files) || files.length === 0) throw new Error(`manifest missing ${MODEL_KEY}/${EMBEDDING_MODEL.dtype} files`);
  return files;
}

export function createVerifiedFetch({ files = loadManifest(), fetchImpl = globalThis.fetch } = {}) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const pinnedMarker = `/resolve/${EMBEDDING_MODEL.revision}/`;
  return async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Defense-in-depth: rewrite any `resolve/main` metadata probes (seen on
    // transformers.js v4.3.1) to the pinned commit before any network call so
    // every byte still comes from the manifest revision and is verified.
    const url = rawUrl.replace('/resolve/main/', pinnedMarker);
    const nextInput = typeof input === 'string' ? url : new URL(url);
    const res = await fetchImpl(nextInput, init);
    if (!res.ok) throw new Error(`model fetch failed (${res.status}) for ${url}`);
    if ((init.method ?? 'GET').toUpperCase() === 'HEAD') return res;
    const at = url.indexOf(pinnedMarker);
    if (at < 0) throw new Error(`unexpected model URL (not pinned revision): ${url}`);
    const path = decodeURIComponent(url.slice(at + pinnedMarker.length).split('?')[0]);
    const file = byPath.get(path);
    // Metadata probes request `Range: bytes=0-0`; only verify full bodies.
    const headers = new Headers(init.headers);
    if (headers.has('range')) return res;
    if (!file) throw new Error(`unexpected model file not in manifest: ${path}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength !== file.size) {
      throw new Error(`size mismatch for ${path}: expected ${file.size}, got ${bytes.byteLength}`);
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== file.sha256) throw new Error(`sha256 mismatch for ${path}`);
    return new Response(bytes, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

export async function loadExtractor({ cacheDir = DEFAULT_CACHE_DIR, files = loadManifest(), fetchImpl = globalThis.fetch } = {}) {
  const mod = await import('@huggingface/transformers');
  const { AutoModel, AutoTokenizer, env } = mod;
  mkdirSync(cacheDir, { recursive: true });
  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useFSCache = true;
  env.cacheDir = resolve(cacheDir);
  env.remoteHost = 'https://huggingface.co/';
  env.remotePathTemplate = '{model}/resolve/{revision}/';
  env.fetch = createVerifiedFetch({ files, fetchImpl });

  // Load tokenizer + model directly instead of `pipeline()`: keeps every
  // request pinned to the manifest revision (works around v4.3.1's pipeline
  // metadata probe dropping `revision`, kept intact on v4.4.0+).
  const opts = { revision: EMBEDDING_MODEL.revision };
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(EMBEDDING_MODEL.repo, opts),
    AutoModel.from_pretrained(EMBEDDING_MODEL.repo, { ...opts, dtype: EMBEDDING_MODEL.dtype }),
  ]);

  const pipe = async (texts) => {
    const inputs = tokenizer(texts, { padding: true, truncation: true, max_length: EMBEDDING_MODEL.maxTokens });
    const outputs = await model(inputs);
    const hidden = outputs.last_hidden_state ?? outputs.logits ?? outputs.token_embeddings;
    if (!hidden || !hidden.data) throw new Error('model returned no hidden state');
    const dims = EMBEDDING_MODEL.dims;
    const batch = texts.length;
    const seq = inputs.attention_mask?.dims?.[1] ?? hidden.dims?.[1] ?? 0;
    const hiddenData = hidden.data;
    const maskData = inputs.attention_mask?.data;
    const out = new Float32Array(batch * dims);
    for (let b = 0; b < batch; b++) {
      const acc = new Float64Array(dims);
      let count = 0;
      for (let t = 0; t < seq; t++) {
        const m = maskData ? Number(maskData[b * seq + t]) : 1;
        if (!m) continue;
        const offset = (b * seq + t) * dims;
        for (let d = 0; d < dims; d++) acc[d] += Number(hiddenData[offset + d] ?? 0);
        count += 1;
      }
      if (count === 0) count = 1;
      let normSq = 0;
      for (let d = 0; d < dims; d++) {
        acc[d] /= count;
        normSq += acc[d] * acc[d];
      }
      const norm = Math.sqrt(normSq) || 1;
      for (let d = 0; d < dims; d++) out[b * dims + d] = acc[d] / norm;
    }
    return { data: out, dims: [batch, dims] };
  };
  return pipe;
}

export function l2Normalize(vec) {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const norm = Math.sqrt(sum) || 1;
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

export async function embedBatchWithPipe(pipe, texts) {
  const out = await pipe(texts, { pooling: 'mean', normalize: true });
  const data = out?.data;
  const dims = EMBEDDING_MODEL.dims;
  if (!(data instanceof Float32Array) || data.length < texts.length * dims) {
    throw new Error(`unexpected tensor shape: got ${data?.length ?? 0}, expected ${texts.length * dims}`);
  }
  const vectors = [];
  for (let i = 0; i < texts.length; i++) {
    vectors.push(l2Normalize(data.slice(i * dims, (i + 1) * dims)));
  }
  return vectors;
}

export async function embedTextsTimed(pipe, texts) {
  const vectors = [];
  const batchMs = [];
  const batchSizes = [];
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const batch = texts.slice(i, i + MAX_BATCH);
    const t0 = Date.now();
    const out = await embedBatchWithPipe(pipe, batch);
    batchMs.push(Date.now() - t0);
    batchSizes.push(batch.length);
    for (const vec of out) vectors.push(vec);
  }
  return { vectors, batchMs, batchSizes };
}

export async function embedTexts(pipe, texts) {
  const { vectors } = await embedTextsTimed(pipe, texts);
  return vectors;
}

export function itemKey(item) {
  return `${item.tmdbType === 'tv' ? 'tv' : 'movie'}:${item.id}`;
}

export function itemText(item, template = 'full') {
  return buildEmbeddingText(
    {
      key: itemKey(item),
      title: item.title ?? '',
      genres: Array.isArray(item.genres) ? item.genres : [],
      keywords: Array.isArray(item.keywords) ? item.keywords : [],
      overview: typeof item.overview === 'string' ? item.overview : '',
    },
    600,
    template
  );
}

export function validateCatalogBasic(catalog) {
  if (!Array.isArray(catalog) || catalog.length === 0) throw new Error('catalog must be a non-empty array');
  const keys = new Set();
  for (const item of catalog) {
    if (!item || typeof item !== 'object') throw new Error('catalog item must be an object');
    if (!Number.isSafeInteger(item.id) || item.id <= 0) throw new Error(`invalid catalog id: ${String(item.id)}`);
    if (item.tmdbType !== 'movie' && item.tmdbType !== 'tv') throw new Error(`invalid tmdbType for id ${item.id}`);
    if (typeof item.title !== 'string' || !item.title.trim()) throw new Error(`missing title for id ${item.id}`);
    const key = itemKey(item);
    if (keys.has(key)) throw new Error(`duplicate catalog key: ${key}`);
    keys.add(key);
  }
  return keys;
}

export function catalogTextHash(catalog, template) {
  const payload = catalog.map((item) => [itemKey(item), itemText(item, template)]);
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function makeVectorsPayload(catalog, vectors, meta) {
  const map = {};
  for (let i = 0; i < catalog.length; i++) {
    const key = itemKey(catalog[i]);
    map[key] = Array.from(vectors[i], (n) => Number(n));
  }
  return { format: 'moodsift-taste-vectors', formatVersion: 1, meta, vectors: map };
}

function vectorsMatchCache(path, catalog, template) {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    const meta = parsed?.meta;
    if (
      parsed?.format !== 'moodsift-taste-vectors' ||
      meta?.modelRevision !== EMBEDDING_MODEL.revision ||
      meta?.textVersion !== EMBEDDING_TEXT_VERSION ||
      meta?.template !== template ||
      meta?.catalogHash !== catalogTextHash(catalog, template) ||
      meta?.dims !== EMBEDDING_MODEL.dims
    ) {
      return null;
    }
    const keys = new Set(catalog.map(itemKey));
    const got = Object.keys(parsed.vectors ?? {});
    if (got.length !== keys.size || got.some((k) => !keys.has(k))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function runEmbedToFiles({
  catalog,
  templates,
  outForTemplate,
  cacheDir = DEFAULT_CACHE_DIR,
  pipeFactory = loadExtractor,
} = {}) {
  validateCatalogBasic(catalog);
  const results = [];
  const misses = [];
  for (const template of templates) {
    const outPath = outForTemplate(template);
    const cached = vectorsMatchCache(outPath, catalog, template);
    if (cached) {
      results.push({ template, outPath, meta: { ...cached.meta, computedCount: 0, cachedCount: catalog.length, wallMs: 0 } });
    } else {
      misses.push(template);
    }
  }
  if (misses.length === 0) return results;

  const started = Date.now();
  const pipe = await pipeFactory({ cacheDir });
  for (const template of misses) {
    const outPath = outForTemplate(template);
    const texts = catalog.map((item) => itemText(item, template));
    const t0 = Date.now();
    const { vectors, batchMs, batchSizes } = await embedTextsTimed(pipe, texts);
    const meta = {
      model: EMBEDDING_MODEL.label,
      modelRepo: EMBEDDING_MODEL.repo,
      modelRevision: EMBEDDING_MODEL.revision,
      dtype: EMBEDDING_MODEL.dtype,
      textVersion: EMBEDDING_TEXT_VERSION,
      template,
      dims: EMBEDDING_MODEL.dims,
      backend: 'node-cpu',
      catalogHash: catalogTextHash(catalog, template),
      catalogSize: catalog.length,
      generatedAt: new Date().toISOString(),
      wallMs: Date.now() - t0,
      batchMs,
      batchSizes,
      computedCount: catalog.length,
      cachedCount: 0,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(makeVectorsPayload(catalog, vectors, meta), null, 2)}\n`);
    results.push({ template, outPath, meta: { ...meta, wallMs: Date.now() - started } });
  }
  return results;
}

export async function writeGolden({ catalog, goldenPath = DEFAULT_GOLDEN_PATH, cacheDir = DEFAULT_CACHE_DIR, pipeFactory = loadExtractor } = {}) {
  validateCatalogBasic(catalog);
  const selected = catalog.slice(0, 10);
  const pipe = await pipeFactory({ cacheDir });
  const texts = selected.map((item) => itemText(item, 'full'));
  const vectors = await embedTexts(pipe, texts);
  const payload = {
    format: 'moodsift-taste-golden-vectors',
    formatVersion: 1,
    meta: {
      model: EMBEDDING_MODEL.label,
      modelRepo: EMBEDDING_MODEL.repo,
      modelRevision: EMBEDDING_MODEL.revision,
      dtype: EMBEDDING_MODEL.dtype,
      textVersion: EMBEDDING_TEXT_VERSION,
      template: 'full',
      dims: EMBEDDING_MODEL.dims,
      backend: 'node-cpu',
      generatedAt: new Date().toISOString(),
      tolerance: 0.999,
    },
    items: selected.map((item, i) => ({
      key: itemKey(item),
      text: texts[i],
      vector: Array.from(vectors[i], (n) => Number(n)),
    })),
  };
  mkdirSync(dirname(goldenPath), { recursive: true });
  writeFileSync(goldenPath, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

export async function checkGolden({ goldenPath = DEFAULT_GOLDEN_PATH, cacheDir = DEFAULT_CACHE_DIR, pipeFactory = loadExtractor, threshold = 0.999 } = {}) {
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
  if (!Array.isArray(golden.items) || golden.items.length !== 10) throw new Error('golden file must contain exactly 10 items');
  const pipe = await pipeFactory({ cacheDir });
  const texts = golden.items.map((it) => it.text);
  const vectors = await embedTexts(pipe, texts);
  const rows = [];
  for (let i = 0; i < golden.items.length; i++) {
    const item = golden.items[i];
    const sim = cosineSimilarity(vectors[i], Float32Array.from(item.vector));
    rows.push({ key: item.key, cosine: sim });
    if (!(sim > threshold)) throw new Error(`golden cosine ${sim} <= ${threshold} for ${item.key}`);
  }
  return rows;
}

function parseArgs(argv) {
  return new Map(
    argv.map((a) => {
      const eq = a.indexOf('=');
      return eq === -1 ? [a, 'true'] : [a.slice(0, eq), a.slice(eq + 1)];
    })
  );
}

function readCatalog(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

function printMeta(label, meta) {
  console.log(
    `${label}: template=${meta.template} revision=${meta.modelRevision} dims=${meta.dims} backend=${meta.backend} ` +
      `computed=${meta.computedCount} cached=${meta.cachedCount} wallMs=${meta.wallMs}`
  );
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const cacheDir = resolve(args.get('--cache-dir') ?? DEFAULT_CACHE_DIR);
  const goldenPath = resolve(args.get('--golden') ?? DEFAULT_GOLDEN_PATH);
  if (args.has('--check-golden')) {
    const rows = await checkGolden({ goldenPath, cacheDir });
    for (const row of rows) console.log(`${row.key}: cosine=${row.cosine.toFixed(6)}`);
    console.log(`Golden check PASS (10 texts, cosine > 0.999)`);
    return;
  }
  const catalogPath = args.get('--catalog');
  if (!catalogPath) throw new Error('--catalog=<path> is required');
  const catalog = readCatalog(catalogPath);
  if (args.has('--write-golden')) {
    const payload = await writeGolden({ catalog, goldenPath, cacheDir });
    console.log(`Wrote golden vectors: ${payload.items.length} items -> ${goldenPath}`);
    return;
  }
  const templates = args.has('--out-dir')
    ? (args.get('--templates') ?? 'full').split(',').map((s) => s.trim()).filter(Boolean)
    : [args.get('--template') ?? 'full'];
  const outDir = args.get('--out-dir');
  const outFile = args.get('--out');
  if (!outDir && !outFile) throw new Error('--out=<path> or --out-dir=<dir> is required');
  const outForTemplate = (template) => {
    if (outFile) return resolve(outFile);
    return resolve(outDir, `${template}.json`);
  };
  const results = await runEmbedToFiles({ catalog, templates, outForTemplate, cacheDir });
  for (const r of results) printMeta(r.outPath, r.meta);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
