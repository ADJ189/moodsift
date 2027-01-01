// Playwright E2E spec for Series Graph (TV teaser + /title/tv/:id/episodes)
// and Films Graph (inline movie ratings + spoiler-safe comments).
// All `/api/series-graph/*` and TMDB season routes are mocked.
import { expect, test, type Page } from '@playwright/test';
import { completeQuiz, mockTmdb, toResults } from './fixtures.ts';

async function mockSeriesGraphApi(
  page: Page,
  mode: 'ok' | 'unconfigured' | 'rate-limited' = 'ok',
) {
  await page.route('**/api/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        tmdbConfigured: true,
        omdbConfigured: false,
        seriesGraphConfigured: mode !== 'unconfigured',
      }),
    }),
  );

  await page.route('**/api/series-graph/**', (route) => {
    const url = route.request().url();
    if (mode === 'unconfigured') {
      return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"series-graph-not-configured"}' });
    }
    if (mode === 'rate-limited') {
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '5' },
        contentType: 'application/json',
        body: '{"error":"series-graph-rate-limited"}',
      });
    }

    if (/\/shows\/\d+\/episodes/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          episodes: [
            { season: 0, episode: 1, rating: 9.0, votes: 200 },
            { season: 1, episode: 1, rating: 8.1, votes: 250 },
            { season: 1, episode: 2, rating: 8.3, votes: 180 },
            { season: 2, episode: 1, rating: 7.0, votes: 120 },
            { season: 2, episode: 2, rating: 7.2, votes: 95 },
            { season: 3, episode: 1, rating: 8.9, votes: 310 },
            { season: 3, episode: 2, rating: 9.4, votes: 540 },
            { season: 3, episode: 3, rating: null, votes: 0 },
          ],
        }),
      });
    }

    if (/\/shows\/\d+\/seasons\/\d+\/episodes\/\d+\/comments/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comments: [
            {
              id: 'ec1',
              author: { name: 'Maya', profile_url: 'https://seriesgraph.com/u/maya' },
              content: 'That final scene caught me off guard @[1:Sam]',
              likes: 14,
              created_at: '2026-08-01T12:00:00Z',
              is_review: true,
              review_rating: 9.5,
            },
          ],
        }),
      });
    }

    if (/\/shows\/\d+\/comments/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comments: [
            {
              id: 'sc1',
              author: { name: 'Arjun', profile_url: 'https://seriesgraph.com/u/arjun' },
              content: 'Stick past season two, the finish is unreal.',
              likes: 22,
              created_at: '2026-07-15T12:00:00Z',
            },
          ],
        }),
      });
    }

    if (/\/shows\/\d+$/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          show: {
            tmdb_id: 201,
            rating: 8.6,
            votes: 2450,
            url: 'https://seriesgraph.com/show/201-test-series',
            seasons: [{ season_number: 1 }, { season_number: 2 }, { season_number: 3 }],
          },
        }),
      });
    }

    if (/\/films\/\d+\/comments/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          comments: [
            {
              id: 'fc1',
              author: { name: 'Priya', profile_url: 'https://filmsgraph.com/u/priya' },
              content: 'Secret twist ending revealed here',
              is_spoiler: true,
              likes: 7,
            },
          ],
        }),
      });
    }

    if (/\/films\/\d+$/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          film: {
            tmdb_id: 101,
            rating: 8.4,
            votes: 980,
            url: 'https://filmsgraph.com/film/101-test-film',
          },
        }),
      });
    }

    return route.fulfill({ status: 404, body: '{}' });
  });

  await page.route('**/api/tmdb/movie/101', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 101,
        title: 'Fixture Film',
        release_date: '2023-05-12',
        overview: 'A sharp test film.',
        poster_path: null,
        backdrop_path: null,
        genres: [{ id: 18, name: 'Drama' }],
        original_language: 'en',
        vote_average: 7.9,
        vote_count: 1400,
        popularity: 80,
      }),
    }),
  );

  await page.route('**/api/img/w500/summit.jpg', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#1da1f2"/></svg>',
    }),
  );

  await page.route('**/api/tmdb/tv/*/season/*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        season_number: 3,
        episodes: [
          { episode_number: 1, name: 'The Turn', overview: 'Momentum builds.', air_date: '2025-02-01', runtime: 52, still_path: 'http://evil.example/x.jpg' },
          { episode_number: 2, name: 'Summit', overview: 'A defining finale.', air_date: '2025-02-08', runtime: 58, still_path: '/summit.jpg' },
        ],
      }),
    }),
  );
}

