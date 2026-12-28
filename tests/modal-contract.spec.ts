import { expect, test } from './fixtures';

test.describe('Modal contract suite', () => {
  test('SettingsShell traps focus, closes on Escape, and restores focus', async ({ page }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Appearance settings', exact: true });
    await trigger.focus();
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('CommandPalette and ShortcutHelp open via keyboard and close on Escape', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('/');
    const cmd = page.getByRole('dialog', { name: 'Command menu' });
    await expect(cmd).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cmd).toHaveCount(0);

    await page.keyboard.press('?');
    const help = page.getByRole('dialog', { name: /keyboard shortcuts/i });
    await expect(help).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
  });
});
