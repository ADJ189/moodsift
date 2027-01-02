// Regression & hardening suite covering audit findings C-01..C-07 and N-01..N-04.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { createEngine } from '../../src/lib/ai-engine.ts';
import {
  fetchVerifiedBytes,
  importVerifiedRuntime,
  resolveVerifiedWasmUrls,
  type RuntimeManifestShape,
} from '../../src/lib/ai-runtime-integrity.ts';
// @ts-expect-error — plain .mjs script, no type declarations
import { buildRuntimeManifest } from '../../scripts/generate-ai-runtime-manifest.mjs';
import {
  __resetInMemoryStateForTests,
  applyTasteMemoryImport,
  EXPORT_FORMAT,
  getProfile,
  parseTasteMemoryImport,
  previewWatchlistMerge,
} from '../../src/lib/profile.ts';
import { sanitizeErrorEvent } from '../../src/lib/sentry-privacy.ts';
// @ts-expect-error — plain .mjs script, no type declarations
import { validateRelease } from '../../scripts/sentry-worker-sourcemaps.mjs';
import { parseImagePath } from '../../worker/image-proxy.ts';
import workerIndex from '../../worker/index.ts';
import { parseModelPath } from '../../worker/model-proxy.ts';
import { handleOmdbProxy } from '../../worker/omdb-proxy.ts';
import { __resetRateLimitsForTests } from '../../worker/rate-limit.ts';
import { parseSeriesGraphRoute } from '../../worker/series-graph-proxy.ts';
import { parseTmdbRoute } from '../../worker/tmdb-proxy.ts';
import { mockLocalStorage, restoreLocalStorage } from './storage-mock-helper.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const ORIGIN = 'https://moodsift.example';