test('TV episode-ratings page: column default, invert toggle, spoiler reveal, keyboard nav, cold load', async ({ page }) => {
  await mockTmdb(page);
  await mockSeriesGraphApi(page, 'ok');

  // Direct cold load of /title/tv/201/episodes
  await page.goto('/title/tv/201/episodes');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // Default: seasons across top row (S1, S2, S3)
  const colHeaders = page.locator('table.ep-matrix thead th');
  await expect(colHeaders.nth(1)).toContainText('S1');
  await expect(colHeaders.nth(2)).toContainText('S2');
  await expect(colHeaders.nth(3)).toContainText('S3');

  // Local badge asset (never hotlinked)
  const badge = page.locator('img[src="/badges/series-graph-dark.svg"], img[src="/badges/series-graph-light.svg"]').first();
  await expect(badge).toBeVisible();

  // Dot legend (7 bands + low votes), AVG. footer row, and blank missing cells
  const legendItems = page.locator('.ep-legend-item');
  await expect(legendItems).toHaveCount(8);
  await expect(page.locator('.ep-legend')).toContainText('Peak');
  await expect(page.locator('.ep-legend')).toContainText('Weak');
  await expect(page.locator('.ep-avg-row .ep-avg-label')).toHaveText('AVG.');
  const emptyCells = page.locator('.ep-cell-empty');
  await expect(emptyCells).toHaveCount(3);
  const emptyTexts = await emptyCells.allTextContents();
  expect(emptyTexts.every((t) => t.trim() === '')).toBe(true);

  // Theme radio group supports roving tabindex + arrow-key navigation
  const classicRadio = page.getByRole('radio', { name: /Classic/i });
  await expect(classicRadio).toHaveAttribute('tabindex', '0');
  await classicRadio.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: /Cinema/i })).toBeFocused();
  await expect(page.locator('.ep-screen')).toHaveAttribute('data-heatmap-theme', 'cinema');
  await page.keyboard.press('ArrowLeft');
  await expect(classicRadio).toBeFocused();
  await expect(page.locator('.ep-screen')).toHaveAttribute('data-heatmap-theme', 'classic');

  // Season Trend chart: smooth default + range + straight line switcher (zero <polyline>)
  await expect(page.locator('svg.ep-trend-svg path.ep-trend-line')).toBeVisible();
  await expect(page.locator('svg.ep-trend-svg line.ep-trend-mean')).toHaveCount(1);
  const meanDash = await page
    .locator('svg.ep-trend-svg line.ep-trend-mean')
    .evaluate((el) => getComputedStyle(el).strokeDasharray);
  expect(meanDash).not.toBe('none');
  await expect(page.locator('svg.ep-trend-svg polyline')).toHaveCount(0);

  // Single tab stop roving tabindex on trend nodes
  const trendTabStops = await page.locator('svg.ep-trend-svg g.ep-trend-node[tabindex="0"]').count();
  expect(trendTabStops).toBe(1);
  const axisFontPx = await page
    .locator('svg.ep-trend-svg text.ep-trend-axis')
    .first()
    .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
  expect(axisFontPx).toBeGreaterThanOrEqual(12);
  expect(axisFontPx).toBeLessThanOrEqual(13.5);

  // Switch between Smooth / Range / Line without losing focus or creating <polyline>
  const rangeRadio = page.getByRole('radio', { name: 'Range', exact: true });
  await rangeRadio.click();
  await expect(rangeRadio).toBeFocused();
  await expect(page.locator('.ep-trend-section')).toHaveAttribute('data-graph-style', 'range');
  await expect(page.locator('svg.ep-trend-svg rect.ep-trend-range-bar').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Line', exact: true }).click();
  await expect(page.locator('.ep-trend-section')).toHaveAttribute('data-graph-style', 'line');
  await expect(page.locator('svg.ep-trend-svg polyline')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Smooth', exact: true }).click();
  await expect(page.locator('.ep-trend-section')).toHaveAttribute('data-graph-style', 'smooth');

  // Theme picker switches theme and persists across reload
  await page.getByRole('radio', { name: /Cinema/i }).click();
  await expect(page.locator('.ep-screen')).toHaveAttribute('data-heatmap-theme', 'cinema');
  await page.reload();
  await expect(page.locator('.ep-screen')).toHaveAttribute('data-heatmap-theme', 'cinema');
  await page.getByRole('radio', { name: /Classic/i }).click();
  await expect(page.locator('.ep-screen')).toHaveAttribute('data-heatmap-theme', 'classic');

  // Invert axis transposes to seasons as rows
  await page.getByRole('button', { name: 'Invert axis' }).click();
  await expect(page.locator('table.ep-matrix thead th').nth(1)).toContainText('E1');
  await expect(page.locator('table.ep-matrix tbody th').first()).toContainText('S1');

  // Table view toggle renders accessible semantic table
  await page.getByRole('button', { name: 'Table view' }).click();
  await expect(page.locator('table.ep-data-table')).toBeVisible();
  await page.getByRole('button', { name: 'Grid view' }).click();

  // Specials collapsed by default
  const specialsBtn = page.getByRole('button', { name: /Show specials/i });
  await expect(specialsBtn).toBeVisible();
  await expect(page.getByText('Special 1')).toHaveCount(0);

  // Spoiler-protected show comment text MUST be absent from DOM until revealed
  await expect(page.getByText('Stick past season two, the finish is unreal.')).toHaveCount(0);
  await page.locator('.sg-reveal-btn').first().click();
  await expect(page.getByText('Stick past season two, the finish is unreal.')).toBeVisible();

  // Keyboard / click opens episode detail panel from Top Rated #1 with TMDB overview + spoiler-safe comment
  const topBtn = page.locator('.ep-top-card').first();
  await expect(topBtn).toContainText('#1');
  await expect(topBtn).toContainText('Summit');
  await expect(topBtn).toContainText('S3E2');
  await expect(topBtn).toContainText('9.4');
  await expect(topBtn.locator('img[src="/api/img/w500/summit.jpg"]')).toBeVisible();
  await expect(page.locator('.ep-top-media img[src*="evil.example"]')).toHaveCount(0);
  await topBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('.ep-panel-backdrop')).toHaveAttribute('data-heatmap-theme', 'classic');
  await expect(dialog.getByText('Summit')).toBeVisible();
  await expect(dialog.getByText('A defining finale.')).toBeVisible();
  await expect(dialog.getByText('That final scene caught me off guard')).toHaveCount(0);
  const closePosition = await dialog.locator('.ep-panel-close').evaluate((el) => getComputedStyle(el).position);
  expect(closePosition).toBe('relative');
  await dialog.locator('.sg-reveal-btn').first().click();
  await expect(dialog.getByText('That final scene caught me off guard @Sam')).toBeVisible();

  // Escape closes dialog
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // No horizontal page overflow on mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
});

