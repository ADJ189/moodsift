# AGENTS.md — Moodsift contributor & agent guide

This file is the fast path for anyone (human or AI) changing Moodsift. It
records the architecture, engine/AI/storage invariants, privacy rules,
verification commands, and maintainer workflows. **Read this before editing
scoring, storage, AI, Worker code, or user-facing claims.** When this file and
the code disagree, the code wins — then update this file in the same change.

For humans: see [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## What Moodsift is

Moodsift (`v1.14.2`) is a Svelte 5 movie and TV recommendation web app. A
7-question adaptive quiz plus a few ratings feeds a **deterministic, client-side
scoring engine** over live TMDB catalog data. An optional on-device AI Web
Worker only rewords the rule-based explanation text — it never selects or
reorders titles. There are no accounts, no behavioral analytics, no Session
Replay, no cookies, and no server-side user data (only optional, opt-out
anonymous crash-only Sentry diagnostics when `VITE_SENTRY_DSN` is set).

- **Live:** <https://moodsift.adj189.workers.dev/>
- **Stack:** Svelte 5 + Strict TypeScript (`typescript` 7.1 native compiler + `svelte-check` via `@sveltejs/ts-content-mapper`) + Vite 8.4 (Rolldown/Oxc, Rust). Lint: `oxlint` 1.99 (Rust, 96 rules incl. `typescript`, `unicorn`, `oxc`, `import`).
- **Deploy target:** Real Cloudflare **Worker** (`wrangler.jsonc`, `main: worker/index.ts`, Workers Static Assets) — *not* Cloudflare Pages. Do not rename the Worker (`"name": "moodsift"` is the `workers.dev` subdomain; renaming creates a new, unconfigured Worker).

## Quick start & canonical toolchains

**Node 26 + npm** are canonical for GitHub Actions CI, `package-lock.json`,
Wrangler, and production builds. **Bun** is preferred locally for fast script
and unit-test execution. Do not introduce heavy JS linters, formatters, or test
frameworks when `oxlint`, Vite 8/Rolldown, TS 7, and Bun/Node already cover the
job.

```bash
npm ci                               # canonical install (CI uses --ignore-scripts --prefer-offline --no-audit --no-fund)
cp .env.example .env                 # VITE_TMDB_TOKEN (or VITE_TMDB_KEY) for live data; VITE_OMDB_KEY optional

# Local dev & checks (prefer Bun locally for speed)
bun run dev                          # Vite dev server on :5173 (mounts /models/ proxy)
bun run typecheck                    # tsc --noEmit --runExternalCode && svelte-check (TS 7.1 + .svelte)
bun run lint                         # oxlint (Rust, 96 rules; 0 warnings, 0 errors expected)
bun run build                        # npm run typecheck && vite build → dist/
bun test tests/unit                  # fast local unit, chaos, perf & hallmark runner (~350 ms, 18 files / 93 tests with scripts/bun-preload.ts)
npm run build:wasm                   # pure-Cargo build of crates/moodsift-core (baseline + SIMD + SHA-256 allowlist)
npm run test:rust                    # cargo test + clippy --target wasm32-unknown-unknown -- -D warnings

# Canonical Node 26 / CI commands
npm run test:unit                    # Node 26 native strip-only `node --test tests/unit/*.test.ts`
npm run build:e2e                    # dist-e2e/ (set VITE_TMDB_KEY=test-fixture-key)
npm run build:e2e:nokey              # dist-e2e-nokey/ via scripts/build-e2e-nokey.mjs (clears VITE_TMDB_KEY/TOKEN even if .env is set)
npm run worker:dev                   # run the real Cloudflare Worker locally against dist/
npm run deploy                       # npm run build && wrangler deploy
```

Browser test commands (Playwright `1.66.1`, capped at **`workers: 3`**):

```bash
npm test                             # fast gate: chromium-desktop + chromium-mobile (mocked TMDB)
npm run test:devices                 # chromium-tablet, chromium-small, chromium-landscape, webkit-mobile, firefox-mobile
npm run test:engines                 # webkit-desktop, webkit-mobile, firefox-desktop, firefox-mobile
npm run test:matrix                  # all 9 Playwright projects (slow; release check)
npm run test:visual                  # opt-in screenshot specs (VISUAL=1; baselines NOT committed)
```

One-time browser install (version-bound — re-run after every Playwright bump:
`1.66.1` uses Chromium 161 / Firefox 162 / WebKit 27.2):

```bash
npx --no-install playwright install chromium firefox webkit
```

Model manifest maintenance (requires `huggingface.co` access):

```bash
npm run ai:manifest                  # regenerate src/data/ai-manifest.json from pinned upstream commits
npm run ai:manifest:check            # release gate: committed manifest must match upstream
```

### Verification checklist (before calling work done)

1. `bun run typecheck` — must be 0 errors (checks `src/`, `worker/`, `tests/`, `vite.config.ts`, `playwright.config.ts`).
2. `bun run lint` — must be **0 warnings, 0 errors**.
3. `bun run build` — must succeed cleanly (`dist/`).
4. `bun test tests/unit` and/or `npm run test:unit` — all pure-logic unit tests pass. Keep explicit `.ts` extensions on relative runtime imports in pure modules and avoid non-erasable TypeScript syntax (e.g., constructor parameter properties) so Node 26's native strip-only runner works with zero flags.
5. `npm test` (and `npm run test:engines` / affected `--project=webkit-desktop` when touching UI animations, focus, storage, AI, or Worker code).

What CI actually runs (independent workflows mirroring CompressZ):

- `ci.yml` (`CI`): three parallel jobs (Node 26, `persist-credentials: false`):
  - `lint-and-typecheck` (`Lint, typecheck & build`): `npm ci --ignore-scripts --prefer-offline --no-audit --no-fund`, runs `typecheck`, `oxlint`, and `node --test --test-reporter=tap tests/unit/*.test.ts` (`>= 80` passing) **in parallel** so every check reports even if another fails, then builds `dist/`.
  - `rust-wasm` (`Rust WASM tests & clippy`): PR path-filtered for `crates/`, `scripts/build-wasm.mjs`, `public/wasm/`, `src/lib/wasm/`, `package.json`, and `ci.yml`; SHA-pinned `dtolnay/rust-toolchain`, `actions/cache@v6`, runs `npm run test:rust` and `node --test tests/unit/taste-v2.test.ts`.
  - `dependency-audit` (`Dependency advisory gate`): `npm audit --audit-level=high`.
- `e2e.yml` (`E2E`): independent of `ci.yml` (runs even if unit tests fail).
  - `build` (`Build dist bundle`): builds `dist-e2e/` (`VITE_TMDB_KEY=test-fixture-key`) and `dist-e2e-nokey/` once and uploads `e2e-dist`.
  - `playwright` (`Playwright (${{ matrix.name }})`): 5 matrix jobs (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`) reusing `e2e-dist` (`PLAYWRIGHT_SKIP_BUILD=1`, `--workers=3`, per-browser cache via `actions/cache@v6`, direct `./node_modules/.bin/*` invocations with no `npx`). `firefox-mobile` runs locally via `test:engines` / `test:devices` / `test:matrix`.
- `lighthouse.yml` (`Lighthouse CI`): independent of `ci.yml`; builds `dist/` and runs SHA-pinned `treosh/lighthouse-ci-action` v13 against `./lighthouserc.json`.
- `codeql.yml` (`CodeQL`): scans `javascript-typescript`, `actions`, and `rust` (`build-mode: none`, `queries: security-extended`) on pushes/PRs to `main`, weekly, and `workflow_dispatch`.
- Never claim a check passed if you could not run it — state explicitly what was skipped or blocked.

**PowerShell / Windows notes:** Do not use `&&` / `||` chaining or POSIX flags in PowerShell 5.1; use `;` with `$LASTEXITCODE` checks. Set env vars via `$env:VAR='value'` (e.g., `$env:VITE_TMDB_KEY='test-fixture-key'; npm run build:e2e`, `$env:PLAYWRIGHT_SKIP_BUILD='1'`). Playwright's `webServer` `env` block handles cross-platform vars automatically.

## Repository map (Phase 0–5 additions)

- **Svelte 5 Shell & Runes Bridges:** `src/App.svelte`, `src/components/**/*.svelte` (30 components incl. `TopNavBar.svelte` default, optional `SpatialSidebar.svelte` & compact dock), `src/state/{app,appearance,compare,profile,ui,workspace}.svelte.ts`.
- **Browser Profiles & Telemetry:** `src/lib/browser-profile.ts` (6 Blink/WebKit/Gecko × Desktop/Mobile profiles + zero-network SIMD probe), `src/lib/sentry.ts` (`@sentry/svelte`, env-only DSN, default-ON crash-only, live opt-out), `src/lib/sentry-privacy.ts` (CompressZ-style strict allowlist scrubber).
- **Taste Engine v2 & Rust/WASM:** `src/lib/taste/{spec,features,reference-v2,eval}.ts`, `crates/moodsift-core/` (`score`, `rank`, `eval`, `import`, `artwork`, `search`), `scripts/build-wasm.mjs`, `src/lib/wasm/{verifiedWasm,wasmChecksums,coreBridge}.ts` (`1,040 B` gzipped).
- **Phase 2–4 Domain Modules:** `src/lib/resource-guard.ts`, `src/lib/catalog-cache.ts`, `src/lib/content-filters.ts`, `src/lib/link-resolver.ts`, `src/lib/query-parser.ts`, `src/lib/router.ts`, `src/lib/mood-spaces.ts`, `src/lib/up-next.ts`, `src/lib/adaptive-theme.ts`, `src/lib/settings-schema.ts`.
- **Unit, Chaos, Perf & Hallmark Suites:** `tests/unit/` (18 files / 93 tests incl. `chaos-monkey.test.ts`, `perf-budgets.test.ts`, `taste-v2.test.ts`, `phase2-3-4.test.ts`, `browser-profile.test.ts`, `sentry-privacy.test.ts`, `hallmark.test.ts`, `worker-proxies.test.ts`, `preload-guard.test.ts`, `search-facets.test.ts`).

```
index.html                      HTML shell + theme-color split meta
wrangler.jsonc                  Cloudflare Worker config (name: "moodsift", run_worker_first: true)
vite.config.ts                  Vite 8 build (manual chunks: llm, ambient) + /models/ dev/preview proxy
playwright.config.ts            9-project matrix (workers: 3, PLAYWRIGHT_SKIP_BUILD=1, keyed + keyless servers)
tsconfig.json                   strict TS 7, allowImportingTsExtensions, noEmit, includes tests/
.oxlintrc.json                  oxlint plugins: typescript, unicorn, oxc, import
lighthouserc.json               Lighthouse CI assertions
worker/
  index.ts                      Worker entry: ASSETS + COOP/COEP + CSP + /api/* + /wasm/*.wasm + /models/
  cors.ts                       strict CORS origin validator + preflight handler
  tmdb-proxy.ts                 same-origin allowlisted TMDB v3 relay (TMDB_TOKEN/TMDB_KEY Worker secrets)
  omdb-proxy.ts                 optional same-origin OMDb relay (OMDB_KEY Worker secret)
  image-proxy.ts                same-origin allowlisted TMDB artwork relay (/api/img/{size}/{file})
  model-proxy.ts                strict same-origin Hugging Face relay (allow-listed repos + 40-char SHAs)
  dev-proxy.ts                  Vite dev/preview middleware wrapping all Worker relays
scripts/
  bun-preload.ts                deterministic Bun preload (env defaults, fetch guard, DOM stubs)
  build-e2e-nokey.mjs           cross-platform keyless build wrapper (sets VITE_TMDB_DISABLED/VITE_OMDB_DISABLED)
  build-wasm.mjs                pure-Cargo Rust/WASM build + SHA-256 allowlist generator
  generate-ai-manifest.mjs      regenerates/verifies src/data/ai-manifest.json from upstream HF commits
src/
  main.ts                       app bootstrap
  vite-env.d.ts                 Vite client env types
  components/
    landing-carousel.ts         swipeable popular-titles gallery (Pointer Events + CSS transforms)
  data/
    quiz-questions.ts           adaptive 7-question quiz definitions
    rating-seeds.ts             fallback calibration anchors
    ai-manifest.json            generated SHA-256 + byte sizes for pinned model repos/dtypes
  screens/
    landing.ts                  eager hero + live gallery (or static sample card with no key/error)
    quiz.ts                     lazy chunk: adaptive quiz flow
    rating.ts                   lazy chunk: genre-weighted rating calibration + CSV import
    results.ts                  lazy chunk: scored shelves, featured card, compare, re-curation, AI reasons
    search.ts                   lazy chunk: TMDB similarity & person credits (NOT engine.ts)
  styles/
    tokens.css                  design tokens, light/dark themes, appearance modifiers, reduced motion
    primitives.css              buttons, chips, toasts, shared surfaces
    palettes.css                8 palettes (separate contrast-checked dark & light maps)
    cards.css, effects.css      card types, design styles, layouts, tilt/glow/transition intensity
    global.css, header.css, modal.css, credits.css
    landing.css, landing-carousel.css, quiz.css, rating.css, results.css, search.css, settings.css
  lib/
    # Core state, DOM & catalog
    dom.ts                      el(), mount(), buildPosterImage() — the entire UI builder
    store.ts                    pub-sub state store (the whole "framework")
    types.ts                    shared domain types
    app-version.ts              APP_VERSION (must match package.json version; tested)
    media-key.ts                composite `movie:123` / `tv:123` identity (IDs collide across types!)
    tmdb.ts                     live catalog (/discover, search/multi, recommendations, similar, providers, credits)
    omdb.ts                     optional RT / Metacritic / IMDb signal (Number.isFinite guarded)
    region.ts                   streaming-region preference (~50 countries)
    # Scoring & imports
    engine.ts                   deterministic scoring: quiz + ratings → matchPct + reasons; era is HARD filter
    rating-pool.ts              calibration list (~75% genre-weighted to mood)
    letterboxd.ts               Letterboxd ratings CSV importer (reuses parseCsv from imdb.ts)
    imdb.ts                     IMDb ratings CSV importer (1–10 → 0.5–5 stars) + shared parseCsv()
    # Local persistence
    storage.ts                  safe localStorage wrappers (handles blocked/full storage)
    profile.ts                  local profile, history sanitizer, Taste Memory merge/pause/erase
    profile-codec.ts            MOODPROFILE|2|lz-utf16|<LZ-String> (storage optimisation, NOT encryption)
    # Shared UI modules (reuse across screens)
    header.ts, icons.ts, toast.ts, a11y.ts, artwork.ts, fx.ts, ambient.ts
    card-ui.ts, match-ui.ts, rating-ui.ts, providers-ui.ts, credits-ui.ts, compare.ts
    command-palette.ts, taste-memory-ui.ts
    # Appearance / Settings Studio
    appearance.ts               single source of truth for data-* prefs, palettes, undo/redo, looks, export/import
    theme.ts                    thin facade over appearance.ts (one place touches data-theme)
    fonts.ts                    8 self-hosted Fontsource pairings (no remote font CDN)
    settings-panel.ts           9-tab Settings Studio drawer (live preview, roving tabindex, Toast Undo)
    settings-previews.ts        live miniature stage previews driven by <html> attributes
    # On-device AI
    ai-policy.ts                SOURCE OF TRUTH: pinned repos, 40-char SHAs, eligibility, output validation
    ai-settings.ts              AI mode (independent storage key: cinematch-local-ai:v1)
    ai-integrity.ts             streaming SHA-256 + byte-size verification + resolve/main → SHA rewrite
    sha256.ts                   incremental pure-TS SHA-256
    ai-diagnostics.ts           failure classification, device signals, mode recommendations
    ai-diagnostics-ui.ts        "Test on this device" UI card
    ai-engine.ts                pure/injectable loader, smoke check, serial generation queue
    ai-worker.ts                thin Web Worker wiring for Transformers.js
    llm.ts                      main-thread wrapper (timeouts, cache, status, abort)
tests/
  fixtures.ts                   mockTmdb, mockSearchResults, completeQuiz, toResults, openSettings
  unit/*.test.ts                8 pure-logic suites (node:test + assert/strict; Bun + Node 26)
  *.spec.ts                     Playwright E2E, a11y (axe), matrix, Worker, proxy, AI & regression specs
docs/
  Moodsift-Local-AI-Engine-Policy.md   on-device AI contract
  Moodsift-Taste-Memory.md             local profile & Taste Memory design
  device-engine-test-matrix.md         cross-engine/device coverage matrix
  visual-redesign-spec.md              Settings Studio & visual-direction spec
  design-audit.md                      audit notes & anti-slop review
  ui-framework-evaluation.md           why Moodsift stays framework-free
design.md                       portable design system & anti-slop rules
```

When you add, move, or change the purpose of a file listed in `README.md`'s
Architecture section, update `README.md` (and this map) in the same change.

## Hard constraints (do not violate)

1. **Svelte 5 runes architecture, zero React.** Build UI with Svelte 5 components under `src/components/` and runes state bridges under `src/state/*.svelte.ts`. Keep pure domain modules in `src/lib/` free of Svelte imports and Node 26 strip-only safe (explicit `.ts` extensions on relative runtime imports).
2. **Strict TypeScript, zero new `any`.** `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch` are on. Don't add casts beyond the existing isolated worker boundaries.
3. **Shared markup goes in `src/lib/*-ui.ts`** whenever more than one screen uses it (`providers-ui.ts`, `credits-ui.ts`, `rating-ui.ts`, `card-ui.ts`, `match-ui.ts`, `taste-memory-ui.ts`).
4. **Deterministic ranking.** `src/lib/engine.ts` owns all scoring and ordering. On-device AI only rewords supplied rule-based reasons.
5. **Presentation stays presentation-only.** Card type, design style, layout, and search type must never change what is searched, scored, or stored, and must never override Reduced Motion, Reduced Transparency, High Contrast, text size, or user layout prefs. **"Motion: Off always wins."**
6. **Honest UX copy.** Never overclaim: compression is "storage optimisation, not encryption"; model sizes are "approximate weight-file sizes"; device heuristics aren't free RAM; unavailable fields say so instead of guessing; landing gallery titles are "popular, not personalised."
7. **Accessibility is a requirement, not polish:** keyboard operable (roving tabindex, focus traps, Escape restore), screen-reader labelled, WCAG AA contrast in every palette (dark & light), and axe checks pass.

## Domain invariants (easy to break)

- **Movie/TV ID collisions.** TMDB movie and TV IDs overlap. Always key ratings, watchlist, caches, `getPersonBestWork()` deduplication, and imports by `media-key.ts` (`movie:123` / `tv:123`), never by bare numeric `id`. Test fixtures deliberately reuse IDs to catch regressions.
- **Search is not the quiz engine.** `src/screens/search.ts` uses TMDB's own `/recommendations`, `/similar`, and person credits — never route it through `engine.ts`.
- **Never a dead end.** Preserve `ensureBatch()`'s escalation chain in `src/screens/results.ts` (ignore "shown" → later TMDB page → drop Precise floor → labeled repeat).
- **Era is a hard filter**, not a scoring nudge.
- **Rating debounce** on result cards is ~1.6 s; rated titles leave the scoring pool while recently rated cards stay visible with stars filled.
- **TMDB / OMDb honesty.** Show TMDB ratings only when votes exist; validate OMDb numeric fields with `Number.isFinite` (`src/lib/omdb.ts`).
- **CSV imports.** Re-importing Letterboxd or IMDb replaces only that provider's prior import — in-app ratings and other providers' imports stay untouched. Both share `parseCsv()` in `src/lib/imdb.ts` (UTF-8 BOM stripping, multiline quoted fields, `Number.isFinite` validation). IMDb maps 1–10 → 0.5–5 stars and preserves original rating/scale/provider; episodes/games/invalid rows are skipped and counted. `src/screens/rating.ts` guards CSV files at 10 MiB before decoding.
- **Version parity.** `APP_VERSION` in `src/lib/app-version.ts` must equal `package.json` `version` (`tests/local-ai-diagnostics.spec.ts` enforces this). Bump both together.
- **Env vars (`VITE_*`) are build-time only** — baked into the client bundle as Cloudflare build/project variables, never Worker secrets. Never commit `.env`.

## Privacy & local storage invariants

Nothing leaves the browser except TMDB requests, optional OMDb requests (if
`VITE_OMDB_KEY` is set), and — only if opted into on-device AI — public CDN
runtime fetches plus same-origin `/models/` model-file fetches relayed by the
Worker. No analytics, no cookies, no accounts, no new third-party requests. If a
change genuinely adds an outbound request or storage key, flag it prominently
and update `PRIVACY.md` and `CREDITS.md` in the same change.

| Key | Purpose |
| --- | --- |
| `cinematch.profile.v2` | `MOODPROFILE\|2\|lz-utf16\|<LZ-String payload>` — ratings, watchlist, avatar |
| `cinematch.profile.v1` | Legacy plain JSON; removed only after v2 is written, read back, decoded, sanitised, and verified identical |
| `cinematch.profile.v2.unreadable` | Unreadable v2 payload set aside — never overwritten or deleted |
| `cinematch.taste-memory:v1` | `{ version, paused }` |
| `cinematch-appearance:v1` | Appearance studio preferences (`mode`, `palette`, `cardType`, `designStyle`, `searchType`, motion, effects, `customAccent`) |
| `cinematch-theme` | Legacy theme key (read once on first run for migration) |
| `cinematch-looks:v1` | Saved appearance looks (up to 3) |
| `cinematch-vibe:v1` | One-time landing vibe selector state |
| `cinematch-local-ai:v1` | On-device AI mode (independent of appearance undo/redo, looks, export, and reset) |
| `cinematch-region` | Streaming region override |

(The `cinematch` prefix is historical from an earlier project name — keep it for compatibility.)

Storage rules:
- All profile writes go through `writeProfile()` (one write path; its result drives "Saved on this device / Session only / Not saved").
- Every load runs field-by-field sanitization (`Number.isSafeInteger(id)`, strict allow-lists).
- Unreadable data is set aside, never overwritten or deleted.
- Appearance reset/undo/export/import never touch ratings, watchlist, profile, Taste Memory, or AI mode.
- Always use `safeGet` / `safeSet` / `safeRemove` from `src/lib/storage.ts`. *(Known cleanup opportunity: `src/lib/region.ts` currently accesses `localStorage` directly inside `try/catch` — migrate it when touching `region.ts`.)*

## On-device AI invariants

Full policy: [docs/Moodsift-Local-AI-Engine-Policy.md](docs/Moodsift-Local-AI-Engine-Policy.md).

- **Reword only.** AI rewords rule-based reasons. Any failure, timeout, or invalid output keeps the original reasons.
- **Ready = init + smoke check + integrity.** Never shorten loading, init, smoke generation, or output validation to appear faster.
- **Serial & deterministic.** Runtime downloads happen on demand, never during `npm install`. No AI path receives stored ratings or the local profile.
- **Lightweight / data saver** returns immediately with zero imports, cache opens, hashes, or network requests.
- **Same-origin `/models/` relay** (`worker/model-proxy.ts`, mirrored in `vite.config.ts` via `worker/dev-proxy.ts`): allow-listed repos and 40-char commit SHAs from `src/lib/ai-policy.ts` only; GET/HEAD/Range only; manual redirect validation (HTTPS `huggingface.co` / `*.huggingface.co` / `*.hf.co`, max 5 hops); streamed body; never forward client credentials or query strings. Never allow `main`, branches, or tags.
- **Transformers.js 4.3.1 `resolve/main` quirk.** Discovery helpers (`get_pipeline_files` → `get_config` / `get_tokenizer_files`, progress metadata probes) omit `revision`. Keep `trackedFetch` in `src/lib/ai-integrity.ts` rewriting same-origin requests for the active candidate's exact repo to its pinned SHA.
- **Manifest & checksums.** Pinned SHAs live in `src/lib/ai-policy.ts` (source of truth). `src/data/ai-manifest.json` must be generated via `npm run ai:manifest`, never hand-edited. Checksum mismatches fail closed, discard the cache entry, and fall through to the next eligible candidate.
- **Do not override `wasmPaths`** in `src/lib/ai-worker.ts` (past bug caused 404s on every WASM load).
- **Hardware gating.** Multi-threaded WASM only when `self.crossOriginIsolated`; WebGPU only after a real `navigator.gpu.requestAdapter()`. Never silently switch to cloud AI or mutate the saved mode.

## Worker & security invariants

- **`run_worker_first: true`** in `wrangler.jsonc` so the Worker always stamps COOP/COEP (`credentialless`) and CSP headers on assets and prevents any future `dist/models/` file from shadowing the `/models/` relay.
- **Null-body responses** (`101`, `204`, `205`, `304`): pass `null` body when cloning/wrapping `ASSETS.fetch` responses in `worker/index.ts`.
- **`/api/recommend` is OFF by default.** `ai` and `RECOMMEND_LIMITER` bindings are commented out in `wrangler.jsonc`, the frontend never calls it, the route returns 503 without `env.AI`, rejects foreign `Origin` headers, and rejects >40 candidates instead of truncating. Without `RECOMMEND_LIMITER`, it returns 503 unless `ALLOW_UNSHARED_LIMIT === 'true'`, which opts into a per-isolate in-memory fallback limiter (`fallbackAllow`: 10 req/60 s per client key, max 500 keys, resets on eviction — **not** a shared quota across isolates; leave unset in production). Keep provider errors redacted.
- **CSP:** `frame-ancestors 'self'` is enforced; the full CSP ships as **Report-Only** until validated in a real browser. Do not promote/tighten without checking live console violations.
- **COOP/COEP (`credentialless`):** keep on all asset responses for `SharedArrayBuffer` / multi-threaded WASM while allowing cross-origin TMDB poster loads.

## Testing conventions

- **Mock everything external.** Never hit live TMDB/OMDb/Hugging Face from tests. Use `tests/fixtures.ts` (`mockTmdb`, `mockSearchResults`, `completeQuiz`, `toResults`, `openSettings`).
- **Keyless build (`:4322`)** tests "no key → zero TMDB requests, static sample card." Both `vite preview` servers run side by side with `--bypass-lock` (required by Vite 8.4's `vite:command-lock`).
- **Keep `workers: 3` or lower** everywhere — never add overrides that bypass `playwright.config.ts`.
- **Keep `PLAYWRIGHT_SKIP_BUILD=1` working** so parallel CI jobs reuse shared build artifacts.
- **Never use fixed sleeps for async mounts or CSS animations.**
  - `toResults()` waits for `.results-body .result-card:not(.skeleton-card)` (NOT bare `.result-card`, which matches loading skeletons!).
  - On landing, wait for `.lc.is-ready, .hero-visual` with `{ state: 'attached' }` (`.hero-visual` is `display: none` at `<=520px`) before settling animations or scanning with axe.
  - In `tests/a11y.spec.ts`, use `waitForAnimations(page)` (waits for finite Web Animations to settle across repeated rAF passes) instead of `waitForTimeout()`, so slow software-rendered WebKit CI never scans mid-fade opacity.
  - For Toast Undo tests, avoid burning the `5200ms` auto-dismiss window on lazy tab builds or entrance animations (`motion: 'off'`, pre-warm tabs, assert `.toast-action` visibility right after the trigger).
- **Engine quirks:** CDP input synthesis (`newCDPSession`) is Chromium-only (explicitly skip on other engines with a reason). Firefox does not support `isMobile` contexts.
- **Unit tests (`tests/unit/*.test.ts`):** use `node:test` + `node:assert/strict` for all new pure logic (codec, policy, parser, scoring, proxy helpers). Ignored by Playwright (`testIgnore: [/unit/]`), type-checked by `tsc --noEmit`, and run identically on Bun and Node 26.
- **New UI** requires a flow/regression test for changed behavior and an axe scan for new Settings sections, card types, design styles, or search types. Visual baselines are intentionally uncommitted (`tests/**/*-snapshots/` is gitignored).

## Known limitations / improvement backlog

Do not claim these ship until they do:

- **Full CSP** is still Report-Only — promote only after verifying zero violations in live browsers.
- **`/models/` edge caching:** successful pinned responses (including `206` Range) carry 1-year immutable `Cache-Control`, but there is no explicit Cloudflare R2 / Cache API layer yet.
- **`src/lib/region.ts`** still calls `localStorage` directly inside `try/catch` instead of `src/lib/storage.ts` wrappers.
- **Action toast duration (`5200ms` in `src/lib/toast.ts`)** is tight when switching Settings tabs before clicking Undo (worth considering `~8000ms` in a user-visible UX change).
- **Real-device Safari/iOS parity & live AI model downloads:** Playwright WebKit is not physical Safari; verify real model loads and the deployed Worker separately when changing AI or Worker code.
- **Real-runtime Transformers.js regression test / vendored bundle** are not present in this checkout; `tests/model-proxy.spec.ts` checks that the relay rejects `main`.
- **Toast / Settings / Search polish:** keep evaluating live console CSP reports, keyboard/screen-reader walkthroughs, and Worker cold-start/cache metrics.

## Style, docs & maintainer workflow

- Match existing patterns first. Small, scoped changes — don't mix refactors with features.
- Keep concise header comments explaining *why* (and update them when behavior changes).
- User-visible changes → add a `CHANGELOG.md` entry (`Added` / `Changed` / `Fixed` + short *why*, honest `Verification` section listing what ran and what didn't).
- Keep docs in sync in the same change: `README.md` (incl. Architecture), `PRIVACY.md`, `SECURITY.md`, `CREDITS.md`, `CHANGELOG.md`.
- Don't invent checksums, ratings, test results, or performance numbers.

### Delivering changes

At the end of every task provide:

1. **Files added / modified / deleted** — explicit list of changed paths.
2. **Verification summary** — exact commands run (`typecheck`, `lint`, `build`, unit/Playwright tests) and results, plus anything you could not run.
3. **Adjacent bugs / follow-ups noticed** — flag clearly; fix only if in scope or trivially safe.

Do not paste full updated file contents unless asked.
