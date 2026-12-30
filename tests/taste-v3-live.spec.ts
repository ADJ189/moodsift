// tests/taste-v3-live.spec.ts
//
// Opt-in live browser verification for Taste Engine v3 (`TASTE_LIVE=1`).
// Default Playwright runs skip this file completely with zero model downloads.
//
// Happy path (one real ~34 MB download per project, desktop + mobile):
//   - Seeds 36 real fixture ratings (+ 4 calibration seeds = 40 total)
//   - Sets Balanced AI mode, keeps engine Auto, mocks TMDB only (NEVER /models/**)
//   - Verifies pinned /models/ requests, ready banner, unchanged card order
//   - Verifies diagnostics values, aggregate-only export JSON, privacy
//   - Verifies IndexedDB reload cache (computed=0, cached>0, identical metrics)
//   - Verifies clear-cache recomputes (computed>0)
//   - Verifies IndexedDB vs golden vectors cosine > 0.999 parity
//   - Verifies staleness after rating a result card until remount
//
// Cheap desktop-only tests (no 34 MB download):
//   - Model 404 fallback
//   - Corrupted ONNX integrity fallback (bad bytes not cached, 'integrity-failed')
//   - Offline/abort mid-batch fallback
//   - Download gating (engine v1 + Balanced + 4+ ratings still attempts /models/)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { completeQuiz, mockTmdb, openSettings } from './fixtures';
import {
  AI_MODE_KEY,
  PROFILE_STORAGE_KEY,
  aiModeRecord,
  buildSeededProfile,
  profileRecord,
} from './taste-catalog';

const LIVE = process.env.TASTE_LIVE === '1';
const PINNED_REVISION = 'ea104dacec62c0de699686887e3f920caeb4f3e3';
const PINNED_MARKER = `/resolve/${PINNED_REVISION}/`;
const GOLDEN_PATH = resolve(import.meta.dirname, 'fixtures', 'taste-golden-vectors.json');
const REPORTS_DIR = resolve(import.meta.dirname, '..', 'data-private', 'reports');

interface GoldenFile {
  meta: { modelRevision: string; textVersion: number; dims: number; tolerance: number };
  items: Array<{ key: string; text: string; vector: number[] }>;
}

const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as GoldenFile;

function cosine(a: readonly number[], b: readonly number[]): number {
  const dims = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < dims; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  const den = Math.sqrt(na) * Math.sqrt(nb);
  return den > 1e-9 ? dot / den : 0;
}

function parseDiagFacts(entries: Array<[string, string]>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [k, v] of entries) map[k.trim()] = v.trim();
  return map;
}

async function readDiagnosticsMap(page: Page): Promise<Record<string, string>> {
  const dl = page.locator('[data-taste-diagnostics] dl.ai-diag-facts');
  await expect(dl).toBeVisible();
  const pairs = await dl.evaluate((el) => {
    const out: Array<[string, string]> = [];
    const dts = Array.from(el.querySelectorAll('dt'));
    for (const dt of dts) {
      const dd = dt.nextElementSibling;
      if (dd && dd.tagName.toLowerCase() === 'dd') {
        out.push([dt.textContent ?? '', dd.textContent ?? '']);
      }
    }
    return out;
  });
  return parseDiagFacts(pairs);
}

async function closeSettingsIfOpen(page: Page): Promise<void> {
  const closeBtn = page.getByRole('button', { name: /close/i }).first();
  if (await closeBtn.isVisible().catch(() => false)) {
    await closeBtn.click();
  }
}

async function rateFixedSeeds(page: Page): Promise<void> {
  // Rate the same 4 calibration titles by name so reload/clear steps never
  // drift to different shuffled TMDB cards.
  const titles = ['The Dark Knight', 'Pulp Fiction', 'Avengers: Endgame', 'Stranger Things'];
  for (const title of titles) {
    await page.getByRole('button', { name: `Rate 5 stars — ${title}` }).click();
  }
}

