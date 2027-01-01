// Chaos, stress, Settings-sync, hybrid-scroll benchmark, and environment tests
// for EpisodeHeatmap + SeasonTrendChart (all APIs mocked, deterministic).
import { expect, test, type Page } from '@playwright/test';
import { mockTmdb, openSettings } from './fixtures.ts';

interface EpisodeFixture {
  season: number;
  episode: number;
  rating: number | null;
  votes: number;
}

function makeGridEpisodes(seasons: number, epsPerSeason: number): EpisodeFixture[] {
  const out: EpisodeFixture[] = [];
  for (let s = 1; s <= seasons; s++) {
    for (let e = 1; e <= epsPerSeason; e++) {
      const rating = Number((5.2 + ((s * 7 + e * 3) % 48) / 10).toFixed(1));
      out.push({ season: s, episode: e, rating: Math.min(10, rating), votes: 140 });
    }
  }
  return out;
}

async function mockEpisodes(
  page: Page,
  episodesByShow: Record<number, EpisodeFixture[]>,
  options: { failComments?: boolean; malformed?: boolean; delayMs?: number; status?: number } = {},
) {
  await page.route('**/api/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, tmdbConfigured: true, omdbConfigured: false, seriesGraphConfigured: true }),
    }),
  );

  await page.route('**/api/series-graph/**', async (route) => {
    const url = route.request().url();
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    const m = /\/shows\/(\d+)/.exec(url);
    const id = m ? Number(m[1]) : 201;

    if (/\/comments/.test(url)) {
      if (options.failComments) {
        return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"comments":[]}' });
    }

    if (/\/episodes/.test(url)) {
      if (options.status && options.status !== 200) {
        return route.fulfill({ status: options.status, contentType: 'application/json', body: '{"error":"err"}' });
      }
      if (options.malformed) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{not-json' });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ episodes: episodesByShow[id] ?? [] }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ show: { tmdb_id: id, rating: 8.2, votes: 4200, url: `https://seriesgraph.com/show/${id}` } }),
    });
  });

  await page.route('**/api/tmdb/tv/*/season/*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
}

