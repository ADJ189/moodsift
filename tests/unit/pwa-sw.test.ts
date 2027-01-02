// Wave 4 Task 4.3: unit tests verifying public/sw.js strictly bypasses API, model,
// WASM, Range, non-GET, cross-origin, and source-map requests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

const ROOT = resolve(import.meta.dirname, '..', '..');

function loadSwHarness() {
  const src = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
  const listeners = new Map<string, (event: unknown) => void>();
  const context = {
    self: {
      location: { origin: 'https://moodsift.example' },
      skipWaiting: () => {},
      clients: { claim: async () => {} },
      addEventListener: (type: string, cb: (event: unknown) => void) => {
        listeners.set(type, cb);
      },
    },
    caches: {
      open: async () => ({
        addAll: async () => {},
        match: async () => undefined,
        put: async () => {},
      }),
      keys: async () => ['moodsift-shell-v0.1.0', 'moodsift-shell-v1.15.0', 'other-cache'],
      delete: async () => true,
      match: async () => undefined,
    },
    fetch: async () => new Response('ok', { status: 200 }),
    URL,
    Response,
    Request,
  };
  vm.runInNewContext(src, context);
  return { listeners };
}

test('public/sw.js bypasses /api/*, /models/*, /wasm/*, /sw.js, Range, non-GET, and cross-origin requests', () => {
  const { listeners } = loadSwHarness();
  const onFetch = listeners.get('fetch');
  assert.ok(onFetch, 'sw.js must register a fetch listener');

  const mustBypass: Request[] = [
    new Request('https://moodsift.example/api/tmdb/discover/movie'),
    new Request('https://moodsift.example/api/health'),
    new Request('https://moodsift.example/models/qwen/model.onnx'),
    new Request('https://moodsift.example/wasm/moodsift_core.wasm'),
    new Request('https://moodsift.example/sw.js'),
    new Request('https://moodsift.example/assets/app.js.map'),
    new Request('https://moodsift.example/assets/app.js', { headers: { Range: 'bytes=0-99' } }),
    new Request('https://moodsift.example/index.html', { method: 'POST' }),
    new Request('https://cdn.jsdelivr.net/npm/foo.js'),
  ];

  for (const req of mustBypass) {
    let intercepted = false;
    onFetch({
      request: req,
      respondWith: () => {
        intercepted = true;
      },
    });
    assert.equal(intercepted, false, `sw.js must bypass ${req.method} ${req.url}`);
  }
});

test('public/sw.js intercepts same-origin hashed assets and navigation GETs without Range', () => {
  const { listeners } = loadSwHarness();
  const onFetch = listeners.get('fetch');
  assert.ok(onFetch);

  const shouldHandle: Request[] = [
    new Request('https://moodsift.example/assets/index-abc123.js'),
    new Request('https://moodsift.example/'),
    new Request('https://moodsift.example/manifest.webmanifest'),
  ];

  for (const req of shouldHandle) {
    let intercepted = false;
    onFetch({
      request: req,
      respondWith: () => {
        intercepted = true;
      },
    });
    assert.equal(intercepted, true, `sw.js should handle shell/static asset ${req.url}`);
  }
});

test('public/sw.js activate deletes old moodsift-shell-* caches only', async () => {
  const src = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
  const listeners = new Map<string, (event: { waitUntil(p: Promise<unknown>): void }) => void>();
  const deleted: string[] = [];
  const context = {
    self: {
      location: { origin: 'https://moodsift.example' },
      skipWaiting: () => {},
      clients: { claim: async () => {} },
      addEventListener: (type: string, cb: (event: { waitUntil(p: Promise<unknown>): void }) => void) => {
        listeners.set(type, cb);
      },
    },
    caches: {
      keys: async () => ['moodsift-shell-v1.14.0', 'moodsift-shell-v1.15.0', 'moodsift-ai-integrity-v1'],
      delete: async (k: string) => {
        deleted.push(k);
        return true;
      },
    },
    URL,
    Response,
    Request,
  };
  vm.runInNewContext(src, context);
  const onActivate = listeners.get('activate');
  assert.ok(onActivate);

  let waitPromise: Promise<unknown> | null = null;
  onActivate({
    waitUntil: (p) => {
      waitPromise = p;
    },
  });
  await waitPromise;
  assert.deepEqual(deleted, ['moodsift-shell-v1.14.0']);
});
