import { defineConfig, devices } from '@playwright/test';

// Tests run against a production build with a dummy TMDB key and *mocked*
// TMDB responses (see tests/fixtures.ts) — no live API, deterministic data.
const PORT = 4321;
const NOKEY_PORT = 4322;
// CI builds dist-e2e and dist-e2e-nokey once in the primary `build` job and
// passes PLAYWRIGHT_SKIP_BUILD=1 so every parallel shard only runs `vite preview`.
const SKIP_BUILD = process.env.PLAYWRIGHT_SKIP_BUILD === '1';

// Pure Node/JS specs that never touch a browser `page` fixture. Running these
// once in the `logic` project instead of 5× inside Chromium/WebKit/Firefox cuts
// ~40 redundant browser-job spec runs per CI push.
const NON_BROWSER_SPECS = /(?:ai-manifest-script|local-ai-diagnostics|local-ai-engine|local-ai-integrity|local-ai-policy|model-proxy|profile-storage|worker-route)\.spec\.ts$/;

const UI_IGNORE = [/unit/, NON_BROWSER_SPECS];
const UI_IGNORE_NO_VISUAL = [/unit/, /visual\.spec\.ts/, NON_BROWSER_SPECS];

export default defineConfig({
  testDir: './tests',
  // Playwright's default matches `*.test.ts` too, which would pull in the
  // Node/Bun unit suite in tests/unit/. Every browser spec here is `*.spec.ts`.
  testMatch: '**/*.spec.ts',
  testIgnore: [/unit/],
  fullyParallel: true,
  // Each test drives a real browser through a multi-screen flow; give them
  // room, and keep parallelism modest so the shared preview server and CPU
  // aren't the thing being tested.
  timeout: 60_000,
  expect: { timeout: 8_000 },
  // At most three browser workers everywhere: each test drives a real
  // multi-screen flow, and more workers make the shared preview server and
  // host CPU the thing being measured instead of the app.
  workers: 3,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // Playwright WebKit bypasses `page.route()` mocks once an app-shell Service Worker
    // claims the page (even for pass-through `/api/*` requests), causing live TMDB 401s.
    // `tests/pwa.spec.ts` still validates `/manifest.webmanifest`, `/sw.js`, and offline
    // watchlist storage directly.
    serviceWorkers: 'block',
  },
  projects: [
    // Pure Node/JS logic specs (no browser launched).
    { name: 'logic', testMatch: NON_BROWSER_SPECS, testIgnore: [/unit/] },
    // Fast gate (npm test): the two original Chromium projects.
    { name: 'chromium-desktop', testIgnore: UI_IGNORE, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'chromium-mobile', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Pixel 7'] } },
    // Device matrix (npm run test:devices): layout extremes, tablets, landscape.
    { name: 'chromium-tablet', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['iPad Mini'], defaultBrowserType: 'chromium' } },
    { name: 'chromium-small', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Desktop Chrome'], viewport: { width: 320, height: 640 }, hasTouch: true } },
    { name: 'chromium-landscape', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Pixel 7 landscape'] } },
    // Engine matrix (npm run test:engines): the renderers users actually have.
    { name: 'webkit-desktop', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } } },
    { name: 'webkit-mobile', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['iPhone 15'] } },
    { name: 'firefox-desktop', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
    // Firefox does not support `isMobile`; emulate the small screen without it.
    { name: 'firefox-mobile', testIgnore: UI_IGNORE_NO_VISUAL, use: { ...devices['Desktop Firefox'], viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: [
    {
      // `--bypass-lock` allows the keyed and key-less preview servers to run
      // side by side under Vite 8.4's `vite:command-lock` plugin. Invoking Vite
      // via `node` avoids `npx` overhead and works identically on Windows/macOS/Linux.
      command: SKIP_BUILD
        ? `node node_modules/vite/bin/vite.js preview --outDir dist-e2e --port ${PORT} --strictPort --bypass-lock`
        : `node node_modules/vite/bin/vite.js build --outDir dist-e2e --emptyOutDir && node node_modules/vite/bin/vite.js preview --outDir dist-e2e --port ${PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${PORT}`,
      // Cross-platform: Playwright's env field works on Windows cmd,
      // PowerShell, macOS and Linux; `VAR=value cmd` does not.
      env: { VITE_TMDB_KEY: 'test-fixture-key', VITE_SENTRY_DSN: '' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // A second build with *no* TMDB credential, for the "no key → no request,
      // static sample visual" case. Uses the same wrapper script as CI so
      // VITE_TMDB_DISABLED / VITE_OMDB_DISABLED stay identical across local & CI.
      command: SKIP_BUILD
        ? `node node_modules/vite/bin/vite.js preview --outDir dist-e2e-nokey --port ${NOKEY_PORT} --strictPort --bypass-lock`
        : `node scripts/build-e2e-nokey.mjs && node node_modules/vite/bin/vite.js preview --outDir dist-e2e-nokey --port ${NOKEY_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${NOKEY_PORT}`,
      env: { VITE_TMDB_DISABLED: 'true', VITE_OMDB_DISABLED: 'true', VITE_TMDB_KEY: '', VITE_TMDB_TOKEN: '', VITE_SENTRY_DSN: '' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
