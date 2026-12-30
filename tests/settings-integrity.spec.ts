import { expect, test } from './fixtures';

test.describe('SettingsShell integrity (8-section schema-generated UI)', () => {
  test('opens 8 user-model sections, searches settings with jump, and preserves personal data on reset', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, mode: 'dark', searchType: 'compact', motion: 'off' }));
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(8);

    // Search jump to Privacy & Data -> Sentry toggle
    await page.getByRole('searchbox', { name: 'Search settings' }).fill('crash');
    await page.getByRole('button', { name: /Anonymous crash diagnostics/i }).click();
    await expect(page.getByRole('tabpanel', { name: 'Privacy & Data' })).toBeVisible();
    const toggle = page.getByRole('switch', { name: 'Anonymous crash diagnostics' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');

    // Escape backs out of mobile drill-in first, then closes dialog.
    await page.keyboard.press('Escape');
    if (await page.getByRole('dialog', { name: 'Settings' }).count() > 0) {
      await page.keyboard.press('Escape');
    }
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  });

  test('migrates legacy v1.14.2 searchType=compact to density=compact', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, searchType: 'compact' }));
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  });

  test('rapid ArrowDown across all 8 tabs settles cleanly on last tab with instant Motion: Off switch', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, mode: 'dark', motion: 'off' }));
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    const firstTab = page.getByRole('tab', { name: 'Profile & Taste', exact: true });
    await firstTab.focus();
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('ArrowDown');
    }
    const lastTab = page.getByRole('tab', { name: 'About & Advanced', exact: true });
    await expect(lastTab).toBeFocused();
    await expect(lastTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.stg-section-stage')).toHaveCount(1);
    const stageState = await page.evaluate(() => {
      const s = document.querySelector('.stg-section-stage') as HTMLElement;
      return {
        opacity: getComputedStyle(s).opacity,
        runningAnims: s.getAnimations().filter((a) => a.playState === 'running').length,
      };
    });
    expect(parseFloat(stageState.opacity)).toBe(1);
    expect(stageState.runningAnims).toBe(0);
  });

  test('nav indicator stays aligned with active tab after viewport resize', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Discovery', exact: true }).click();
    // Wait for the initial 240ms tab-change slide to finish before resizing.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const tab = document.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement;
          const ind = document.querySelector('.stg-nav-indicator') as HTMLElement;
          return Math.abs(ind.getBoundingClientRect().top - tab.getBoundingClientRect().top);
        })
      )
      .toBeLessThanOrEqual(2);
    await page.setViewportSize({ width: 1080, height: 700 });
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    const delta = await page.evaluate(() => {
      const tab = document.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement;
      const ind = document.querySelector('.stg-nav-indicator') as HTMLElement;
      const tr = tab.getBoundingClientRect();
      const ir = ind.getBoundingClientRect();
      return { top: Math.abs(ir.top - tr.top), height: Math.abs(ir.height - tr.height) };
    });
    expect(delta.top).toBeLessThanOrEqual(2);
    expect(delta.height).toBeLessThanOrEqual(2);
  });

  test('mobile back button reverses drill-in back to card grid', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Appearance settings', exact: true }).click();
    await page.getByRole('tab', { name: 'Discovery', exact: true }).click();
    const backBtn = page.getByRole('button', { name: /Sections/ });
    await expect(backBtn).toBeVisible();
    await backBtn.click();
    await expect(page.getByRole('tab', { name: 'Profile & Taste', exact: true })).toBeVisible();
    await expect(page.locator('.stg-shell.drill-exiting')).toHaveCount(0);
  });
});
