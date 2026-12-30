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

  test('pill wrapper owns click hitbox and focus ring while inner input stays ring-free', async ({ page }) => {
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await expect(input).toHaveAttribute('placeholder', 'Search titles, directors, people…');

    // Move focus away, then click the magnifier icon inside the <label> pill.
    await page.getByRole('heading', { name: 'Search' }).click();
    await page.locator('.search-hitarea-icon').click();
    await expect(input).toBeFocused();

    const styles = await page.evaluate(() => {
      const inp = document.querySelector('.search-hitarea .search-input') as HTMLInputElement;
      const wrap = document.querySelector('.search-hitarea') as HTMLElement;
      const is = getComputedStyle(inp);
      const ws = getComputedStyle(wrap);
      return {
        inputOutlineStyle: is.outlineStyle,
        inputBoxShadow: is.boxShadow,
        wrapHeight: wrap.getBoundingClientRect().height,
        wrapBoxShadow: ws.boxShadow,
        wrapRadius: ws.borderTopLeftRadius,
      };
    });
    expect(styles.inputOutlineStyle).toBe('none');
    expect(styles.inputBoxShadow).toBe('none');
    expect(styles.wrapHeight).toBeGreaterThanOrEqual(44);
    expect(styles.wrapBoxShadow).not.toBe('none');
    expect(parseFloat(styles.wrapRadius)).toBeGreaterThanOrEqual(24);
  });

  test('wraps search pill and action buttons cleanly at 320px width without overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/search');
    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await input.fill('dune');
    const layout = await page.evaluate(() => {
      const pill = document.querySelector('.search-hitarea')?.getBoundingClientRect();
      const submit = document.querySelector('.search-submit-btn')?.getBoundingClientRect();
      const clear = document.querySelector('.search-clear-btn')?.getBoundingClientRect();
      const overlaps = (a?: DOMRect, b?: DOMRect) =>
        Boolean(a && b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1);
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        pillClearOverlap: overlaps(pill, clear),
        pillSubmitOverlap: overlaps(pill, submit),
        clearSubmitOverlap: overlaps(clear, submit),
      };
    });
    expect(layout.overflow).toBe(false);
    expect(layout.pillClearOverlap).toBe(false);
    expect(layout.pillSubmitOverlap).toBe(false);
    expect(layout.clearSubmitOverlap).toBe(false);
  });
});
