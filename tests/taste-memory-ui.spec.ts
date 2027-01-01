import { MAX_IMPORT_CHARS } from '../src/lib/profile';
import { expect, openSettings, test } from './fixtures';

test('backup files are bounded before reading; accepted Unicode files still reach preview', async ({ page, mock }) => {
  void mock;
  await page.goto('/');
  await openSettings(page, 'Profile & Taste');
  const input = page.getByLabel('Choose a taste-memory backup file');
  const card = page.locator('[data-tm-card]');
  const backup = JSON.stringify({
    format: 'moodsift-taste-memory', formatVersion: 1,
    profile: { version: 1, displayName: '界'.repeat(1_700_000), history: [], watchlist: [] },
  });
  expect(backup.length).toBeLessThan(MAX_IMPORT_CHARS);
  expect(Buffer.byteLength(backup)).toBeGreaterThan(MAX_IMPORT_CHARS);
  await input.setInputFiles({ name: 'unicode.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await expect(card.getByText('This backup has 0 rated titles', { exact: false })).toBeVisible();

  // Make reading observable: the oversized file must be rejected before text().
  await page.evaluate(() => {
    File.prototype.text = async () => { throw new Error('Oversized file was read'); };
  });
  await input.setInputFiles({ name: 'oversized.json', mimeType: 'application/json', buffer: Buffer.alloc(MAX_IMPORT_CHARS * 3 + 1) });
  await expect(card.getByText('That file is too large to be a Moodsift backup.', { exact: true })).toBeVisible();
  await expect(card.locator('[data-tm="merge"]')).toHaveCount(0);
});

test('merge preview warns separately about current and backup watchlist removals and respects cancel', async ({ page, mock }) => {
  void mock;
  const now = Date.now();
  const currentWatchlist = Array.from({ length: 1500 }, (_, i) => ({
    id: i + 1,
    tmdbType: 'movie',
    title: `Current ${i + 1}`,
    year: 2020,
    posterPath: null,
    addedAt: now - 1_000_000 + i,
  }));
  await page.addInitScript((wl) => {
    const profile = {
      version: 1,
      id: 'merge-warn-test',
      displayName: 'Test',
      avatarColor: '#a78bfa',
      createdAt: 1,
      lastVisitAt: 1,
      history: [],
      watchlist: wl,
    };
    localStorage.setItem('cinematch.profile.v2', `MOODPROFILE|3|json|${JSON.stringify(profile)}`);
  }, currentWatchlist);

  await page.goto('/');
  await openSettings(page, 'Profile & Taste');
  const card = page.locator('[data-tm-card]');
  const incomingBackup = JSON.stringify({
    format: 'moodsift-taste-memory',
    formatVersion: 1,
    profile: {
      version: 1,
      id: 'incoming',
      displayName: 'Incoming',
      avatarColor: '#a78bfa',
      createdAt: 1,
      lastVisitAt: 1,
      history: [],
      watchlist: [
        { id: 99999, tmdbType: 'tv', title: 'Newer', year: 2025, posterPath: null, addedAt: now - 10 },
        { id: 99998, tmdbType: 'movie', title: 'Older 1', year: 2020, posterPath: null, addedAt: 10 },
        { id: 99997, tmdbType: 'movie', title: 'Older 2', year: 2020, posterPath: null, addedAt: 5 },
      ],
    },
  });
  await page.getByLabel('Choose a taste-memory backup file').setInputFiles({
    name: 'merge-cap.json',
    mimeType: 'application/json',
    buffer: Buffer.from(incomingBackup),
  });
  const warning = card.locator('[data-tm="merge-warning"]');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('1 existing title from your current watchlist');
  await expect(warning).toContainText('2 titles from this backup will not be kept');

  let dialogMessage = '';
  page.once('dialog', async (d) => {
    dialogMessage = d.message();
    await d.dismiss();
  });
  await card.locator('[data-tm="merge"]').click();
  await expect.poll(() => dialogMessage).toContain('1 existing title');
  // Dismissing keeps the preview visible and leaves the current watchlist untouched.
  await expect(warning).toBeVisible();
  const stillHasFirst = await page.evaluate(() => {
    const raw = localStorage.getItem('cinematch.profile.v2') ?? '';
    return raw.includes('"title":"Current 1"');
  });
  expect(stillHasFirst).toBe(true);
});
