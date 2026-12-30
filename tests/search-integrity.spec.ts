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
});