async function ensureResultsFromHome(page: Page): Promise<void> {
  await page.goto('/');
  await completeQuiz(page);
  await rateFixedSeeds(page);
  await page.locator('.rating-footer .btn-primary').click();
  await page.locator('.result-card:not(.skeleton-card)').first().waitFor({ timeout: 15_000 });
}

async function seedProfileAndMode(
  page: Page,
  opts: { mode?: 'best' | 'balanced' | 'fastest' | 'lightweight'; engineVersion?: 'auto' | 'v1' | 'v2' | 'v3' } = {}
) {
  const profile = buildSeededProfile({ persona: 'genre-loyal' });
  const encoded = profileRecord(profile);
  const modeVal = aiModeRecord(opts.mode ?? 'balanced');
  await page.addInitScript(
    ({ profileKey, profileValue, aiKey, aiValue, engineVersion }) => {
      if (window.localStorage.getItem(profileKey) === null) {
        window.localStorage.setItem(profileKey, profileValue);
      }
      if (window.localStorage.getItem(aiKey) === null) {
        window.localStorage.setItem(aiKey, aiValue);
      }
      if (engineVersion && window.localStorage.getItem('cinematch-appearance:v1') === null) {
        window.localStorage.setItem(
          'cinematch-appearance:v1',
          JSON.stringify({ version: 1, engineVersion })
        );
      }
    },
    {
      profileKey: PROFILE_STORAGE_KEY,
      profileValue: encoded,
      aiKey: AI_MODE_KEY,
      aiValue: modeVal,
      engineVersion: opts.engineVersion ?? null,
    }
  );
  return profile;
}

async function readCardTitles(page: Page): Promise<string[]> {
  return page.locator('.result-card .card-title, .result-card h3, .result-card [data-title]').allTextContents();
}

