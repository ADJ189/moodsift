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
    const hitTargetTag = await page.evaluate(() => {
      const icon = document.querySelector('.search-hitarea-icon');
      if (!icon) return '';
      const r = icon.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit?.closest('label.search-hitarea') ? 'hitarea' : (hit?.tagName ?? '');
    });
    expect(hitTargetTag).toBe('hitarea');
  });
});
