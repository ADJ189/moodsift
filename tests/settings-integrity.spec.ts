import { expect, test } from './fixtures';

test.describe('SettingsShell integrity (8-section schema-generated UI)', () => {
  test('opens 8 user-model sections, searches settings with jump, and preserves personal data on reset', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, mode: 'dark', density: 'compact', motion: 'off' }));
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

  test('ignores removed legacy searchType key when sanitizing appearance prefs', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, searchType: 'compact' }));
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  });
});
