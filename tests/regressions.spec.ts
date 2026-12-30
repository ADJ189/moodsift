import { completeQuiz, expect, mockSearchResults, selectSettingsTab, test, toResults } from './fixtures';

// Regression tests for the command menu, focus handling, roving tabindex,
// rating persistence, toast Undo, and movie/TV identity separation.

test.describe('command menu → search', () => {
  test('searching from the command menu while already on the search page applies it, and does not replay later', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await page.getByRole('button', { name: 'Search for a title', exact: true }).click();
    const input = page.locator('.search-input');
    await expect(input).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('dune');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('dune');
    // leave and reopen: the consumed target must not reappear
    await page.locator('a.app-brand').click();
    await page.getByRole('button', { name: 'Search for a title', exact: true }).click();
    await expect(page.locator('.search-input')).toHaveValue('');
  });
});

test.describe('dialog stacking', () => {
  test('"?" does not open shortcut help over the compare dialog or a detail sheet', async ({ page, mock }) => {
    void mock;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);

    // detail sheet
    await page.locator('.result-card .result-title-btn').first().click();
    await expect(page.locator('.modal-card')).toBeVisible();
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-card')).toHaveCount(0);

    // compare dialog: Escape must close only it
    const buttons = page.locator('.result-card .compare-btn');
    await buttons.nth(0).click();
    await buttons.nth(1).click();
    await page.getByRole('button', { name: 'Compare 2' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare your shortlist' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('settings shell focus', () => {
  test('Tab visits each roving group once — never a parked (tabindex -1) option', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Appearance' }).click();
    const stops: string[] = [];
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement;
        return {
          tabIndex: a.tabIndex,
          label: (a.getAttribute('aria-label') ?? a.textContent ?? '').trim().slice(0, 30),
          inDrawer: !!a.closest('.stg-shell, .toast-host'),
        };
      });
      expect(info.tabIndex, `parked control focused: ${info.label}`).toBeGreaterThanOrEqual(0);
      expect(info.inDrawer).toBe(true);
      stops.push(info.label);
    }
    const modeStops = stops.filter((s) => ['System', 'Dark', 'Light'].includes(s)).length;
    const laps = stops.filter((s) => s === 'Close settings').length || 1;
    expect(modeStops).toBeLessThanOrEqual(laps + 1);
  });
});

test.describe('rating a result', () => {
  test('the title you just rated stays on screen (filled stars) after the grid re-curates', async ({ page, mock }) => {
    void mock;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);

    const card = page.locator('.result-card').first();
    const title = (await card.locator('.result-title-btn').textContent())?.trim() ?? '';
    expect(title).not.toBe('');
    await card.getByRole('button', { name: 'Rate 4 stars', exact: true }).click();

    await expect(page.locator('.curating-indicator')).toBeHidden({ timeout: 10_000 });
    const again = page.locator('.result-card', { has: page.locator('.result-title-btn', { hasText: title }) });
    await expect(again).toHaveCount(1);
    await expect(again.locator('.star.filled')).toHaveCount(4);
  });
});

test.describe('settings toast undo & person credits', () => {
  test('toast undo restores appearance after Reset all appearance', async ({ page, mock }) => {
    void mock;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    await selectSettingsTab(page, 'Appearance');
    await page.getByRole('radio', { name: /Ember/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'ember');
    await selectSettingsTab(page, 'About & Advanced');
    await page.getByRole('button', { name: 'Reset all appearance' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'graphite');
    await page.locator('.toast-action', { hasText: 'Undo' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'ember');
  });

  test('person credits keep both a movie and a TV show sharing the same TMDB id', async ({ page, mock }) => {
    void mock;
    await mockSearchResults(page);
    await page.route(/\/api\/tmdb\/person\/501(\?.*)?$/, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 501, name: 'Mira Calloway', biography: 'Actor', birthday: null, place_of_birth: null, profile_path: null, known_for_department: 'Acting' }),
      })
    );
    await page.route('**/api/tmdb/person/501/combined_credits*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          cast: [
            { id: 777, media_type: 'movie', title: 'Shared Id Film', release_date: '2020-01-01', genre_ids: [18], original_language: 'en', vote_average: 8.5, vote_count: 500, popularity: 50, overview: 'Film', poster_path: null, backdrop_path: null },
            { id: 777, media_type: 'tv', name: 'Shared Id Series', first_air_date: '2021-01-01', genre_ids: [18], original_language: 'en', vote_average: 8.2, vote_count: 500, popularity: 50, overview: 'Series', poster_path: null, backdrop_path: null },
          ],
          crew: [],
        }),
      })
    );

    await page.goto('/');
    await page.getByRole('button', { name: 'Search for a title', exact: true }).click();
    await page.locator('.search-input').fill('midnight');
    await page.locator('.search-input').press('Enter');
    await page.locator('.search-person-card', { hasText: 'Mira Calloway' }).click();
    await expect(page.locator('.search-tile strong', { hasText: 'Shared Id Film' })).toBeVisible();
    await expect(page.locator('.search-tile strong', { hasText: 'Shared Id Series' })).toBeVisible();
  });
});
