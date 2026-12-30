import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EMBEDDING_MODEL, EMBEDDING_TEXT_VERSION, cosineSimilarity } from '../../src/lib/taste/embeddings.ts';
import {
  checkGolden,
  createVerifiedFetch,
  embedTexts,
  itemKey,
  itemText,
  loadManifest,
  l2Normalize,
  makeVectorsPayload,
  runEmbedToFiles,
  validateCatalogBasic,
} from '../../scripts/taste-embed.mjs';

const ROOT = new URL('../../', import.meta.url);
const goldenPath = new URL('tests/fixtures/taste-golden-vectors.json', ROOT);
const catalogPath = new URL('tests/fixtures/taste-catalog.json', ROOT);

test('golden vectors schema: 10 items, 384-d unit vectors, pinned metadata', () => {
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
  assert.equal(golden.format, 'moodsift-taste-golden-vectors');
  assert.equal(golden.formatVersion, 1);
  assert.equal(golden.items.length, 10);
  assert.equal(golden.meta.modelRevision, EMBEDDING_MODEL.revision);
  assert.equal(golden.meta.textVersion, EMBEDDING_TEXT_VERSION);
  assert.equal(golden.meta.dtype, 'q8');
  assert.equal(golden.meta.dims, 384);
  assert.equal(golden.meta.template, 'full');
  assert.ok(golden.meta.tolerance >= 0.999);
  const keys = new Set<string>();
  for (const item of golden.items) {
    assert.match(item.key, /^(movie|tv):[1-9]\d*$/);
    assert.equal(keys.has(item.key), false);
    keys.add(item.key);
    assert.ok(typeof item.text === 'string' && item.text.length > 0 && item.text.length <= 600);
    assert.equal(item.vector.length, 384);
    assert.ok(item.vector.every((n: number) => Number.isFinite(n)));
    const norm = Math.sqrt(item.vector.reduce((sum: number, n: number) => sum + n * n, 0));
    assert.ok(Math.abs(norm - 1) < 1e-4, `unit norm for ${item.key}, got ${norm}`);
  }
});

test('golden vectors are deterministic against recomputation via fake embedder', async () => {
  const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
  const fakePipe = async (texts: string[]) => ({
    data: new Float32Array(texts.flatMap((_, i) => Array.from(golden.items[i].vector))),
  });
  // Verify the stored texts still match buildEmbeddingText over the fixture.
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  for (let i = 0; i < golden.items.length; i++) {
    assert.equal(golden.items[i].key, itemKey(catalog[i]));
    assert.equal(golden.items[i].text, itemText(catalog[i], 'full'));
  }
  const rows = await checkGolden({
    goldenPath: fileURLToPath(goldenPath),
    pipeFactory: async () => fakePipe,
  });
  assert.equal(rows.length, 10);
  for (const row of rows) assert.ok(row.cosine > 0.999, `${row.key} cosine ${row.cosine}`);
});

test('createVerifiedFetch verifies size and sha256, rewrites main probes, rejects 404 and corruption', async () => {
  const realConfig = Buffer.from('{"model_type":"bert"}\n');
  const config = {
    path: 'config.json',
    size: realConfig.length,
    sha256: createHash('sha256').update(realConfig).digest('hex'),
  };
  const files = [config];
  const seen: string[] = [];
  const okFetch = async (input: string | URL, init?: RequestInit) => {
    seen.push(String(input));
    if (new Headers(init?.headers).has('range')) {
      return new Response(new Uint8Array(1), {
        status: 206,
        headers: { 'content-range': `bytes 0-0/${config.size}` },
      });
    }
    return new Response(realConfig, { status: 200 });
  };
  const verified = createVerifiedFetch({ files, fetchImpl: okFetch });
  const mainUrl = `https://huggingface.co/${EMBEDDING_MODEL.repo}/resolve/main/config.json`;
  const res = await verified(mainUrl, { method: 'GET' });
  assert.equal(res.status, 200);
  assert.equal((await res.arrayBuffer()).byteLength, config.size);
  assert.ok(seen[0]!.includes(`/resolve/${EMBEDDING_MODEL.revision}/`), 'main probe rewritten to pinned revision');
  assert.equal(seen[0]!.includes('/resolve/main/'), false);

  // Range metadata probe passes through without full-body verification.
  const rangeRes = await verified(mainUrl, { method: 'GET', headers: { Range: 'bytes=0-0' } });
  assert.equal(rangeRes.status, 206);

  // 404 fails loudly.
  const notFound = createVerifiedFetch({
    files,
    fetchImpl: async () => new Response('not found', { status: 404 }),
  });
  await assert.rejects(() => notFound(mainUrl, {}), /model fetch failed \(404\)/);

  // Wrong size fails loudly.
  const wrongSize = createVerifiedFetch({
    files,
    fetchImpl: async () => new Response(new Uint8Array(config.size - 1), { status: 200 }),
  });
  await assert.rejects(() => wrongSize(mainUrl, {}), /size mismatch for config\.json/);

  // Right size, wrong hash fails loudly.
  const corrupt = createVerifiedFetch({
    files,
    fetchImpl: async () => new Response(new Uint8Array(config.size).fill(1), { status: 200 }),
  });
  await assert.rejects(() => corrupt(mainUrl, {}), /sha256 mismatch for config\.json/);

  // Unexpected file not in manifest fails before accepting bytes.
  const unexpectedUrl = `https://huggingface.co/${EMBEDDING_MODEL.repo}/resolve/${EMBEDDING_MODEL.revision}/evil.bin`;
  await assert.rejects(() => verified(unexpectedUrl, {}), /unexpected model file not in manifest/);

  // Unexpected non-pinned revision is rejected.
  const branchUrl = `https://huggingface.co/${EMBEDDING_MODEL.repo}/resolve/dev/config.json`;
  await assert.rejects(() => verified(branchUrl, {}), /not pinned revision/);
});

