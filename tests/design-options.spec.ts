import { completeQuiz, expect, mockSearchResults, openSettings, selectSettingsTab, test, toResults } from './fixtures';
import type { Page } from '@playwright/test';

const KEY = 'cinematch-appearance:v1';
const html = (page: Page) => page.locator('html');

async function seed(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript(
    ([k, v]) => {
      if (!localStorage.getItem('seeded-design')) {
        localStorage.setItem('seeded-design', '1');
        localStorage.setItem(k as string, JSON.stringify({ version: 1, motion: 'off', particles: 'off', ...(v as object) }));
        localStorage.setItem('cinematch-vibe:v1', 'skipped');
      }
    },
    [KEY, prefs]
  );
}

const searchInput = (page: Page) => page.getByRole('combobox', { name: 'Search for a title' });
async function openSearch(page: Page) {
  await page.getByRole('button', { name: 'Search for a title', exact: true }).click();
  await expect(searchInput(page)).toBeVisible();
}

test.describe('preferences', () => {
  test('defaults apply and legacy searchType=compact migrates to density=compact', async ({ page, mock }) => {
    void mock;
    await seed(page, { palette: 'forest', searchType: 'compact' });
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('data-palette', 'forest');
    await expect(html(page)).toHaveAttribute('data-card-type', 'interactive');
    await expect(html(page)).toHaveAttribute('data-design-style', 'cinematic');
    await expect(html(page)).toHaveAttribute('data-density', 'compact');
  });

  test('hostile values fall back to defaults', async ({ page, mock }) => {
    void mock;
    await seed(page, { cardType: '"><img src=x>', designStyle: 'glitter', navLayout: ['sidebar'] });
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('data-card-type', 'interactive');
    await expect(html(page)).toHaveAttribute('data-design-style', 'cinematic');
    await expect(html(page)).toHaveAttribute('data-nav-layout', 'topbar');
  });

  test('card type, design style, nav layout, and engine version persist across reload', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Appearance');
    await page.getByRole('radio', { name: 'Editorial' }).click();
    await page.getByRole('radio', { name: 'Neon' }).click();
    await selectSettingsTab(page, 'Browsing');
    await page.getByRole('radio', { name: 'Sidebar' }).click();
    await selectSettingsTab(page, 'Discovery');
    await page.getByRole('radio', { name: 'v1 fallback' }).click();
    await expect(html(page)).toHaveAttribute('data-card-type', 'editorial');
    await expect(html(page)).toHaveAttribute('data-design-style', 'neon-noir');
    await expect(html(page)).toHaveAttribute('data-nav-layout', 'sidebar');
    await expect.poll(() => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}'), KEY)).toMatchObject({
      cardType: 'editorial',
      designStyle: 'neon-noir',
      navLayout: 'sidebar',
      engineVersion: 'v1',
    });
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-card-type', 'editorial');
    await expect(html(page)).toHaveAttribute('data-design-style', 'neon-noir');
    await expect(html(page)).toHaveAttribute('data-nav-layout', 'sidebar');
  });

  test('export/import carries appearance keys and rejects bad ones', async ({ page, mock }) => {
    void mock;
    await seed(page, { cardType: 'compact', designStyle: 'glass', compactMode: true });
    await page.goto('/');
    await openSettings(page, 'About & Advanced');
    await page.getByRole('button', { name: 'Export appearance' }).click();
    const parsed = JSON.parse(await page.getByLabel('Exported appearance JSON').inputValue());
    expect(parsed.preferences).toMatchObject({ cardType: 'compact', designStyle: 'glass', compactMode: true });
    const box = page.getByLabel('Paste appearance JSON to import');
    await box.fill(JSON.stringify({ ...parsed, preferences: { ...parsed.preferences, designStyle: 'nope' } }));
    await page.getByRole('button', { name: 'Import appearance' }).click();
    await expect(page.getByText('Invalid value for “designStyle”.')).toBeVisible();
    await box.fill(JSON.stringify({ ...parsed, preferences: { ...parsed.preferences, designStyle: 'minimal' } }));
    await page.getByRole('button', { name: 'Import appearance' }).click();
    await expect(html(page)).toHaveAttribute('data-design-style', 'minimal');
  });
});

test.describe('settings workspace', () => {
  test('section tabs work with arrow keys, Home, and End', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page);
    const profileTab = page.getByRole('tab', { name: 'Profile & Taste' });
    await profileTab.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Appearance' })).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'About & Advanced' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(profileTab).toHaveAttribute('aria-selected', 'true');
  });

  test('segmented controls are radiogroups: arrow keys move and select', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Appearance');
    const interactive = page.getByRole('radio', { name: 'Interactive' });
    await expect(interactive).toHaveAttribute('aria-checked', 'true');
    await interactive.focus();
    await page.keyboard.press('ArrowRight');
    await expect(html(page)).toHaveAttribute('data-card-type', 'poster');
    await expect(page.getByRole('radio', { name: 'Poster' })).toBeFocused();
    await expect(page.getByRole('radio', { name: 'Poster' })).toHaveAttribute('aria-checked', 'true');
  });

  test('quick look presets apply and Undo restores the prior state', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Appearance');
    await page.getByRole('button', { name: /Film journal/ }).click();
    await expect(html(page)).toHaveAttribute('data-card-type', 'editorial');
    await expect(html(page)).toHaveAttribute('data-design-style', 'film-journal');
    await expect(html(page)).toHaveAttribute('data-contrast', 'standard');
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await expect(html(page)).toHaveAttribute('data-card-type', 'interactive');
    await expect(html(page)).toHaveAttribute('data-design-style', 'cinematic');
  });

  test('section resets are scoped: Browsing reset leaves card type alone', async ({ page, mock }) => {
    void mock;
    await seed(page, { cardType: 'compact', navLayout: 'sidebar' });
    await page.goto('/');
    await openSettings(page, 'Browsing');
    await page.getByRole('button', { name: 'Reset section defaults' }).click();
    await expect(html(page)).toHaveAttribute('data-nav-layout', 'topbar');
    await expect(html(page)).toHaveAttribute('data-card-type', 'compact');
  });
});

