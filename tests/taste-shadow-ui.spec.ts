import { expect, test } from '@playwright/test';
import { completeQuiz, mockTmdb, openSettings, toResults } from './fixtures';
import {
  AI_MODE_KEY,
  PROFILE_STORAGE_KEY,
  aiModeRecord,
  buildSeededProfile,
  profileRecord,
} from './taste-catalog';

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

  const rate4Btn = modal.getByRole('button', { name: /Rate 4 stars.*Trending Test Film/i });
  const box = await rate4Btn.boundingBox();
  expect(box).not.toBeNull();
  await rate4Btn.click({ position: { x: Math.max(1, Math.floor(box!.width * 0.2)), y: Math.floor(box!.height * 0.5) } });
  await modal.getByRole('button', { name: 'Close watched logger' }).click();
  await expect(page.locator('[data-taste-diagnostics]')).toContainText('1 watched, 1 rated');

  await page.reload();
  const profileTab = page.getByRole('tab', { name: /Profile & Taste/i });
  await expect(profileTab.or(page.getByRole('button', { name: 'Appearance settings', exact: true })).first()).toBeVisible();
  if (!(await profileTab.isVisible())) {
    await openSettings(page);
  }
  await profileTab.click();
  await page.locator('[data-tm="open-logger"]').click();
  const reloadedModal = page.getByRole('dialog', { name: /Log watched & rated titles/i });
  await expect(reloadedModal.getByText('Trending Test Film')).toBeVisible();
  await expect(reloadedModal.getByRole('button', { name: /✓ Watched/ })).toBeVisible();
  await expect(reloadedModal.locator('[data-item="movie:777"]')).toHaveAttribute('aria-label', /3\.5 of 5/);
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

test('Seeded lightweight mode performs zero /models/ requests and shows no download banner', async ({ page }) => {
  const modelRequests: string[] = [];
  await mockTmdb(page);
  await page.route('**/models/**', async (route) => {
    modelRequests.push(route.request().url());
    await route.fulfill({ status: 404, body: 'blocked' });
  });

  const seeded = profileRecord(buildSeededProfile({ persona: 'genre-loyal' }));
  const modeVal = aiModeRecord('lightweight');
  await page.addInitScript(
    ({ profileKey, profileValue, aiKey, aiValue }) => {
      window.localStorage.setItem(profileKey, profileValue);
      window.localStorage.setItem(aiKey, aiValue);
    },
    { profileKey: PROFILE_STORAGE_KEY, profileValue: seeded, aiKey: AI_MODE_KEY, aiValue: modeVal }
  );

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
  await expect(page.getByRole('radio', { name: 'Auto (v1/v2)' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Taste v2' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'v1 fallback' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'v3 shadow' })).toBeVisible();
});