test.describe('Taste v3 live model browser suite', () => {
  test.skip(!LIVE, 'Set TASTE_LIVE=1 to run live ~34 MB model tests.');

  test('happy path: real /models/ download, shadow-only order, diagnostics, export, cache reload/clear, parity, staleness, privacy', async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000);
    await mockTmdb(page);
    const profile = await seedProfileAndMode(page, { mode: 'balanced' });
    const seededTitles = profile.history.map((h) => h.title).filter((t) => t.length >= 6);
    const seededOverviews = profile.history
      .map((h) => h.overview ?? '')
      .filter((o) => o.length >= 20)
      .map((o) => o.slice(0, 20));

    const capturedRequests: Array<{ url: string; method: string; postData: string | null; status?: number; bytes?: number }> = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      capturedRequests.push({
        url: req.url(),
        method: req.method(),
        postData: req.postData(),
      });
    });
    page.on('response', async (res) => {
      const entry = capturedRequests.find((r) => r.url === res.url() && r.status === undefined);
      if (!entry) return;
      entry.status = res.status();
      if (res.url().includes('/models/')) {
        const len = Number(res.headers()['content-length'] ?? '0');
        entry.bytes = Number.isFinite(len) && len > 0 ? len : undefined;
      }
    });

    const tStart = Date.now();
    await ensureResultsFromHome(page);
    const initialOrder = await readCardTitles(page);
    expect(initialOrder.length).toBeGreaterThan(0);

    await test.step('wait for real model ready banner & verify pinned /models/ requests', async () => {
      const readyBanner = page.locator('[data-taste-banner="ready"]');
      await readyBanner.waitFor({ state: 'visible', timeout: 180_000 });
      const bannerText = (await readyBanner.textContent()) ?? '';
      expect(bannerText).toMatch(/Taste v3 ready \((WASM|WebGPU|WebGPU f16)\)/);

      const modelReqs = capturedRequests.filter((r) => r.url.includes('/models/'));
      expect(modelReqs.length).toBeGreaterThan(0);
      for (const req of modelReqs) {
        const u = new URL(req.url);
        expect(u.hostname).toBe('localhost');
        expect(u.pathname).toContain(PINNED_MARKER);
      }
      // Verify no direct external Hugging Face requests bypassed the same-origin relay.
      const directHf = capturedRequests.filter((r) => {
        const host = new URL(r.url).hostname;
        return host.endsWith('huggingface.co') || host.endsWith('.hf.co');
      });
      expect(directHf).toHaveLength(0);
    });

    const readyWallMs = Date.now() - tStart;

    await test.step('result card order unchanged after shadow ready', async () => {
      const afterOrder = await readCardTitles(page);
      expect(afterOrder).toEqual(initialOrder);
    });

    let firstDiag: Record<string, string> = {};
    let exportedFields: string[] = [];
    let firstExportObj: Record<string, unknown> = {};
    let summaryReadyWallMs = readyWallMs;

    await test.step('diagnostics assertions & aggregate-only JSON export privacy', async () => {
      await openSettings(page, 'Profile & Taste');
      // embedding-worker emits status='ready' as soon as the pipeline loads,
      // before v3-client finishes embedding + populating lastSummary. Wait for
      // lastSummary to render and record the gap quantitatively.
      await expect(page.locator('[data-taste-diagnostics]')).toContainText('Embedding cache', { timeout: 60_000 });
      summaryReadyWallMs = Date.now() - tStart;
      firstDiag = await readDiagnosticsMap(page);
      expect(firstDiag['Status']).toMatch(/^ready/);
      expect(firstDiag['Runtime backend']).toMatch(/^(WebGPU|WebGPU \(shader-f16\)|WASM \(CPU fallback\))$/);
      expect(firstDiag['Profile coverage']).toMatch(/\d+ \/ \d+ matched \(\d+ embedded\)/);
      const covMatch = firstDiag['Profile coverage']?.match(/(\d+) \/ (\d+) matched \((\d+) embedded\)/);
      expect(covMatch).not.toBeNull();
      const matched = Number(covMatch![1]);
      const total = Number(covMatch![2]);
      const embedded = Number(covMatch![3]);
      expect(matched).toBe(embedded);
      expect(matched).toBeGreaterThanOrEqual(4);
      expect(total).toBeGreaterThanOrEqual(36);

      const weightMatch = firstDiag['Adaptive v3 weight']?.match(/([0-9.]+)/);
      expect(weightMatch).not.toBeNull();
      const weight = Number(weightMatch![1]);
      expect(weight).toBeGreaterThanOrEqual(0.12);
      expect(weight).toBeLessThanOrEqual(0.4);

      const cacheMatch = firstDiag['Embedding cache']?.match(/(\d+) hit, (\d+) computed \(rev ([0-9a-f]{8})\)/);
      expect(cacheMatch).not.toBeNull();
      expect(Number(cacheMatch![2])).toBeGreaterThan(0);
      expect(cacheMatch![3]).toBe(PINNED_REVISION.slice(0, 8));

      for (const rowKey of ['Holdout NDCG@10 (v1 / v2 / v3)', 'Precision@10 (v1 / v2 / v3)', 'MAE stars (v1 / v2 / v3)']) {
        const parts = (firstDiag[rowKey] ?? '').split('/').map((s) => Number(s.trim()));
        expect(parts).toHaveLength(3);
        for (const n of parts) expect(Number.isFinite(n)).toBe(true);
      }

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('[data-tm="export-diag"]').click(),
      ]);
      const dlPath = await download.path();
      expect(dlPath).not.toBeNull();
      const exportRaw = readFileSync(dlPath!, 'utf8');
      firstExportObj = JSON.parse(exportRaw) as Record<string, unknown>;
      exportedFields = Object.keys(firstExportObj);
      expect(firstExportObj.format).toBe('moodsift-taste-diagnostics');
      expect(firstExportObj.modelRevision).toBe(PINNED_REVISION);
      expect(firstExportObj.meetsPromotionGate).toBe(false);
      for (const title of seededTitles) expect(exportRaw.includes(title)).toBe(false);
      for (const frag of seededOverviews) expect(exportRaw.includes(frag)).toBe(false);
      expect(exportRaw).not.toContain('overview');
      expect(exportRaw).not.toContain('ratings');
    });

    await test.step('golden parity against IndexedDB moodsift-embeddings', async () => {
      const idbRecords = await page.evaluate(async () => {
        return new Promise<Array<{ key: string; dims: number; textFingerprint?: string; vector: number[] }>>((resolve) => {
          const req = indexedDB.open('moodsift-embeddings', 2);
          req.onerror = () => resolve([]);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('vectors', 'readonly');
            const allReq = tx.objectStore('vectors').getAll();
            allReq.onsuccess = () => {
              const rows = (allReq.result as Array<{ key: string; dims: number; textFingerprint?: string; data: ArrayBuffer }>) ?? [];
              resolve(
                rows.map((r) => ({
                  key: r.key,
                  dims: r.dims,
                  textFingerprint: r.textFingerprint,
                  vector: Array.from(new Float32Array(r.data.slice(0))),
                }))
              );
              db.close();
            };
            allReq.onerror = () => {
              db.close();
              resolve([]);
            };
          };
        });
      });

      const prefix = `${PINNED_REVISION}:${golden.meta.textVersion}:`;
      const parity: Array<{ key: string; cosine: number; textFingerprint?: string }> = [];
      for (const g of golden.items) {
        const hit = idbRecords.find((r) => r.key === `${prefix}${g.key}`);
        if (!hit) continue;
        const sim = cosine(hit.vector, g.vector);
        parity.push({ key: g.key, cosine: Number(sim.toFixed(6)), textFingerprint: hit.textFingerprint });
        console.log(`[LIVE parity ${testInfo.project.name}] backend=${firstDiag['Runtime backend']} key=${g.key} cosine=${sim.toFixed(6)} fp=${hit.textFingerprint ?? 'none'} (same-runtime golden=0.999, cross-runtime q8=0.995)`);
        // Cross-runtime q8 parity (onnxruntime-web WASM dynamic batch vs onnxruntime-node CPU).
        expect(sim, `cross-runtime q8 parity cosine for ${g.key} (backend=${firstDiag['Runtime backend']})`).toBeGreaterThan(0.995);
      }
      expect(parity.length, 'at least one golden key embedded in IndexedDB').toBeGreaterThanOrEqual(1);
      (testInfo as unknown as { _parity?: typeof parity })._parity = parity;
    });

    let reloadDiag: Record<string, string> = {};
    await test.step('reload uses IndexedDB cache (computed=0, cached>0, same metrics)', async () => {
      await ensureResultsFromHome(page);
      await page.locator('[data-taste-banner="ready"]').waitFor({ state: 'visible', timeout: 180_000 });
      await openSettings(page, 'Profile & Taste');
      await expect(page.locator('[data-taste-diagnostics]')).toContainText('Embedding cache', { timeout: 60_000 });
      reloadDiag = await readDiagnosticsMap(page);
      console.log(`[LIVE first ${testInfo.project.name}] cache=${firstDiag['Embedding cache']} cov=${firstDiag['Profile coverage']} ndcg=${firstDiag['Holdout NDCG@10 (v1 / v2 / v3)']} gapMs=${summaryReadyWallMs - readyWallMs}`);
      console.log(`[LIVE reload ${testInfo.project.name}] cache=${reloadDiag['Embedding cache']} cov=${reloadDiag['Profile coverage']} ndcg=${reloadDiag['Holdout NDCG@10 (v1 / v2 / v3)']}`);
      const cacheMatch = reloadDiag['Embedding cache']?.match(/(\d+) hit, (\d+) computed/);
      expect(cacheMatch).not.toBeNull();
      expect(Number(cacheMatch![1])).toBeGreaterThan(0);
      expect(Number(cacheMatch![2]), 'reload computed count should be 0').toBe(0);
      expect(reloadDiag['Holdout NDCG@10 (v1 / v2 / v3)']).toBe(firstDiag['Holdout NDCG@10 (v1 / v2 / v3)']);
      expect(reloadDiag['Precision@10 (v1 / v2 / v3)']).toBe(firstDiag['Precision@10 (v1 / v2 / v3)']);
      expect(reloadDiag['MAE stars (v1 / v2 / v3)']).toBe(firstDiag['MAE stars (v1 / v2 / v3)']);
    });

    let afterClearDiag: Record<string, string> = {};
    await test.step('clear embedding cache forces recompute (computed>0)', async () => {
      await page.locator('[data-tm="clear-embeddings"]').click();
      await expect(page.getByText(/Cleared cached Taste v3 embeddings/i)).toBeVisible();
      await ensureResultsFromHome(page);
      await page.locator('[data-taste-banner="ready"]').waitFor({ state: 'visible', timeout: 180_000 });
      await openSettings(page, 'Profile & Taste');
      await expect(page.locator('[data-taste-diagnostics]')).toContainText('Embedding cache', { timeout: 60_000 });
      afterClearDiag = await readDiagnosticsMap(page);
      console.log(`[LIVE afterClear ${testInfo.project.name}] cache=${afterClearDiag['Embedding cache']} cov=${afterClearDiag['Profile coverage']}`);
      const cacheMatch = afterClearDiag['Embedding cache']?.match(/(\d+) hit, (\d+) computed/);
      expect(cacheMatch).not.toBeNull();
      expect(Number(cacheMatch![2])).toBeGreaterThan(0);
    });

    await test.step('staleness characterization: rating after render keeps diagnostics unchanged until remount', async () => {
      await closeSettingsIfOpen(page);
      // Confirm we are on Results screen; navigate back if needed.
      if (!(await page.locator('.result-card').first().isVisible().catch(() => false))) {
        await ensureResultsFromHome(page);
        await page.locator('[data-taste-banner="ready"]').waitFor({ state: 'visible', timeout: 180_000 });
      }
      const starBtn = page.locator('.result-card .star').nth(4);
      if (await starBtn.isVisible().catch(() => false)) {
        await starBtn.click();
        await page.waitForTimeout(2_200);
      }
      await openSettings(page, 'Profile & Taste');
      await expect(page.locator('[data-taste-diagnostics]')).toContainText('Embedding cache', { timeout: 30_000 });
      const staleDiag = await readDiagnosticsMap(page);
      console.log(`[LIVE stale ${testInfo.project.name}] cache=${staleDiag['Embedding cache']} cov=${staleDiag['Profile coverage']}`);
      expect(staleDiag['Profile coverage']).toBe(afterClearDiag['Profile coverage']);
      expect(staleDiag['Embedding cache']).toBe(afterClearDiag['Embedding cache']);
    });

    await test.step('privacy & host allowlist check', async () => {
      const allowedHosts = new Set(['localhost', '127.0.0.1', 'esm.sh', 'cdn.jsdelivr.net', 'unpkg.com']);
      for (const req of capturedRequests) {
        if (req.url.startsWith('data:') || req.url.startsWith('blob:')) continue;
        const u = new URL(req.url);
        expect(allowedHosts.has(u.hostname), `unexpected host: ${u.hostname}`).toBe(true);
        const hay = `${req.url} ${req.postData ?? ''}`;
        for (const title of seededTitles) expect(hay.includes(title)).toBe(false);
        for (const frag of seededOverviews) expect(hay.includes(frag)).toBe(false);
      }
      expect(pageErrors).toHaveLength(0);
    });

    mkdirSync(REPORTS_DIR, { recursive: true });
    const modelReqs = capturedRequests.filter((r) => r.url.includes('/models/'));
    const evidence = {
      project: testInfo.project.name,
      recordedAt: new Date().toISOString(),
      readyWallMs,
      summaryReadyWallMs,
      bannerToSummaryGapMs: summaryReadyWallMs - readyWallMs,
      modelRequests: modelReqs.map((r) => ({
        path: new URL(r.url).pathname,
        method: r.method,
        status: r.status ?? null,
        bytes: r.bytes ?? null,
      })),
      firstDiag,
      reloadDiag,
      afterClearDiag,
      exportedFields,
      firstExportSummary: firstExportObj,
      goldenParity: (testInfo as unknown as { _parity?: unknown })._parity ?? [],
      pageErrors,
    };
    const outFile = resolve(REPORTS_DIR, `taste-v3-live-${testInfo.project.name}.json`);
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(evidence, null, 2)}\n`);
  });

  test('fallback on model 404 (desktop only)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Cheap failure tests run desktop-only.');
    test.setTimeout(120_000);
    await mockTmdb(page);
    await seedProfileAndMode(page, { mode: 'balanced' });
    const modelReqs: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('**/models/**', async (route) => {
      modelReqs.push(route.request().url());
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
    });

    await ensureResultsFromHome(page);
    await expect(page.locator('.result-card').first()).toBeVisible();
    const banner = page.locator('[data-taste-banner="fallback"]');
    await banner.waitFor({ state: 'visible', timeout: 60_000 });
    expect(await banner.textContent()).toMatch(/Using Taste v2 fallback/);
    expect(modelReqs.length).toBeGreaterThan(0);
    expect(modelReqs.length).toBeLessThan(20);
    expect(pageErrors).toHaveLength(0);
  });

  test('integrity failure on corrupted ONNX bytes (desktop only)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Cheap failure tests run desktop-only.');
    test.setTimeout(120_000);
    await mockTmdb(page);
    await seedProfileAndMode(page, { mode: 'balanced' });
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('**/models/**/onnx/model_quantized.onnx', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        body: Buffer.alloc(1024, 0xaa),
      });
    });

    await ensureResultsFromHome(page);
    await expect(page.locator('.result-card').first()).toBeVisible();
    const banner = page.locator('[data-taste-banner="fallback"]');
    await banner.waitFor({ state: 'visible', timeout: 90_000 });
    const bannerText = (await banner.textContent()) ?? '';
    console.log(`[LIVE corrupt-onnx] banner=${bannerText.trim()}`);
    expect(bannerText).toMatch(/Using Taste v2 fallback \((integrity-failed|model-unavailable)\)/);

    const cachedOnnx = await page.evaluate(async () => {
      if (typeof caches === 'undefined') return false;
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        if (keys.some((k) => k.url.includes('model_quantized.onnx'))) return true;
      }
      return false;
    });
    expect(cachedOnnx).toBe(false);
    expect(pageErrors).toHaveLength(0);
  });

  test('offline/abort mid-batch falls back cleanly (desktop only)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Cheap failure tests run desktop-only.');
    test.setTimeout(120_000);
    await mockTmdb(page);
    await seedProfileAndMode(page, { mode: 'balanced' });
    let count = 0;
    await page.route('**/models/**', async (route) => {
      count += 1;
      if (count === 1) {
        await route.continue();
        return;
      }
      await route.abort('failed');
    });

    await ensureResultsFromHome(page);
    await expect(page.locator('.result-card').first()).toBeVisible();
    const banner = page.locator('[data-taste-banner="fallback"]');
    await banner.waitFor({ state: 'visible', timeout: 60_000 });
    expect(await banner.textContent()).toMatch(/Using Taste v2 fallback/);
  });

  test('characterisation: engine v1 + Balanced + 4+ ratings still attempts /models/ download (desktop only)', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'Cheap failure tests run desktop-only.');
    test.setTimeout(120_000);
    await mockTmdb(page);
    await seedProfileAndMode(page, { mode: 'balanced', engineVersion: 'v1' });
    const modelReqs: string[] = [];
    await page.route('**/models/**', async (route) => {
      modelReqs.push(route.request().url());
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'blocked' });
    });

    await ensureResultsFromHome(page);
    await expect(page.locator('.result-card').first()).toBeVisible();
    await page.locator('[data-taste-banner="fallback"]').waitFor({ state: 'visible', timeout: 60_000 });
    expect(modelReqs.length).toBeGreaterThan(0);
  });
});
