import { expect, test } from '@playwright/test';
import { completeQuiz, mockTmdb, openSettings, toResults } from './fixtures';

test('Watched toggle, half-star rating, and Settings batch logger persist cleanly', async ({ page }) => {
  await mockTmdb(page);
  await page.route('**/api/tmdb/trending/all/week*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        results: [
          {
            id: 777,
            media_type: 'movie',
            title: 'Trending Test Film',
            release_date: '2024-05-01',
            poster_path: null,
            backdrop_path: null,
            genre_ids: [878, 53],
            original_language: 'en',
            vote_average: 8.1,
            vote_count: 1400,
            popularity: 120,
            overview: 'A slow-burn sci-fi heist across orbital habitats.',
          },
        ],
      }),
    });
  });

  await page.goto('/');
  await openSettings(page);
  await page.getByRole('tab', { name: /Profile & Taste/i }).click();
  const openLogger = page.locator('[data-tm="open-logger"]');
  await expect(openLogger).toBeVisible();
  await openLogger.click();

  const modal = page.getByRole('dialog', { name: /Log watched & rated titles/i });
  await expect(modal).toBeVisible();
  await expect(modal.getByText('Trending Test Film')).toBeVisible();

  await modal.getByRole('button', { name: /^Watched$/ }).first().click();
  await expect(modal.getByRole('button', { name: /✓ Watched/ })).toBeVisible();

  await modal.getByRole('button', { name: /Rate 4 stars.*Trending Test Film/i }).click();
  await modal.getByRole('button', { name: 'Close watched logger' }).click();
  await expect(page.locator('[data-taste-diagnostics]')).toContainText('1 watched, 1 rated');
});

test('Lightweight mode performs zero /models/ requests and shows no download banner', async ({ page }) => {
  const modelRequests: string[] = [];
  await mockTmdb(page);
  await page.route('**/models/**', async (route) => {
    modelRequests.push(route.request().url());
    await route.fulfill({ status: 404, body: 'blocked' });
  });

  await page.addInitScript(() => {
    window.localStorage.setItem('cinematch-local-ai:v1', JSON.stringify({ version: 1, mode: 'lightweight' }));
  });

  await page.goto('/');
  await completeQuiz(page);
  await toResults(page);
  await expect(page.locator('.result-card').first()).toBeVisible();
  await expect(page.locator('[data-taste-banner]')).toHaveCount(0);
  expect(modelRequests).toHaveLength(0);
});

test('Taste Diagnostics exposes Engine v3 selector in Discovery settings', async ({ page }) => {
  await mockTmdb(page);
  await page.goto('/');
  await openSettings(page);
  await page.getByRole('tab', { name: /Discovery/i }).click();
  await expect(page.getByRole('radio', { name: 'Auto (v3/v2)' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Taste v3' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Taste v2' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'v1 fallback' })).toBeVisible();
});
