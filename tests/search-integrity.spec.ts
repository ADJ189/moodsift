import { expect, mockSearchResults, test } from './fixtures';

test.describe('SearchStage integrity & IMDb-style facets', () => {
  test('renders unified SearchStage, runs director & title searches through /api/tmdb/*, and stays clear of horizontal overflow', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, motion: 'off', particles: 'off' }));
    });
    const { calls } = await mockSearchResults(page);
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await expect(input).toBeVisible();
    await input.fill('midnight');
    await input.press('Enter');
    await expect(page.locator('#search-stage-results')).toBeVisible();
    expect(calls.some((c) => c.includes('/api/tmdb/search/multi'))).toBe(true);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });

  test('shows parsed IMDb-style filter chips and clears cleanly', async ({ page }) => {
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await input.fill('director:"Denis Villeneuve" genre:scifi year:2015-2024 rating>=7.5');
    await expect(page.getByLabel('Active search filters')).toContainText('Director: Denis Villeneuve');
    await expect(page.getByLabel('Active search filters')).toContainText('2015–2024');
    await page.getByRole('button', { name: 'Clear all filters' }).click();
    await expect(input).toHaveValue('');
  });

  test('handles search failure honestly with retry button', async ({ page }) => {
    await mockSearchResults(page, { fail: true });
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await input.fill('broken');
    await input.press('Enter');
    await expect(page.getByRole('alert')).toContainText(/couldn’t complete/i);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('persists star ratings made in Search into Taste Memory across reloads', async ({ page }) => {
    await mockSearchResults(page);
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await input.fill('midnight');
    await input.press('Enter');
    await expect(page.locator('#search-stage-results')).toBeVisible();

    const fiveStar = page.getByRole('button', { name: 'Rate 5 stars — The Midnight Reel' });
    await fiveStar.click();
    await expect(fiveStar).toHaveAttribute('aria-pressed', 'true');

    const stored = await page.evaluate(() => localStorage.getItem('cinematch.profile.v2') ?? '');
    expect(stored).toContain('The Midnight Reel');
    expect(stored).toContain('"source":"search"');

    // Reload and repeat search: rating stays filled from Taste Memory.
    await page.reload();
    await page.getByRole('combobox', { name: 'Search for a title' }).fill('midnight');
    await page.getByRole('combobox', { name: 'Search for a title' }).press('Enter');
    await expect(
      page.getByRole('region', { name: 'Top result' }).getByRole('button', { name: 'Rate 5 stars — The Midnight Reel' })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('region', { name: 'Matches from your history' }).getByRole('button', { name: 'Rate 5 stars — The Midnight Reel' })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('opens multiselect Genre popover with Any/All match toggle', async ({ page }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: 'Genre' }).click();
    await expect(page.getByRole('region', { name: 'Select genres' })).toBeVisible();
    const anyBtn = page.getByRole('button', { name: 'Any selected' });
    await anyBtn.click();
    await expect(anyBtn).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: 'Select genres' })).toHaveCount(0);
  });
});
