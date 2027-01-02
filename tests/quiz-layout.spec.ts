// Wave 3 Task 3.1: Mobile 2-column quiz layout and landscape dock clearance check.
import { expect, test } from './fixtures';

test.describe('quiz mobile layout & landscape clearance', () => {
  for (const vp of [
    { width: 320, height: 568 },
    { width: 375, height: 667 },
    { width: 390, height: 844 },
  ]) {
    test(`renders 2 columns on ${vp.width}x${vp.height} portrait phone`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto('/');
      await page.getByRole('button', { name: /find my next watch|get fresh picks/i }).click();
      await page.locator('.quiz-option').first().waitFor();

      const cols = await page.locator('.quiz-options').evaluate((el) => {
        const template = getComputedStyle(el).gridTemplateColumns.trim();
        return template ? template.split(/\s+/).length : 0;
      });
      expect(cols).toBe(2);

      const firstBox = await page.locator('.quiz-option').first().boundingBox();
      expect(firstBox).not.toBeNull();
      expect(firstBox!.height).toBeGreaterThanOrEqual(44);

      const count = await page.locator('.quiz-option').count();
      expect(count).toBeGreaterThanOrEqual(7);
      const lastVisible = await page.locator('.quiz-option').nth(Math.min(count - 1, 6)).boundingBox();
      expect(lastVisible).not.toBeNull();
      // Confirm options are comfortably visible without excessive scrolling on portrait phones.
      expect(lastVisible!.y + lastVisible!.height).toBeLessThanOrEqual(vp.height);
    });
  }

  test('first row of quiz options is not covered by mobile dock on 844x390 landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto('/');
    await page.getByRole('button', { name: /find my next watch|get fresh picks/i }).click();
    await page.locator('.quiz-option').first().waitFor();

    const optBox = await page.locator('.quiz-option').first().boundingBox();
    const dock = page.locator('.mobile-glass-dock');
    expect(optBox).not.toBeNull();

    if (await dock.isVisible()) {
      const dockBox = await dock.boundingBox();
      expect(dockBox).not.toBeNull();
      const overlaps =
        optBox!.y < dockBox!.y + dockBox!.height &&
        optBox!.y + optBox!.height > dockBox!.y &&
        optBox!.x < dockBox!.x + dockBox!.width &&
        optBox!.x + optBox!.width > dockBox!.x;
      expect(overlaps).toBe(false);
    }
    expect(optBox!.y).toBeGreaterThanOrEqual(0);
    expect(optBox!.y + optBox!.height).toBeLessThanOrEqual(390);
  });
});