test.describe('unified SearchStage', () => {
  test('renders title and people shelves and opens detail view without invented ratings', async ({ page, mock }) => {
    void mock;
    await mockSearchResults(page);
    await page.goto('/');
    await openSearch(page);
    await searchInput(page).fill('midnight');
    await searchInput(page).press('Enter');
    await expect(page.locator('#search-stage-results')).toBeVisible();
    await expect(page.locator('.search-top-shelf', { hasText: 'The Midnight Reel' })).toContainText('7.8');
    await expect(page.locator('.search-tile', { hasText: 'Midnight Express Lane' })).not.toContainText('7.8');
    await page.locator('.search-person-card', { hasText: 'Mira Calloway' }).click();
    await expect(page.locator('.search-detail-view')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Mira Calloway' })).toBeVisible();
  });

  test('empty and error states show honest feedback and retry recovers', async ({ page, mock }) => {
    void mock;
    await mockSearchResults(page, { empty: true });
    await page.goto('/search');
    await searchInput(page).fill('zzzz');
    await searchInput(page).press('Enter');
    await expect(page.getByText(/No matching titles found/i)).toBeVisible();

    await mockSearchResults(page, { fail: true });
    await searchInput(page).fill('midnight');
    await searchInput(page).press('Enter');
    await expect(page.getByRole('alert')).toContainText(/couldn’t complete/i);
    await mockSearchResults(page);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.search-tile').first()).toBeVisible();
  });

  test('phone: SearchStage stays inside the viewport with no horizontal overflow', async ({ page, mock }) => {
    void mock;
    await mockSearchResults(page);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto('/search');
    await searchInput(page).fill('midnight');
    await searchInput(page).press('Enter');
    await expect(page.locator('#search-stage-results')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  });
});

test.describe('result cards', () => {
  test('every card type × layout keeps its actions reachable and never overflows', async ({ page, mock }) => {
    void mock;
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, {});
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);
    await expect(page.locator('.result-card .result-open').first()).toHaveAttribute('tabindex', '-1');
    for (const style of ['cinematic', 'minimal', 'film-journal', 'glass', 'neon-noir']) {
      await page.evaluate((s) => document.documentElement.setAttribute('data-design-style', s), style);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), style).toBe(true);
    }
    await page.evaluate(() => document.documentElement.setAttribute('data-design-style', 'cinematic'));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const type of ['interactive', 'poster', 'editorial', 'compact']) {
        for (const layout of ['grid', 'list', 'spotlight']) {
          await page.evaluate(([t, l]) => {
            document.documentElement.setAttribute('data-card-type', t!);
            document.documentElement.setAttribute('data-results-layout', l!);
          }, [type, layout]);
          const info = await page.evaluate(() => {
            const card = document.querySelector('.result-card') as HTMLElement;
            const visible = (sel: string) => {
              const n = card.querySelector(sel) as HTMLElement | null;
              return !!n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0;
            };
            return {
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              title: visible('.result-title-btn'),
              watch: visible('.watchlist-btn'),
              compare: visible('.compare-btn'),
              stars: visible('.star'),
              badge: !!card.querySelector('.poster-match-badge'),
            };
          });
          const label = `${type}/${layout}@${width}`;
          expect(info.overflow, label).toBeLessThanOrEqual(0);
          expect(info.title, label).toBe(true);
          expect(info.watch, label).toBe(true);
          expect(info.compare, label).toBe(true);
          expect(info.stars, label).toBe(true);
        }
      }
    }
  });

  test('keyboard focus reveals the quick actions; Details opens the same sheet as the title', async ({ page, mock, isMobile }) => {
    test.skip(isMobile || (page.viewportSize()?.width ?? 1000) < 640, 'touch devices show the quick actions at rest');
    void mock;
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, {});
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);
    const card = page.locator('.result-card').first();
    const quick = card.locator('.result-quick-btn');
    await expect(quick).toHaveCSS('opacity', '0');
    await card.locator('.result-title-btn').focus();
    await expect(quick).toHaveCSS('opacity', '1');
    await quick.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.modal-card')).toBeVisible();
  });

  test('touch: quick actions are visible without hover', async ({ browser, browserName }) => {
    test.skip(browserName === 'firefox', 'Playwright does not support isMobile contexts in Firefox');
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const { mockTmdb } = await import('./fixtures');
    await mockTmdb(page);
    await seed(page, {});
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);
    await expect(page.locator('.result-card .result-quick-btn').first()).toHaveCSS('opacity', '1');
    await ctx.close();
  });

  test('Motion Off removes the card lift; glass turns opaque under Reduced transparency', async ({ page, mock }) => {
    void mock;
    await seed(page, { cardType: 'interactive', motion: 'off', designStyle: 'glass' });
    await page.goto('/');
    await completeQuiz(page);
    await toResults(page);
    const card = page.locator('.result-card').nth(1);
    await card.hover();
    expect(await card.evaluate((n) => getComputedStyle(n).transform)).toBe('none');
    const bg = () => page.evaluate(() => getComputedStyle(document.querySelector('.result-card')!).backgroundColor);
    const translucent = await bg();
    await page.evaluate(() => document.documentElement.setAttribute('data-transparency', 'reduced'));
    const opaque = await bg();
    expect(translucent).not.toBe(opaque);
    expect(opaque).not.toMatch(/rgba\(.*,\s*0\.\d+\)$/);
  });
});