test('embedTexts batches <=64 and aborts cleanly on mid-batch failure', async () => {
  const dims = EMBEDDING_MODEL.dims;
  let calls = 0;
  const pipe = async (texts: string[]) => {
    calls += 1;
    assert.ok(texts.length <= 64, `batch ${texts.length} > 64`);
    if (calls === 2) throw new Error('abort mid-batch');
    return { data: new Float32Array(texts.length * dims).fill(0.5) };
  };
  await assert.rejects(
    () => embedTexts(pipe, Array.from({ length: 70 }, (_, i) => `text ${i}`)),
    /abort mid-batch/
  );
  assert.equal(calls, 2);
  const ok = await embedTexts(
    async (texts: string[]) => ({ data: new Float32Array(texts.length * dims).fill(0.25) }),
    Array.from({ length: 130 }, (_, i) => `text ${i}`)
  );
  assert.equal(ok.length, 130);
  for (const vec of ok) {
    assert.equal(vec.length, dims);
    assert.ok(Math.abs(cosineSimilarity(vec, vec) - 1) < 1e-6);
  }
});

test('runEmbedToFiles computes once, caches second run computed=0, and leaves no file on failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'moodsift-embed-'));
  try {
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')).slice(0, 5);
    const outPath = join(dir, 'vectors.json');
    let pipeCalls = 0;
    const dims = EMBEDDING_MODEL.dims;
    const pipeFactory = async () => {
      pipeCalls += 1;
      return async (texts: string[]) => ({ data: new Float32Array(texts.length * dims).fill(0.1) });
    };
    const first = await runEmbedToFiles({
      catalog,
      templates: ['full'],
      outForTemplate: () => outPath,
      cacheDir: dir,
      pipeFactory,
    });
    assert.equal(first[0].meta.computedCount, 5);
    assert.equal(first[0].meta.cachedCount, 0);
    assert.equal(pipeCalls, 1);
    assert.equal(existsSync(outPath), true);
    const parsed = JSON.parse(readFileSync(outPath, 'utf8'));
    assert.equal(parsed.format, 'moodsift-taste-vectors');
    assert.equal(Object.keys(parsed.vectors).length, 5);
    assert.equal(parsed.meta.modelRevision, EMBEDDING_MODEL.revision);
    assert.equal(parsed.meta.textVersion, EMBEDDING_TEXT_VERSION);
    assert.equal(parsed.meta.dims, 384);

    const second = await runEmbedToFiles({
      catalog,
      templates: ['full'],
      outForTemplate: () => outPath,
      cacheDir: dir,
      pipeFactory: async () => {
        throw new Error('should not load model on cache hit');
      },
    });
    assert.equal(second[0].meta.computedCount, 0);
    assert.equal(second[0].meta.cachedCount, 5);
    assert.equal(second[0].meta.wallMs, 0);

    // Offline / cache-miss failure does not leave a partial output file.
    const failPath = join(dir, 'fail.json');
    await assert.rejects(
      () =>
        runEmbedToFiles({
          catalog,
          templates: ['full'],
          outForTemplate: () => failPath,
          cacheDir: dir,
          pipeFactory: async () => {
            throw new Error('offline');
          },
        }),
      /offline/
    );
    assert.equal(existsSync(failPath), false);

    // Corrupt cached metadata forces recomputation instead of trusting it.
    const tampered = JSON.parse(readFileSync(outPath, 'utf8'));
    tampered.meta.modelRevision = 'deadbeef';
    writeFileSync(outPath, JSON.stringify(tampered));
    const third = await runEmbedToFiles({
      catalog,
      templates: ['full'],
      outForTemplate: () => outPath,
      cacheDir: dir,
      pipeFactory: async () => {
        pipeCalls += 1;
        return async (texts: string[]) => ({ data: new Float32Array(texts.length * dims).fill(0.2) });
      },
    });
    assert.equal(third[0].meta.computedCount, 5);
    assert.equal(pipeCalls, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('catalog validation and helper utilities behave deterministically', () => {
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')).slice(0, 4);
  const keys = validateCatalogBasic(catalog);
  assert.equal(keys.size, 4);
  assert.throws(() => validateCatalogBasic([{ ...catalog[0] }, { ...catalog[0] }]), /duplicate catalog key/);
  assert.throws(() => validateCatalogBasic([{ ...catalog[0], title: '' }]), /missing title/);
  assert.throws(() => validateCatalogBasic([{ ...catalog[0], tmdbType: 'book' }]), /invalid tmdbType/);
  const normed = l2Normalize(new Float32Array([3, 4]));
  assert.ok(Math.abs(normed[0]! - 0.6) < 1e-6);
  assert.ok(Math.abs(normed[1]! - 0.8) < 1e-6);
  const payload = makeVectorsPayload(catalog, catalog.map(() => new Float32Array(2).fill(1)), { template: 'full' });
  assert.equal(Object.keys(payload.vectors).length, 4);
  assert.equal(payload.vectors[itemKey(catalog[0])].length, 2);
  // Sanity: a manifest hash string is 64 hex chars.
  const files = loadManifest();
  for (const f of files) assert.match(f.sha256, /^[a-f0-9]{64}$/);
  // sha256 helper sanity used by createVerifiedFetch.
  assert.equal(createHash('sha256').update('x').digest('hex').length, 64);
});
