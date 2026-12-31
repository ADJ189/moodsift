import { expect, mockSearchResults, openSettings, selectSettingsTab, test } from './fixtures';

test.describe('focus language & hit-target floor', () => {
  test('Command Palette icon click focuses input and inner input suppresses duplicate ring', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Command menu' });
    await expect(dialog).toBeVisible();
    const input = dialog.getByRole('combobox');
    await expect(input).toBeFocused();

    // Blur explicitly to verify native <label class="cmd-bar"> forwards icon clicks to input.
    await input.blur();
    await expect(input).not.toBeFocused();
    await page.locator('.cmd-bar .cmd-icon').click();
    await expect(input).toBeFocused();

    const styles = await page.evaluate(() => {
      const inp = document.querySelector('.cmd-bar .cmd-input') as HTMLInputElement;
      const cs = getComputedStyle(inp);
      return { outlineStyle: cs.outlineStyle, boxShadow: cs.boxShadow };
    });
    expect(styles.outlineStyle).toBe('none');
    expect(styles.boxShadow).toBe('none');
  });

  test('tabbed controls across Search and Settings emit a single unified focus ring (no double cyan+violet)', async ({ page, browserName }) => {
    await page.goto('/search');
    await page.getByRole('button', { name: 'Show filters' }).click();

    const tabTo = async (selector: string): Promise<boolean> => {
      const target = page.locator(selector).first();
      await target.waitFor({ state: 'visible' });
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        const hit = await target.evaluate((el) => document.activeElement === el);
        if (hit) return true;
      }
      return false;
    };

    const checkUnifiedStylesheetRule = () =>
      page.evaluate(() => {
        for (const sheet of document.styleSheets) {
          try {
            for (const rule of sheet.cssRules) {
              if (rule instanceof CSSStyleRule && rule.selectorText.includes('select:focus-visible')) {
                const text = rule.cssText.toLowerCase();
                const outlineTransparent =
                  !rule.style.outlineColor ||
                  rule.style.outlineColor === 'transparent' ||
                  rule.style.outlineColor === 'rgba(0, 0, 0, 0)' ||
                  text.includes('transparent');
                const hasFocusRing =
                  (rule.style.boxShadow && rule.style.boxShadow !== 'none') ||
                  text.includes('var(--focus-ring)');
                if (hasFocusRing && outlineTransparent) return true;
              }
            }
          } catch {
            // Skip cross-origin sheets if any.
          }
        }
        return false;
      });

    const checkRing = async (selector: string, allowWebKitSkip = false) => {
      const reachedByTab = await tabTo(selector);
      if (!reachedByTab) {
        // Safari/WebKit omits <select> from the default Tab cycle unless Full Keyboard Access is enabled.
        if (allowWebKitSkip && browserName === 'webkit') {
          expect(await checkUnifiedStylesheetRule(), `${selector} should be covered by unified select:focus-visible rule`).toBe(true);
          return;
        }
        throw new Error(`Could not reach ${selector} with real Tab navigation`);
      }

      const info = await page.locator(selector).first().evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          focusVisible: el.matches(':focus-visible'),
          outlineStyle: cs.outlineStyle,
          outlineColor: cs.outlineColor,
          boxShadow: cs.boxShadow,
        };
      });
      if (allowWebKitSkip && browserName === 'webkit' && !info.focusVisible) {
        expect(await checkUnifiedStylesheetRule(), `${selector} should be covered by unified select:focus-visible rule`).toBe(true);
        return;
      }
      expect(info.focusVisible, `${selector} should match :focus-visible after Tab`).toBe(true);
      // Global ring uses transparent outline (forced-colors fallback) + single --focus-ring shadow.
      if (info.outlineStyle !== 'none') {
        expect(info.outlineColor, `${selector} should not paint a competing solid outline`).toBe('rgba(0, 0, 0, 0)');
      }
      if (allowWebKitSkip && browserName === 'webkit' && info.boxShadow === 'none') {
        expect(await checkUnifiedStylesheetRule(), `${selector} should be covered by unified select:focus-visible rule`).toBe(true);
        return;
      }
      expect(info.boxShadow, `${selector} should show focus-ring shadow`).not.toBe('none');
    };

    // Focus filter toggle so Tab enters the facet panel right away.
    await page.getByRole('button', { name: 'Hide filters' }).focus();
    await checkRing('#facet-sort', true);
    await checkRing('#facet-rating', true);

    const primeFocus = async (tabName: string) => {
      const tab = page.getByRole('tab', { name: tabName, exact: true });
      if (await tab.isVisible()) {
        await tab.focus();
      } else {
        await page.getByRole('button', { name: 'Close settings' }).focus();
      }
    };

    await openSettings(page, 'About & Advanced');
    await primeFocus('About & Advanced');
    await checkRing('.stg-section-stage:not([data-exiting="true"]) .ap-textarea');
    await selectSettingsTab(page, 'Privacy & Data');
    await primeFocus('Privacy & Data');
    await checkRing('.stg-section-stage:not([data-exiting="true"]) .stg-switch');
    await selectSettingsTab(page, 'Accessibility & Motion');
    await primeFocus('Accessibility & Motion');
    await checkRing('.stg-section-stage:not([data-exiting="true"]) .stg-seg-btn[tabindex="0"]');
    await page.getByRole('button', { name: 'Close settings' }).focus();
    await page.keyboard.press('Shift+Tab');
    const searchRing = await page.locator('.stg-search').evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        isActive: document.activeElement === el,
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineColor: cs.outlineColor,
        boxShadow: cs.boxShadow,
      };
    });
    expect(searchRing.isActive).toBe(true);
    expect(searchRing.focusVisible).toBe(true);
    if (searchRing.outlineStyle !== 'none') {
      expect(searchRing.outlineColor).toBe('rgba(0, 0, 0, 0)');
    }
    expect(searchRing.boxShadow).not.toBe('none');
  });

  test('coarse-pointer controls meet 44px minimum target floor', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, motion: 'off' }));
    });
    await mockSearchResults(page);
    await page.goto('/search');

    const input = page.getByRole('combobox', { name: 'Search for a title' });
    await input.fill('midnight');
    await input.press('Enter');
    await expect(page.locator('#search-stage-results')).toBeVisible();

    const isCoarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
    const checks = await page.evaluate(() => {
      const measure = (sel: string) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { w: r.width, h: r.height };
      };
      return {
        searchHit: measure('.search-hitarea'),
        sfbChip: measure('.sfb-chip'),
        sfbSort: measure('.sfb-sort'),
        star: measure('.star'),
      };
    });

    expect(checks.searchHit?.h ?? 0).toBeGreaterThanOrEqual(44);
    expect(checks.sfbChip?.h ?? 0).toBeGreaterThanOrEqual(44);
    expect(checks.sfbSort?.h ?? 0).toBeGreaterThanOrEqual(44);
    if (isCoarse && checks.star) {
      expect(checks.star.h).toBeGreaterThanOrEqual(44);
    }

    // Verify center of magnifier icon routes directly to the search input or its label via elementFromPoint.
    await page.locator('.search-hitarea-icon').scrollIntoViewIfNeeded();
    const hitTargetTag = await page.evaluate(() => {
      const icon = document.querySelector('.search-hitarea-icon');
      if (!icon) return '';
      const r = icon.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit?.closest('label.search-hitarea') ? 'hitarea' : `${hit?.tagName ?? ''}.${(hit as HTMLElement | null)?.className ?? ''} y=${Math.round(r.top)}`;
    });
    expect(hitTargetTag).toBe('hitarea');

    // Verify no iOS focus-zoom inputs (<16px) and coarse-pointer 44px height on facets/sort.
    await page.getByRole('button', { name: 'Show filters' }).click();
    const inputChecks = await page.evaluate((coarse) => {
      const badInputs: string[] = [];
      for (const el of document.querySelectorAll('.facet-input, .facet-select, .sfb-sort')) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (parseFloat(cs.fontSize) < 15.9) badInputs.push(`${el.className}:font=${cs.fontSize}`);
        if (coarse && r.height < 43.5) badInputs.push(`${el.className}:h=${r.height}`);
      }
      return {
        badInputs,
        themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    }, isCoarse);
    expect(inputChecks.badInputs).toEqual([]);
    expect(inputChecks.themeColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(inputChecks.overflow).toBeLessThanOrEqual(0);
  });

  test('narrow phone (320x640) and landscape (844x390) keep zero overflow, valid hex theme-color, and 44px coarse targets', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      localStorage.setItem('cinematch-appearance:v1', JSON.stringify({ version: 1, motion: 'subtle', cardType: 'compact' }));
      localStorage.setItem('cinematch-vibe:v1', 'skipped');
    });
    await mockSearchResults(page);
    await page.route('**/api/tmdb/discover/**', async (route) => {
      const tv = route.request().url().includes('/discover/tv');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          page: 1,
          results: Array.from({ length: 6 }, (_, i) => ({
            id: i + 1,
            overview: 'Fixture overview.',
            genre_ids: [53, 18],
            original_language: 'en',
            vote_average: 7.5,
            vote_count: 2000,
            popularity: (tv ? 495 : 500) - (i + 1) * 10,
            poster_path: `/p${tv ? 't' : 'm'}${i + 1}.jpg`,
            backdrop_path: `/b${tv ? 't' : 'm'}${i + 1}.jpg`,
            ...(tv
              ? { name: `Show ${i + 1}`, first_air_date: `${2001 + i}-05-01` }
              : { title: `Movie ${i + 1}`, release_date: `${2001 + i}-05-01` }),
          })),
        }),
      });
    });
    await page.route('**/api/img/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#222"/></svg>',
      }),
    );

    for (const vp of [{ width: 320, height: 640 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(vp);
      await page.goto('/');
      const isCoarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches);
      await expect(page.locator('.lc-pause')).toBeVisible();
      const landing = await page.evaluate((coarse) => {
        const nav = document.querySelector('.lc-nav') as HTMLElement | null;
        const pause = document.querySelector('.lc-pause') as HTMLElement | null;
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
          navW: nav ? nav.getBoundingClientRect().width : null,
          navH: nav ? nav.getBoundingClientRect().height : null,
          pauseW: pause ? pause.getBoundingClientRect().width : null,
          pauseH: pause ? pause.getBoundingClientRect().height : null,
          coarse,
        };
      }, isCoarse);
      expect(landing.overflow, `${vp.width}x${vp.height} landing overflow`).toBeLessThanOrEqual(0);
      expect(landing.themeColor).toMatch(/^#[0-9a-f]{6}$/i);
      if (isCoarse && landing.navW) {
        expect(landing.navW).toBeGreaterThanOrEqual(44);
        expect(landing.navH ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect(landing.pauseW, `${vp.width}x${vp.height} pause control should be visible`).not.toBeNull();
      expect(landing.pauseH, `${vp.width}x${vp.height} pause control should be visible`).not.toBeNull();
      if (isCoarse) {
        expect(landing.pauseW ?? 0).toBeGreaterThanOrEqual(44);
        expect(landing.pauseH ?? 0).toBeGreaterThanOrEqual(44);
      }

      // Profile popover swatches & display name input
      await page.locator('.profile-btn').first().click();
      await expect(page.locator('.profile-popover.open')).toBeVisible();
      await page.evaluate(async () => {
        const popEl = document.querySelector('.profile-popover.open');
        if (!popEl) return;
        await Promise.all(popEl.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
      });
      const pop = await page.evaluate((coarse) => {
        const swatch = document.querySelector('.avatar-swatch') as HTMLElement | null;
        const emoji = document.querySelector('.avatar-emoji-choice') as HTMLElement | null;
        const nameInp = document.querySelector('.profile-name-input') as HTMLElement | null;
        return {
          swatchW: swatch ? swatch.getBoundingClientRect().width : 0,
          emojiW: emoji ? emoji.getBoundingClientRect().width : 0,
          nameFs: nameInp ? parseFloat(getComputedStyle(nameInp).fontSize) : 0,
          coarse,
        };
      }, isCoarse);
      expect(pop.nameFs).toBeGreaterThanOrEqual(15.9);
      if (isCoarse) {
        expect(pop.swatchW).toBeGreaterThanOrEqual(44);
        expect(pop.emojiW).toBeGreaterThanOrEqual(44);
      }
      await page.keyboard.press('Escape');

      // Search filters + Settings search font-size & overflow
      await page.goto('/search');
      await page.getByRole('button', { name: 'Show filters' }).click();
      const searchOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(searchOverflow, `${vp.width}x${vp.height} search overflow`).toBeLessThanOrEqual(0);
    }
  });
});