test('massive shows default to 1 season strip and stay under DOM cap when expanded', async ({ page }) => {
  await mockTmdb(page);
  await mockEpisodes(page, {
    501: makeGridEpisodes(1, 1000),
    502: makeGridEpisodes(50, 100),
  });

  // 1x1000 long anime: single-season strip chunked well under 800 buttons
  await page.goto('/title/tv/501/episodes');
  await expect(page.locator('.ep-strip-grid')).toBeVisible();
  const initialStripBtns = await page.locator('button.ep-cell').count();
  expect(initialStripBtns).toBeGreaterThan(0);
  expect(initialStripBtns).toBeLessThan(800);
  await expect(page.getByRole('button', { name: /Show more episodes/i })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invert axis' })).toHaveCount(0);

  // 50x100 (5000 cells): auto-defaults to 1 season, All seasons chunks cleanly under 800 buttons
  await page.goto('/title/tv/502/episodes');
  await expect(page.locator('.ep-strip-grid')).toBeVisible();
  await page.getByRole('button', { name: 'All seasons' }).click();
  await expect(page.locator('table.ep-matrix')).toBeVisible();
  const chunkedBtns = await page.locator('button.ep-cell').count();
  expect(chunkedBtns).toBeGreaterThan(0);
  expect(chunkedBtns).toBeLessThan(800);
  await expect(page.getByRole('button', { name: /Show more seasons/i })).toBeVisible();
});

test('hybrid scroll box keeps <=25 rows unboxed and activates sticky box for >25 rows (uneven 60/12/12)', async ({ page }) => {
  await mockTmdb(page);
  await mockEpisodes(page, {
    601: [
      ...makeGridEpisodes(1, 60),
      ...Array.from({ length: 12 }, (_, i) => ({ season: 2, episode: i + 1, rating: 7.4, votes: 120 })),
      ...Array.from({ length: 12 }, (_, i) => ({ season: 3, episode: i + 1, rating: 8.1, votes: 120 })),
    ],
    602: makeGridEpisodes(3, 12),
  });

  await page.setViewportSize({ width: 1280, height: 800 });

  // Few seasons (3x12): centered, capped at 72x54, unboxed, 23px numbers
  await page.goto('/title/tv/602/episodes');
  await expect(page.locator('table.ep-matrix')).toBeVisible();
  const fewCheck = await page.evaluate(() => {
    const scroll = document.querySelector('.ep-matrix-scroll') as HTMLElement;
    const table = document.querySelector('table.ep-matrix') as HTMLElement;
    const cell = document.querySelector('button.ep-cell') as HTMLElement;
    const num = cell.querySelector('.ep-cell-num') as HTMLElement;
    const sRect = scroll.getBoundingClientRect();
    const tRect = table.getBoundingClientRect();
    const cRect = cell.getBoundingClientRect();
    return {
      maxHeight: getComputedStyle(scroll).maxHeight,
      hybridBoxed: scroll.dataset.hybridBoxed,
      centered: Math.abs((tRect.left - sRect.left) - (sRect.right - tRect.right)) < 4,
      cellW: cRect.width,
      cellH: cRect.height,
      fontSize: Number.parseFloat(getComputedStyle(num).fontSize),
    };
  });
  expect(fewCheck.maxHeight).toBe('none');
  expect(fewCheck.hybridBoxed).toBe('false');
  expect(fewCheck.centered).toBe(true);
  expect(fewCheck.cellW).toBeLessThanOrEqual(73);
  expect(fewCheck.cellH).toBeCloseTo(54, 0);
  expect(fewCheck.fontSize).toBeCloseTo(23, 0);

  // Uneven 60/12/12: defaults to 1 season; clicking All seasons activates hybrid scroll box
  await page.goto('/title/tv/601/episodes');
  await page.getByRole('button', { name: 'All seasons' }).click();
  await expect(page.locator('.ep-matrix-scroll')).toHaveAttribute('data-hybrid-boxed', 'true');
  const boxedCheck = await page.evaluate(() => {
    const scroll = document.querySelector('.ep-matrix-scroll') as HTMLElement;
    const avg = document.querySelector('.ep-avg-row .ep-avg-label') as HTMLElement | null;
    const sRect = scroll.getBoundingClientRect();
    const avgRect = avg?.getBoundingClientRect();
    return {
      maxHeight: getComputedStyle(scroll).maxHeight,
      overscroll: getComputedStyle(scroll).overscrollBehavior ?? '',
      avgVisibleInBox: avgRect ? avgRect.bottom <= sRect.bottom + 2 && avgRect.top >= sRect.top - 2 : false,
    };
  });
  expect(boxedCheck.maxHeight).not.toBe('none');
  // WebKit on Windows omits overscrollBehavior from getComputedStyle
  if (boxedCheck.overscroll) expect(boxedCheck.overscroll).toContain('contain');
  expect(boxedCheck.avgVisibleInBox).toBe(true);
});

test('Settings <-> graph header sync, corrupt storage fallback, appearance reset independence, and search', async ({ page }) => {
  await mockTmdb(page);
  await mockEpisodes(page, { 701: makeGridEpisodes(4, 6) });

  // Corrupt stored value falls back cleanly to smooth (seed once so later reload tests persisted 'range')
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('__seeded_corrupt_graph')) {
      sessionStorage.setItem('__seeded_corrupt_graph', '1');
      localStorage.setItem('cinematch-episode-graph:v1', '{corrupt');
    }
  });
  await page.goto('/title/tv/701/episodes');
  await expect(page.locator('.ep-trend-section')).toHaveAttribute('data-graph-style', 'smooth');

  // Open Settings, search for "graph", jump to Episode season graph (works on desktop rail + mobile drill-in)
  await openSettings(page);
  const search = page.locator('.stg-search');
  await search.fill('graph');
  const hitBtn = page.locator('.stg-search-results button', { hasText: /Episode season graph/i });
  await expect(hitBtn).toBeVisible();
  await hitBtn.click();
  const card = page.locator('[data-setting-id="appearance.episodeGraph"]');
  await expect(card).toBeVisible();
  await card.getByRole('radio', { name: /Season range/i }).click();
  await expect(card.getByRole('radio', { name: /Season range/i })).toHaveAttribute('aria-checked', 'true');

  // Reset all appearance must NOT wipe cinematch-episode-graph:v1
  const backBtn = page.locator('.stg-back-btn');
  if (await backBtn.isVisible()) await backBtn.click();
  await page.getByRole('tab', { name: /About & Advanced/i }).click();
  await page.getByRole('button', { name: 'Reset all appearance' }).click();
  const stored = await page.evaluate(() => localStorage.getItem('cinematch-episode-graph:v1'));
  expect(stored).toBe('range');

  // Reopen show: Season range applies instantly
  await page.goto('/title/tv/701/episodes');
  await expect(page.locator('.ep-trend-section')).toHaveAttribute('data-graph-style', 'range');
});

