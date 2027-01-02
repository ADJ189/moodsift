// Wave 4 Task 4.3: Playwright check for PWA manifest, icons, and offline shell behavior.
import { expect, test } from './fixtures';

test.describe('scoped PWA manifest & offline shell', () => {
  test('serves valid webmanifest with 192/512 icons and /sw.js', async ({ page }) => {
    const manifestRes = await page.request.get('/manifest.webmanifest');
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      name: string;
      short_name: string;
      icons: { src: string; sizes: string }[];
    };
    expect(manifest.name).toBe('Moodsift');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);

    const swRes = await page.request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain("p.startsWith('/api/')");
    expect(swText).toContain("p.startsWith('/models/')");
    expect(swText).toContain("p.startsWith('/wasm/')");

    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  });

  test('offline watchlist stays readable from localStorage after reload', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(() => {
      const payload = {
        version: 1,
        id: 'offline-test',
        displayName: 'Offline Viewer',
        avatarColor: '#a78bfa',
        history: [],
        watchlist: [
          { id: 603, tmdbType: 'movie', title: 'The Matrix', year: 1999, posterPath: null, addedAt: Date.now() },
        ],
        dismissedKeys: [],
        watched: [],
      };
      localStorage.setItem('cinematch.profile.v2', `MOODPROFILE|3|json|${JSON.stringify(payload)}`);
    });

    await page.reload();
    await context.setOffline(true);
    await page.getByRole('button', { name: /profile|watchlist/i }).click();
    await expect(page.getByText('The Matrix')).toBeVisible();
    await context.setOffline(false);
  });
});
