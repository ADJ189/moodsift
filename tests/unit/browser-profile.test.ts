// Unit test (Node `node --test` / Bun `bun test`): verifies 6-profile browser
// engine detection (Blink / WebKit / Gecko × Desktop / Mobile) and overrides.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BROWSER_PROFILE_IDS,
  BROWSER_PROFILES,
  detectBrowserProfileId,
  resolveBrowserProfile,
} from '../../src/lib/browser-profile.ts';

test('detects desktop Blink, Gecko (Firefox / Zen), and WebKit accurately', () => {
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36',
    }),
    'chromium-desktop'
  );
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0',
    }),
    'gecko-desktop'
  );
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    }),
    'webkit-desktop'
  );
});

test('detects mobile profiles and forces all iOS/iPadOS browsers to webkit-mobile', () => {
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Mobile Safari/537.36',
    }),
    'chromium-mobile'
  );
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0',
    }),
    'gecko-mobile'
  );
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/161.0 Mobile/15E148 Safari/604.1',
    }),
    'webkit-mobile'
  );
  assert.equal(
    detectBrowserProfileId({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    }),
    'webkit-mobile'
  );
});

test('manual override wins over UA detection and enforces safe mobile ceilings', () => {
  const forced = resolveBrowserProfile('gecko-desktop', {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  assert.equal(forced.id, 'gecko-desktop');
  assert.equal(forced.interaction.scrollbarStyle, 'thin');
  assert.equal(forced.glass.chromeStyle, 'gecko-vibrant');

  assert.equal(BROWSER_PROFILE_IDS.length, 6);
  assert.equal(BROWSER_PROFILES['webkit-mobile'].compute.wasmMaxThreads, 1);
  assert.equal(BROWSER_PROFILES['webkit-mobile'].compute.maxCanvasPixels, 16_000_000);
});