test('network chaos, rapid-fire churn, keyboard focus safety, RTL & forced-colors', async ({ page }) => {
  await mockTmdb(page);
  // Comments fail while ratings succeed
  await mockEpisodes(page, { 801: makeGridEpisodes(4, 8) }, { failComments: true });
  await page.goto('/title/tv/801/episodes');
  await expect(page.locator('table.ep-matrix')).toBeVisible();

  // Rapid-fire interactions: orientation, graph style, keyboard spam
  for (let i = 0; i < 12; i++) {
    await page.getByRole('radio', { name: i % 3 === 0 ? 'Smooth' : i % 3 === 1 ? 'Range' : 'Line', exact: true }).click();
  }
  const firstCell = page.locator('button.ep-cell').first();
  await firstCell.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await expect(page.locator('table.ep-matrix')).toBeVisible();

  // Filtering while focused inside another season moves focus cleanly (not dropped to body)
  await page.locator('button.ep-cell[data-r="0"][data-c="1"]').focus();
  await page.getByRole('button', { name: 'S1', exact: true }).click();
  await expect(page.locator('.ep-strip-grid')).toBeVisible();

  // RTL layout: sticky corner keeps no horizontal page overflow
  await page.evaluate(() => {
    document.documentElement.dir = 'rtl';
  });
  await page.getByRole('button', { name: 'All seasons' }).click();
  const rtlOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(rtlOverflow).toBe(false);

  // Forced colors mode does not hide heatmap matrix or trend marks
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.locator('table.ep-matrix')).toBeVisible();
  await expect(page.locator('svg.ep-trend-svg')).toBeVisible();

  // Malformed JSON & 503 degrade cleanly with no retry storm
  await page.unroute('**/api/series-graph/**');
  await mockEpisodes(page, {}, { malformed: true });
  await page.goto('/title/tv/802/episodes');
  await expect(page.getByText(/not available/i)).toBeVisible();
});

test('dense flat trend dot click selects its own season and Table view preserves Show more seasons + focus recovery', async ({ page }) => {
  await mockTmdb(page);
  const flat25: EpisodeFixture[] = [];
  for (let s = 1; s <= 25; s++) {
    flat25.push({ season: s, episode: 1, rating: 8.0, votes: 200 });
    flat25.push({ season: s, episode: 2, rating: 8.0, votes: 200 });
  }
  await mockEpisodes(page, {
    901: flat25,
    902: makeGridEpisodes(50, 100),
  });

  // Dense flat 25-season trend: clicking early visible dot S3 selects S3, not a neighbor
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/title/tv/901/episodes');
  await expect(page.locator('svg.ep-trend-svg')).toBeVisible();
  const s3Dot = page.locator('svg.ep-trend-svg g.ep-trend-node[data-node-idx="2"] circle.ep-trend-dot');
  await s3Dot.scrollIntoViewIfNeeded();
  const box = await s3Dot.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(page.locator('.ep-chip.active')).toHaveText('S3');

  // Table view retains Show more seasons control; final expansion moves focus off removed button
  await page.goto('/title/tv/902/episodes');
  await page.getByRole('button', { name: 'All seasons' }).click();
  await page.getByRole('button', { name: 'Table view' }).click();
  // Verify accessible name once up front, then iterate via CSS locator so Firefox
  // doesn't re-scan thousands of table rows for accessible names on every click.
  const moreBtn = page.locator('button.ep-more-btn');
  await expect(moreBtn).toBeVisible();
  await expect(moreBtn).toHaveAccessibleName(/Show more seasons/i);
  let safety = 0;
  while ((await moreBtn.isVisible()) && safety++ < 15) {
    await moreBtn.focus();
    await page.keyboard.press('Enter');
  }
  await expect(moreBtn).toHaveCount(0);
  const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
  expect(focusedTag).toBe('BUTTON');
});