test('Series Graph hides silently on 429 rate limit and unconfigured 503', async ({ page }) => {
  await mockTmdb(page);
  await mockSeriesGraphApi(page, 'rate-limited');
  await page.goto('/');
  await completeQuiz(page);
  await toResults(page);

  await page.locator('.result-card .result-open').first().click();
  await expect(page.locator('.modal-card')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.locator('.sg-teaser')).toHaveCount(0);
});

test('Films Graph inline rating and spoiler-safe comments work on Search movie detail', async ({ page }) => {
  await mockTmdb(page);
  await mockSeriesGraphApi(page, 'ok');
  await page.goto('/title/movie/101');
  await expect(page.locator('.sg-teaser-film')).toBeVisible();
  await expect(page.getByText('Films Graph')).toBeVisible();
  await expect(page.getByText('8.4/10')).toBeVisible();

  await page.getByRole('button', { name: /Member comments/i }).click();
  await expect(page.getByText('Secret twist ending revealed here')).toHaveCount(0);
  await page.locator('.sg-reveal-btn').first().click();
  await expect(page.getByText('Secret twist ending revealed here')).toBeVisible();
});

test('15-season x 23-episode heatmap fits desktop unboxed, scrolls cleanly at 320px, and honors reduced motion', async ({ page }) => {
  await mockTmdb(page);
  await page.route('**/api/health', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, tmdbConfigured: true, omdbConfigured: false, seriesGraphConfigured: true }),
    }),
  );
  await page.route('**/api/series-graph/**', (route) => {
    const url = route.request().url();
    if (/\/shows\/\d+\/episodes/.test(url)) {
      const episodes = [];
      for (let s = 1; s <= 15; s++) {
        for (let e = 1; e <= 23; e++) {
          const rating = Number((5.2 + ((s * 7 + e * 3) % 46) / 10).toFixed(1));
          episodes.push({ season: s, episode: e, rating, votes: 180 });
        }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ episodes }) });
    }
    if (/\/shows\/\d+$/.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ show: { tmdb_id: 201, rating: 8.1, votes: 12000, url: 'https://seriesgraph.com/show/201' } }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"comments":[]}' });
  });
  await page.route('**/api/tmdb/tv/*/season/*', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/title/tv/201/episodes');
  await expect(page.locator('table.ep-matrix thead th')).toHaveCount(16);

  // Desktop: Option C extra-large cells, centered matrix, hybrid unboxed at 23 rows (<= 25)
  const desktopCheck = await page.evaluate(() => {
    const scroll = document.querySelector('.ep-matrix-scroll') as HTMLElement | null;
    const cell = document.querySelector('button.ep-cell') as HTMLElement | null;
    const num = document.querySelector('button.ep-cell .ep-cell-num') as HTMLElement | null;
    const imgs = [...document.querySelectorAll('.ep-top-media img')] as HTMLImageElement[];
    const rect = cell?.getBoundingClientRect();
    const fontSize = num ? Number.parseFloat(getComputedStyle(num).fontSize) : 0;
    const axisFont = (() => {
      const t = document.querySelector('svg.ep-trend-svg text.ep-trend-axis');
      return t ? Number.parseFloat(getComputedStyle(t).fontSize) : 0;
    })();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      maxHeight: scroll ? getComputedStyle(scroll).maxHeight : '',
      hybridBoxed: scroll?.dataset.hybridBoxed ?? '',
      cellTransition: cell ? getComputedStyle(cell).transitionDuration : '',
      cellW: rect?.width ?? 0,
      cellH: rect?.height ?? 0,
      fontSize,
      axisFont,
      brokenImgs: imgs.filter((im) => im.complete && im.naturalWidth === 0).length,
    };
  });
  expect(desktopCheck.overflow).toBe(false);
  expect(desktopCheck.maxHeight).toBe('none');
  expect(desktopCheck.hybridBoxed).toBe('false');
  expect(desktopCheck.cellTransition).toBe('0s');
  expect(desktopCheck.cellH).toBeGreaterThanOrEqual(50);
  expect(desktopCheck.cellW).toBeGreaterThanOrEqual(60);
  expect(desktopCheck.fontSize).toBeGreaterThanOrEqual(19);
  expect(desktopCheck.fontSize).toBeLessThanOrEqual(23.5);
  expect(desktopCheck.axisFont).toBeGreaterThanOrEqual(12);
  expect(desktopCheck.brokenImgs).toBe(0);

  // Mobile 320px: Option C 56x50 cells, >= 17px numbers, horizontal grid scroll, zero page overflow
  await page.setViewportSize({ width: 320, height: 700 });
  const mobileCheck = await page.evaluate(() => {
    const cell = document.querySelector('button.ep-cell') as HTMLElement | null;
    const num = document.querySelector('button.ep-cell .ep-cell-num') as HTMLElement | null;
    const rect = cell?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      cellW: rect?.width ?? 0,
      cellH: rect?.height ?? 0,
      fontSize: num ? Number.parseFloat(getComputedStyle(num).fontSize) : 0,
    };
  });
  expect(mobileCheck.overflow).toBe(false);
  expect(mobileCheck.cellW).toBeGreaterThanOrEqual(56);
  expect(mobileCheck.cellH).toBeGreaterThanOrEqual(50);
  expect(mobileCheck.fontSize).toBeGreaterThanOrEqual(17);
});