function walkFiles(dir: string, matcher: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && matcher.test(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

test('C-01: ai-runtime-integrity refuses tampered, truncated, or oversized payloads and verifies matching bytes', async () => {
  const payload = new TextEncoder().encode('export const pipeline = () => "ok";');
  const expected = { size: payload.byteLength, sha256: sha256(payload) };

  const ok = await fetchVerifiedBytes('https://cdn.jsdelivr.net/test.js', expected, async () => new Response(payload, { status: 200 }));
  assert.deepEqual(ok, payload);

  const tampered = new Uint8Array(payload);
  tampered[0] = tampered[0]! ^ 1;
  await assert.rejects(
    () => fetchVerifiedBytes('https://cdn.jsdelivr.net/test.js', expected, async () => new Response(tampered, { status: 200 })),
    /SHA-256 mismatch/,
  );

  const oversized = new Uint8Array(payload.byteLength + 10);
  await assert.rejects(
    () => fetchVerifiedBytes('https://cdn.jsdelivr.net/test.js', expected, async () => new Response(oversized, { status: 200 })),
    /exceeded expected/,
  );

  const truncated = payload.slice(0, 5);
  await assert.rejects(
    () => fetchVerifiedBytes('https://cdn.jsdelivr.net/test.js', expected, async () => new Response(truncated, { status: 200 })),
    /Expected \d+ bytes, got 5/,
  );

  const manifest: RuntimeManifestShape = {
    schema: 1,
    transformers: {
      package: '@huggingface/transformers',
      version: '4.4.0',
      file: 'dist/transformers.min.js',
      size: expected.size,
      sha256: expected.sha256,
      urls: [
        'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/dist/transformers.min.js',
        'https://unpkg.com/@huggingface/transformers@4.4.0/dist/transformers.min.js',
      ],
    },
    onnxruntimeWeb: {
      package: 'onnxruntime-web',
      version: '1.31.1',
      baseUrls: ['https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'],
      files: {
        'ort.mjs': { size: 3, sha256: sha256(new Uint8Array([1, 2, 3])) },
        'ort.wasm': { size: 4, sha256: sha256(new Uint8Array([0, 97, 115, 109])) },
      },
    },
  };

  let created = 0;
  let revoked = 0;
  const res = await importVerifiedRuntime(manifest, {
    fetchImpl: async (url) => new Response(new URL(url).hostname === 'cdn.jsdelivr.net' ? tampered : payload, { status: 200 }),
    createObjectUrl: () => `blob:test-${++created}`,
    revokeObjectUrl: () => {
      revoked++;
    },
    importModule: async () => ({ pipeline: () => 'ok', env: {} }),
  });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(new URL(res.sourceUrl).hostname, 'unpkg.com');
  assert.equal(created, 1);
  assert.equal(revoked, 1);

  let wasmCreated = 0;
  const wasmRevoked: string[] = [];
  const ortPaths = {
    mjs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.mjs',
    wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm',
  };
  const ortMjsBytes = new Uint8Array([1, 2, 3]);
  const ortWasmBytes = new Uint8Array([0, 97, 115, 109]);
  const okWasm = await resolveVerifiedWasmUrls(ortPaths, manifest, {
    fetchImpl: async (url) => new Response(url.endsWith('.mjs') ? ortMjsBytes : ortWasmBytes, { status: 200 }),
    createObjectUrl: () => `blob:wasm-${++wasmCreated}`,
    revokeObjectUrl: (u) => {
      wasmRevoked.push(u);
    },
  });
  assert.equal(okWasm.matched, true);
  if (okWasm.matched && okWasm.ok) {
    okWasm.release();
    okWasm.release();
    assert.deepEqual(wasmRevoked, ['blob:wasm-1', 'blob:wasm-2']);
  } else {
    assert.fail('expected verified WASM URLs with release callback');
  }

  const badWasm = await resolveVerifiedWasmUrls(ortPaths, manifest, {
    fetchImpl: async () => new Response(new Uint8Array([9, 9, 9]), { status: 200 }),
    createObjectUrl: () => 'blob:bad',
    revokeObjectUrl: () => {},
  });
  assert.deepEqual(badWasm.matched, true);
  if (badWasm.matched) assert.equal(badWasm.ok, false);
});

test('C-01: committed ai-runtime-manifest.json matches local dist pins and worker document script-src drops CDNs', async () => {
  const manifest = JSON.parse(read('src/data/ai-runtime-manifest.json')) as RuntimeManifestShape;
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.transformers.file, 'dist/transformers.min.js', 'runtime bundle must be self-contained for blob: URL import');
  assert.ok(manifest.transformers.urls.length >= 2);
  for (const url of manifest.transformers.urls) {
    assert.equal(new URL(url).hostname === 'esm.sh', false, 'mutable esm.sh wrapper must not be used for runtime import');
  }
  const generated = (await buildRuntimeManifest()) as RuntimeManifestShape;
  assert.deepEqual(manifest, generated, 'committed ai-runtime-manifest.json must match installed node_modules pins');
  const bundlePath = resolve(ROOT, 'node_modules', manifest.transformers.package, manifest.transformers.file);
  const bundleBytes = readFileSync(bundlePath);
  const capturedBlobs = new Map<string, Blob>();
  let revokedBlob: string | null = null;
  const linked = await importVerifiedRuntime(manifest, {
    fetchImpl: async () => new Response(bundleBytes, { status: 200 }),
    createObjectUrl: (blob) => {
      const id = 'blob:real-runtime-test';
      capturedBlobs.set(id, blob);
      return id;
    },
    revokeObjectUrl: (url) => {
      revokedBlob = url;
    },
    importModule: async (blobUrl) => {
      const blob = capturedBlobs.get(blobUrl);
      assert.ok(blob, 'expected verified blob for module linking test');
      const dataUrl = `data:text/javascript;base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
      return import(dataUrl);
    },
  });
  assert.equal(linked.ok, true, 'real pinned runtime artifact must verify and link with zero external bare imports');
  if (linked.ok) {
    const mod = linked.mod as { pipeline?: unknown; env?: unknown };
    assert.equal(typeof mod.pipeline, 'function');
    assert.equal(typeof mod.env, 'object');
  }
  assert.equal(revokedBlob, 'blob:real-runtime-test');
  const workerSrc = read('worker/index.ts');
  const scriptSrcLine = workerSrc.split(/\r?\n/).find((line) => line.includes('script-src ')) ?? '';
  for (const host of ['esm.sh', 'cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'unpkg.com']) {
    assert.equal(scriptSrcLine.includes(host), false, `document script-src must not include ${host}`);
  }
  assert.equal(read('src/lib/ai-worker.ts').includes('esm.sh'), false);
  assert.equal(read('src/lib/taste/embedding-worker.ts').includes('esm.sh'), false);
});

test('C-01: createEngine fails closed when ONNX WASM verification deps are omitted', async () => {
  const posts: Array<{ type: string; result?: { attempts?: Array<{ stage?: string; kind?: string }> } }> = [];
  const engine = createEngine({
    post: (msg) => posts.push(msg as { type: string; result?: { attempts?: Array<{ stage?: string; kind?: string }> } }),
    detect: async () => ({ deviceMemoryGb: 8, cores: 8, mobile: false, webgpuAdapter: false, crossOriginIsolated: false, webgpuApi: false }),
    importRuntime: async () => ({
      pipeline: async () => [],
      env: {
        backends: {
          onnx: {
            wasm: {
              wasmPaths: {
                mjs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.mjs',
                wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm',
              },
            },
          },
        },
      },
    }),
    baseFetch: async () => {
      throw new Error('must not probe unverified CDN host');
    },
    cacheStorage: undefined,
    manifest: { schema: 1, generatedAt: null, models: {} },
    modelHost: `${ORIGIN}/models/`,
    now: () => Date.now(),
    isOffline: () => false,
  });
  await engine.handle({ type: 'load', mode: 'balanced' });
  const err = posts.at(-1);
  assert.equal(err?.type, 'error');
  assert.equal(err?.result?.attempts?.[0]?.kind, 'integrity');
});

test('C-02: deploy helper avoids npx and shell: true, and rejects unsafe SENTRY_RELEASE values', () => {
  const src = read('scripts/sentry-worker-sourcemaps.mjs');
  assert.equal(src.includes("'npx'"), false, 'must invoke local node_modules binaries directly');
  assert.equal(src.includes('shell: true'), false, 'must never enable shell interpolation');
  assert.equal(src.includes('process.platform === \'win32\''), false, 'must not toggle shell on Windows');
  assert.equal(validateRelease('moodsift@1.15.0'), 'moodsift@1.15.0');
  assert.equal(validateRelease('org/moodsift+sha123_abc-1'), 'org/moodsift+sha123_abc-1');
  for (const bad of ['', '1.0 & calc.exe', '1.0;rm -rf /', '1.0$(whoami)', 'a..b', '1.0\n2.0']) {
    assert.throws(() => validateRelease(bad), `expected reject for ${bad}`);
  }
});

test('C-03: all GitHub Actions workflows are SHA-pinned with no pull_request_target', () => {
  const workflowsDir = resolve(ROOT, '.github/workflows');
  const files = readdirSync(workflowsDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  assert.ok(files.length >= 4);
  const fullShaActionRe = /^[^@\s]+@[0-9a-f]{40}$/i;
  const pinnedDockerRe = /^docker:\/\/.+@sha256:[0-9a-f]{64}$/i;
  let externalActionCount = 0;
  for (const file of files) {
    const content = readFileSync(resolve(workflowsDir, file), 'utf8');
    assert.equal(content.includes('pull_request_target'), false, `${file} must not use pull_request_target`);
    for (const rawLine of content.split(/\r?\n/)) {
      if (/^\s*#/.test(rawLine)) continue;
      const match = rawLine.match(/^\s*(?:-\s*)?uses:\s*(.+)$/);
      if (!match) continue;
      const ref = match[1]!.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
      if (ref.startsWith('./')) continue;
      if (ref.startsWith('docker://')) {
        assert.match(ref, pinnedDockerRe, `${file} contains unpinned Docker action reference: ${ref}`);
        continue;
      }
      externalActionCount += 1;
      assert.match(ref, fullShaActionRe, `${file} contains non-40-hex-SHA action reference: ${ref}`);
    }
  }
  assert.ok(externalActionCount > 0, 'expected to inspect at least one external GitHub Action reference');
});

test('C-04: OMDb proxy never caches unvalidated HEAD 200 responses while GET Response=True caches 24h', async () => {
  const url = new URL(`${ORIGIN}/api/omdb?t=Nonexistent&y=2099`);
  const headRes = await handleOmdbProxy(
    new Request(url.toString(), { method: 'HEAD' }),
    url,
    { OMDB_KEY: 'dummy' },
    { fetchImpl: async () => new Response(null, { status: 200, headers: { 'Content-Type': 'application/json' } }) },
  );
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('Cache-Control'), 'no-store');

  const getOk = await handleOmdbProxy(
    new Request(url.toString()),
    url,
    { OMDB_KEY: 'dummy' },
    { fetchImpl: async () => new Response('{"Response":"True"}', { status: 200, headers: { 'Content-Type': 'application/json' } }) },
  );
  assert.equal(getOk.headers.get('Cache-Control'), 'public, max-age=86400, s-maxage=86400');

  const missUrl = new URL(`${ORIGIN}/api/omdb?t=Nonexistent&y=2098`);
  const getFalse = await handleOmdbProxy(
    new Request(missUrl.toString()),
    missUrl,
    { OMDB_KEY: 'dummy' },
    { fetchImpl: async () => new Response('{"Response":"False","Error":"Movie not found!"}', { status: 200 }) },
  );
  assert.equal(getFalse.headers.get('Cache-Control'), 'no-store');
});

test('C-05: profile import caps watchlist length, truncates profile id, and drops invalid/fractional IDs', () => {
  mockLocalStorage(new Map<string, string>());
  const makeBackup = (id: string, entries: Array<Record<string, unknown>>) =>
    parseTasteMemoryImport(
      JSON.stringify({
        format: EXPORT_FORMAT,
        formatVersion: 1,
        profile: {
          version: 1,
          id,
          displayName: 'Test',
          avatarColor: '#a78bfa',
          createdAt: 1,
          lastVisitAt: 1,
          history: [],
          watchlist: entries,
        },
      }),
    );
  try {
    __resetInMemoryStateForTests();
    const watchlist = [
      { id: 1.5, tmdbType: 'movie', title: 'Fractional', year: 2020, posterPath: null, addedAt: 999999 },
      { id: 0, tmdbType: 'movie', title: 'Zero', year: 2020, posterPath: null, addedAt: 999999 },
      { id: Number.MAX_SAFE_INTEGER + 10, tmdbType: 'movie', title: 'Unsafe', year: 2020, posterPath: null, addedAt: 999999 },
      ...Array.from({ length: 1600 }, (_, i) => ({
        id: i + 1,
        tmdbType: 'movie',
        title: `Saved ${i + 1}`,
        year: 2020,
        posterPath: null,
        addedAt: i + 1,
      })),
    ];
    const parsed = makeBackup('x'.repeat(10_000), watchlist);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.preview.profile.id.length, 64);
    assert.equal(parsed.preview.profile.watchlist.length, 1500);
    assert.equal(parsed.preview.trimmedWatchlist, 100);
    assert.equal(parsed.preview.profile.watchlist[0]!.id, 1600, 'newest addedAt entries must be kept');
    assert.equal(parsed.preview.profile.watchlist.every((w) => Number.isSafeInteger(w.id) && w.id > 0), true);

    const futureImport = makeBackup('future', [
      { id: 88888, tmdbType: 'movie', title: 'Far Future', year: 2026, posterPath: null, addedAt: Date.now() + 365 * 86_400_000 },
    ]);
    assert.equal(futureImport.ok, true);
    if (futureImport.ok) {
      assert.ok(futureImport.preview.profile.watchlist[0]!.addedAt <= Date.now(), 'future addedAt must be clamped to now');
    }

    applyTasteMemoryImport(parsed.preview.profile, 'replace');
    const merged = makeBackup('incoming', [
      { id: 99999, tmdbType: 'tv', title: 'Newest', year: 2025, posterPath: null, addedAt: 5000 },
      { id: 99998, tmdbType: 'movie', title: 'Older New', year: 2020, posterPath: null, addedAt: 10 },
      { id: 99997, tmdbType: 'movie', title: 'Oldest New', year: 2020, posterPath: null, addedAt: 5 },
      { id: 1600, tmdbType: 'movie', title: 'Duplicate Existing', year: 2020, posterPath: null, addedAt: 1600 },
    ]);
    assert.equal(merged.ok, true);
    if (merged.ok) {
      const impact = previewWatchlistMerge(merged.preview.profile.watchlist);
      assert.deepEqual(impact, { removedFromCurrent: 1, removedFromBackup: 2 });
      const beforeIds = new Set(getProfile().watchlist.map((w) => `${w.tmdbType}:${w.id}`));
      applyTasteMemoryImport(merged.preview.profile, 'merge');
      const afterIds = new Set(getProfile().watchlist.map((w) => `${w.tmdbType}:${w.id}`));
      const actuallyRemovedFromCurrent = [...beforeIds].filter((k) => !afterIds.has(k)).length;
      assert.equal(actuallyRemovedFromCurrent, impact.removedFromCurrent);
      assert.equal(getProfile().watchlist.length, 1500);
      assert.equal(getProfile().watchlist[0]!.id, 99999);
      assert.equal(afterIds.has('movie:99998'), false);
      assert.equal(afterIds.has('movie:99997'), false);
    }
  } finally {
    restoreLocalStorage();
  }
});

test('C-06: playwright.config.ts keyless build uses scripts/build-e2e-nokey.mjs and VITE_TMDB_DISABLED', () => {
  const cfg = read('playwright.config.ts');
  assert.ok(cfg.includes('node scripts/build-e2e-nokey.mjs'), 'keyless build must reuse build-e2e-nokey.mjs');
  assert.ok(cfg.includes("VITE_TMDB_DISABLED: 'true'"), 'keyless env must set VITE_TMDB_DISABLED');
});

test('C-07: every cinematch/moodsift storage key in src/ is documented in PRIVACY.md and AGENTS.md', () => {
  const privacy = read('PRIVACY.md');
  const agents = read('AGENTS.md');
  const keyRe = /['"]((?:cinematch[-.][a-z0-9.:-]+|moodsift-(?:series-graph:v1|ai-integrity-v1|embeddings)))['"]/g;
  const discovered = new Set<string>();
  for (const file of walkFiles(resolve(ROOT, 'src'), /\.(ts|svelte)$/)) {
    const content = readFileSync(file, 'utf8');
    for (const m of content.matchAll(keyRe)) {
      const k = m[1]!;
      if (k === 'cinematch-appearance') continue; // export format name, not a storage key
      discovered.add(k);
    }
  }
  assert.ok(discovered.size >= 15, `expected >= 15 storage keys, found ${discovered.size}`);
  for (const key of discovered) {
    assert.ok(privacy.includes(key), `PRIVACY.md missing storage key "${key}"`);
    assert.ok(agents.includes(key), `AGENTS.md missing storage key "${key}"`);
  }
});

test('N-01: disallowed Origin requests return 403 without draining IP rate-limit bucket', async () => {
  __resetRateLimitsForTests();
  const assets = { fetch: async () => new Response('ok', { status: 200 }) };
  const env = { ASSETS: assets, ALLOWED_ORIGINS: 'https://allowed.example' };
  const ip = '198.51.100.77';

  // Fire 100 cross-origin requests exceeding the 90-req TMDB bucket capacity.
  for (let i = 0; i < 100; i++) {
    const res = await workerIndex.fetch(
      new Request(`${ORIGIN}/api/tmdb/discover/movie`, {
        headers: { Origin: 'https://evil.example', 'cf-connecting-ip': ip },
      }),
      env,
    );
    assert.equal(res.status, 403);
  }
  // Same-origin request from the same IP must NOT be 429 rate-limited (gets 503 unconfigured instead).
  const legit = await workerIndex.fetch(
    new Request(`${ORIGIN}/api/tmdb/discover/movie`, {
      headers: { Origin: ORIGIN, 'cf-connecting-ip': ip },
    }),
    env,
  );
  assert.notEqual(legit.status, 429, 'blocked foreign Origin must not burn client rate-limit bucket');
  assert.equal(legit.status, 503);
});

test('N-02: double/triple-encoded .map paths return 404 and relay parsers reject traversal corpus', async () => {
  const assets = { fetch: async () => new Response('ok', { status: 200 }) };
  for (const p of ['/assets/app.js.map', '/assets/app.js%2emap', '/assets/app.js%252emap', '/assets/app.js%25252emap', '/assets/app.js%25']) {
    const res = await workerIndex.fetch(new Request(`${ORIGIN}${p}`), { ASSETS: assets });
    assert.equal(res.status, 404, p);
  }
  const badTmdb = ['/api/tmdb/search/%252e%252e', '/api/tmdb/movie/1\\../2', '/api/tmdb/movie//1', '/api/tmdb/discover/person'];
  for (const p of badTmdb) assert.equal(parseTmdbRoute(p).ok, false, p);
  const badImg = ['/api/img/w500/..%2fsecret.jpg', '/api/img/w500/a.jpg.svg', '/api/img/original/a\\b.jpg', '/api/img/w1000/a.jpg'];
  for (const p of badImg) assert.equal(parseImagePath(p).ok, false, p);
  const badSg = ['/api/series-graph/shows/1%252f..', '/api/series-graph/shows/1\\2', '/api/series-graph/shows/-5'];
  for (const p of badSg) assert.equal(parseSeriesGraphRoute(p).ok, false, p);
  const badModel = ['/models/a/b/resolve/main/x', '/models/a/b/resolve/' + '0'.repeat(40) + '/%252e%252e/secret'];
  for (const p of badModel) assert.equal(parseModelPath(p).ok, false, p);
});

test('N-03: client code has exactly one {@html} sink (Icon.svelte) and zero dangerous DOM/eval sinks', () => {
  const htmlSinks: string[] = [];
  const bannedRe = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new\s+Function\b)/;
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
  for (const file of walkFiles(resolve(ROOT, 'src'), /\.(svelte|ts)$/)) {
    const content = readFileSync(file, 'utf8');
    if (content.includes('{@html')) htmlSinks.push(file.replace(ROOT, '').replace(/\\/g, '/'));
    assert.equal(bannedRe.test(stripComments(content)), false, `Disallowed DOM/eval sink found in ${file}`);
  }
  assert.deepEqual(htmlSinks, ['/src/components/ui/Icon.svelte']);
});

test('N-04: Sentry scrubber drops hostile fields, redacts private URLs/paths, and enforces length caps', () => {
  const clean = sanitizeErrorEvent({
    message: 'x'.repeat(2000) + ' https://api.themoviedb.org/3/movie/1?api_key=leak C:\\Users\\bob\\f.csv',
    user: { id: 'secret' },
    extra: { profile: 'MOODPROFILE|3|json|secret' },
    tags: { query: 'private' },
    breadcrumbs: [{ message: 'clicked' }],
    exception: {
      values: Array.from({ length: 12 }, (_, i) => ({
        type: 'Error',
        value: `fail ${i} https://user:pass@example.com/a?token=xyz`,
        stacktrace: { frames: Array.from({ length: 60 }, (_, f) => ({ filename: `file${f}.js?k=v` })) },
      })),
    },
  });
  assert.ok(clean);
  assert.equal('user' in clean, false);
  assert.equal('extra' in clean, false);
  assert.equal('tags' in clean, false);
  assert.equal('breadcrumbs' in clean, false);
  assert.ok((clean.message?.length ?? 0) <= 500);
  assert.equal(clean.message?.includes('leak'), false);
  assert.ok((clean.exception?.values?.length ?? 0) <= 5);
  assert.ok((clean.exception?.values?.[0]?.stacktrace?.frames?.length ?? 0) <= 40);
  assert.equal(clean.exception?.values?.[0]?.value?.includes('token=xyz'), false);
});
