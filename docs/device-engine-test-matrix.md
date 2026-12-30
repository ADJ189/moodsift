# Device and browser-engine test matrix

Records what is exercised, on which engine and form factor, and what remains
simulated. Skipped tests are stated with their reason and never counted as
passes.

## Projects (`playwright.config.ts`)

Playwright (`@playwright/test` `1.66.1`) ships Chromium 161, Firefox 162, and
WebKit 27.2. Every project runs against production builds (`dist-e2e/` and
`dist-e2e-nokey/`) with mocked TMDB responses; no live API is called.

| Project | Engine | Emulation | Typical use |
|---|---|---|---|
| `logic` | Node 26 (no browser!) | Pure Node/JS specs (8 files) | `npm run test:logic`, CI `logic-specs` |
| `chromium-desktop` | Chromium 161 | Desktop Chrome, 1280 × 800 | Fast UI gate (`npm test`), CI |
| `chromium-mobile` | Chromium 161 | Pixel 7, touch, `isMobile` | Fast UI gate (`npm test`), CI |
| `chromium-tablet` | Chromium 161 | iPad Mini, touch | `test:devices` |
| `chromium-small` | Chromium 161 | 320 × 640, touch | `test:devices` |
| `chromium-landscape` | Chromium 161 | Pixel 7 landscape | `test:devices` |
| `webkit-desktop` | WebKit 27.2 | Desktop Safari, 1280 × 800 | `test:engines` / `test:matrix`, CI |
| `webkit-mobile` | WebKit 27.2 | iPhone 15 | `test:engines` / `test:devices`, CI |
| `firefox-desktop` | Firefox 162 | Desktop Firefox, 1440 × 900 | `test:engines`, CI |
| `firefox-mobile` | Firefox 162 | 390 × 844, touch, **no `isMobile`** | `test:engines` / `test:devices` (local) |

All projects cap **`workers: 3`**.

### Spec split (23 `tests/*.spec.ts` files)

- **Browser-free `logic` project (8 specs):** `ai-manifest-script`, `local-ai-diagnostics`, `local-ai-engine`, `local-ai-integrity`, `local-ai-policy`, `model-proxy`, `profile-storage`, `worker-route`.
- **Browser UI projects (15 specs):** `a11y`, `appearance`, `design-options`, `flows`, `focus-hitboxes`, `landing-carousel`, `local-ai-settings`, `matrix`, `modal-contract`, `regressions`, `search-integrity`, `settings-integrity`, `settings-studio`, `taste-memory-ui`, `taste-shadow-ui` (+ opt-in `visual`).
- **Deleted duplicate:** `tests/local-ai-matrix.spec.ts` (covered by `tests/unit/local-ai-matrix.test.ts`; enforced absent by `tests/unit/hallmark.test.ts`).

## Commands

```bash
bun test tests/unit    # 122 pure-logic tests / 21 files (Node CI: `npm run test:unit`)
npm run taste:eval     # synthetic 6-persona × 5-seed multi-engine benchmark (docs/Taste-Engine-Benchmark.md)
npm run test:logic     # 8 non-browser Playwright specs (zero browser launch)
npm test               # chromium-desktop + chromium-mobile (14 UI specs)
npm run test:devices   # tablet, 320 px, landscape, webkit-mobile, firefox-mobile
npm run test:engines   # webkit-desktop/mobile, firefox-desktop/mobile
npm run test:matrix    # all 10 projects (slow; release check)
npm run test:visual    # opt-in screenshots; baselines are not committed
```

## CI layout (`.github/workflows/`)

- **`ci.yml`**: parallel `typecheck`, `oxlint`, Node 26 unit tests (`>= 105` floor), `dist/` build, path-filtered `rust-wasm` tests/clippy + WASM SHA-256 verification, and `npm audit --audit-level=high`.
- **`e2e.yml`**: builds `dist-e2e/` and `dist-e2e-nokey/` once (3-day artifact retention), runs **`logic-specs`** once with zero browser downloads, then fans out to 5 UI-only runners (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`).
- **`lighthouse.yml`**: Lighthouse CI (`v13`).
- **`codeql.yml`**: `javascript-typescript`, `actions`, and `rust` (`security-extended`).

## What is simulated, not real

| Area | How it is covered | What is not proven |
|---|---|---|
| TMDB / OMDb | Mocked in `tests/fixtures.ts` | Live API shape / rate limits |
| IMDb / Letterboxd | CSV fixtures in browser + unit tests | A user's real export |
| AI models | Injected runtime, fetch and cache (`local-ai-matrix.test.ts`, `logic` specs) | Real weight download, WebGPU/WASM inference, device memory pressure |
| WebGPU | Mocked `navigator.gpu.requestAdapter()` | Actual GPU adapters and drivers |
| Storage failure | Throwing `localStorage` and corrupt record | Browser-specific quota edge cases |
| Text zoom | `html { font-size: 200% }` | Browser UI zoom / OS text scaling |

## Active Cross-Browser Optimization Rules

Verified across `src/lib/browser-profile.ts`, CSS, and Workers:
- **Compositor blur bounds:** `header.css`, `primitives.css`, and `rating.css` read `--profile-blur-px` / `--profile-saturate-pct` so mobile Blink/Gecko/WebKit drop blur load automatically (poster card action pills remain blur-free).
- **WASM thread bounds:** `embedding-worker.ts` caps `numThreads` to `resolveBrowserProfile('auto').compute.wasmMaxThreads` (`1` on iOS WebKit, `2` on macOS WebKit / Android Blink / Gecko mobile, up to `4` on desktop Blink/Gecko).
- **Fetch concurrency bounds:** `ResultsScreen.svelte` caps OMDb `ENRICH_CONCURRENCY` by `profile.compute.maxConcurrentFetches` (`3–6` per engine/form factor).
- **LCP & scroll hygiene:** `PosterImage.svelte` omits forced `fetchpriority="low"` on lazy viewport posters; `WatchedLoggerModal.svelte` sets `overscroll-behavior: contain` and `content-visibility: auto; contain-intrinsic-size: 0 74px`; `#boot-loader img` honors `data-motion="off"` and `prefers-reduced-motion: reduce`.

## Latest verified snapshot (`Quadro @ 2a13d6b`)

| Run | Command | Result |
|---|---|---|
| Unit tests (Bun) | `bun test tests/unit` | **110 passed, 0 failed** (19 files, ~224 ms) |
| Unit tests (Node 26) | `npm run test:unit` | **110 passed, 0 failed** (19 files, ~757 ms) |
| Lint | `oxlint` | **0 warnings, 0 errors** |
| Typecheck | `npm run typecheck` | **0 errors** |
| Rust/WASM | `npm run test:rust` | **8 passed, 0 failed** (pre-revert, Rust unchanged since) |
| Logic specs | `npm run test:logic` | **96 passed, 0 failed** (pre-revert, logic unchanged since) |
| Targeted Settings & a11y UI | `settings-integrity`, `settings-studio`, `design-options`, `a11y` (Chromium desktop + mobile) | **63 passed, 0 failed, 1 skipped** (44.6 s) |
| Full `npm test` & `test:engines` | — | **Not re-run** since `2a13d6b` Settings revert |

## Reproducing a failure

```bash
npx playwright test tests/flows.spec.ts:20 --project=webkit-desktop --workers=1 --reporter=line
```
