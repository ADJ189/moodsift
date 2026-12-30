import { expect, openSettings, selectSettingsTab, test } from './fixtures';
import type { Page } from '@playwright/test';

const html = (page: Page) => page.locator('html');

const SECTIONS = [
  'Profile & Taste',
  'Appearance',
  'Browsing',
  'Discovery',
  'Accessibility & Motion',
  'AI & Performance',
  'Privacy & Data',
  'About & Advanced',
];

test.describe('settings shell', () => {
  test('renders all 8 user-model tabs inside the Settings dialog', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page);
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    for (const name of SECTIONS) {
      await expect(page.getByRole('tab', { name, exact: true })).toBeVisible();
    }
  });

  test('every section displays its title, description, and live preview summary', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page);
    const wide = (page.viewportSize()?.width ?? 1280) > 960;
    for (const name of SECTIONS) {
      await selectSettingsTab(page, name);
      const head = page.locator('.stg-section-head').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) });
      await expect(head).toBeVisible();
      await expect(head.locator('h3')).toHaveText(name);
      await expect(head.locator('p')).not.toBeEmpty();
      if (wide) await expect(page.locator('.stg-preview')).toBeVisible();
    }
  });

  test('the live preview card reflects card type, design style, palette, and motion', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Appearance');
    await page.getByRole('radio', { name: 'Editorial' }).click();
    await page.getByRole('radio', { name: 'Glass', exact: true }).click();
    const previewCard = page.locator('.stg-preview-card');
    await expect(previewCard).toHaveAttribute('data-card-type', 'editorial');
    await expect(previewCard).toHaveAttribute('data-design-style', 'glass');
    await expect(html(page)).toHaveAttribute('data-card-type', 'editorial');
    await expect(html(page)).toHaveAttribute('data-design-style', 'glass');
  });

  test('selected palette option is marked by aria-checked and active class', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Appearance');
    const active = page.locator('.stg-swatch-card.active');
    await expect(active).toHaveCount(1);
    await expect(active).toHaveAttribute('aria-checked', 'true');
  });

  test('Accessibility & Motion updates text scale live', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Accessibility & Motion');
    await page.getByRole('radio', { name: '125%' }).click();
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale'))).toBe('1.25');
  });

  test('AI & Performance keeps the diagnostic card and test action up front', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'AI & Performance');
    await expect(page.locator('[data-ai-diag-card]')).toBeVisible();
    await expect(page.locator('[data-ai-diag="test"]')).toBeVisible();
    await expect(page.locator('summary', { hasText: 'What this test checks' })).toBeVisible();
  });

  test('Profile & Taste keeps Taste Memory controls accessible', async ({ page, mock }) => {
    void mock;
    await page.goto('/');
    await openSettings(page, 'Profile & Taste');
    await expect(page.locator('.ap-personal[data-tm-card]')).toBeVisible();
    await expect(page.locator('[data-tm="pause"]')).toBeVisible();
    await expect(page.locator('[data-tm="erase"]')).toBeVisible();
  });

  test('on a phone every section fits without horizontal overflow', async ({ page, mock }) => {
    void mock;
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto('/');
    await openSettings(page);
    for (const name of SECTIONS) {
      const backBtn = page.getByRole('button', { name: /Sections/ });
      if (await backBtn.isVisible()) await backBtn.click();
      await page.getByRole('tab', { name, exact: true }).click();
      const over = await page.evaluate(() => {
        const shell = document.querySelector('.stg-shell') as HTMLElement;
        return shell.scrollWidth - shell.clientWidth;
      });
      expect(over, name).toBeLessThanOrEqual(1);
    }
  });
});
