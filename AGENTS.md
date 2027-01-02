# AGENTS.md — Moodsift contributor & agent guide

Fast path for anyone (human or AI) changing Moodsift. Records architecture,
engine/AI/storage invariants, privacy rules, verification commands, and
maintainer workflows. **Read this before editing scoring, storage, AI, Worker
code, or user-facing claims.** When this file and the code disagree, the code
wins — then update this file in the same change.

For humans: see [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## What Moodsift is

Moodsift (`v1.15.0`) is a Svelte 5 movie and TV recommendation web app. A
7-question adaptive quiz plus ratings feeds a **deterministic, client-side
scoring engine** over proxied TMDB catalog data. An optional on-device AI Web
Worker only rewords rule-based explanation text — it never selects or reorders
titles. No accounts, no behavioral analytics, no Session Replay, no cookies, and
no server-side user data (only optional, opt-out anonymous crash-only Sentry
diagnostics when `VITE_SENTRY_DSN` is set).

- **Live:** <https://moodsift.adj189.workers.dev/>
- **Stack:** Svelte 5 runes + Strict TypeScript (`typescript` 7.1 native compiler + `svelte-check` via `@sveltejs/ts-content-mapper`) + Vite 8.4 (Rolldown/Oxc, Rust). Lint: `oxlint` 1.100 (Rust, 96 rules incl. `typescript`, `unicorn`, `oxc`, `import`).
- **Deploy target:** Real Cloudflare **Worker** (`wrangler.jsonc`, `main: worker/index.ts`, Workers Static Assets, `run_worker_first: true`) — *not* Cloudflare Pages. Do not rename `"name": "moodsift"` (it is the `workers.dev` subdomain).

## Quick start & canonical toolchains

**Node 26 + npm** are canonical for GitHub Actions CI, `package-lock.json`,
Wrangler, and production builds. **Bun** is preferred locally for fast script
and unit-test execution (`bunfig.toml` preloads `scripts/bun-preload.ts`). Do
not introduce heavy JS linters, formatters, or test frameworks when `oxlint`,
Vite 8/Rolldown, TS 7, and Bun/Node already cover the job.

```bash
npm ci                               # canonical install (CI uses --ignore-scripts --prefer-offline --no-audit --no-fund)
cp .env.example .env                 # local dev proxy reads TMDB_TOKEN/TMDB_KEY & optional OMDB_KEY

# Local dev & checks (prefer Bun locally for speed)
bun run dev                          # Vite dev server on :5173 (mounts worker/dev-proxy.ts relays)
bun run typecheck                    # tsc --noEmit --runExternalCode && svelte-check (TS 7.1 + .svelte)
bun run lint                         # oxlint (Rust, 96 rules; 0 warnings, 0 errors expected)
bun run build                        # npm run typecheck && vite build → dist/
bun test tests/unit                  # fast local unit suite (31+ files / 214+ tests with scripts/bun-preload.ts)
npm run taste:eval                   # synthetic 6-persona × 5-seed Taste v1/v2/v3 benchmark (docs/Taste-Engine-Benchmark.md)
npm run test:logic                   # 8 pure-Node Playwright specs (no browser launched)
npm run build:wasm                   # pure-Cargo build of crates/moodsift-core (ABI v6 single canonical binary + checksums)
npm run test:rust                    # cargo test + clippy --target wasm32-unknown-unknown -- -D warnings

# Canonical Node 26 / CI commands
npm run test:unit                    # Node 26 native strip-only `node --test tests/unit/*.test.ts` (214+ tests)
npm run build:e2e                    # dist-e2e/ (set VITE_TMDB_KEY=test-fixture-key)
npm run build:e2e:nokey              # dist-e2e-nokey/ via scripts/build-e2e-nokey.mjs
npm run worker:dev                   # run the real Cloudflare Worker locally against dist/
npm run deploy                       # npm run build && wrangler deploy
```

Browser test commands (Playwright `1.66.1`, capped at **`workers: 3`**):

```bash
npm test                             # fast UI gate: chromium-desktop + chromium-mobile (mocked TMDB)
npm run test:devices                 # chromium-tablet, chromium-small, chromium-landscape, webkit-mobile, firefox-mobile
npm run test:engines                 # webkit-desktop, webkit-mobile, firefox-desktop, firefox-mobile
npm run test:matrix                  # all 10 Playwright projects (logic + 9 browser projects; slow release check)
npm run test:visual                  # opt-in screenshot specs (VISUAL=1; baselines NOT committed)
```

One-time browser install (`1.66.1` uses Chromium 161 / Firefox 162 / WebKit 27.2):

```bash
npx --no-install playwright install chromium firefox webkit
```

Model manifest maintenance (requires `huggingface.co` access):

```bash
npm run ai:manifest                  # regenerate src/data/ai-manifest.json from pinned upstream commits
npm run ai:manifest:check            # release gate: committed manifest must match upstream
```

### Verification checklist (before calling work done)

1. `bun run typecheck` — 0 errors (checks `src/`, `worker/`, `tests/`, `vite.config.ts`, `playwright.config.ts`).
2. `bun run lint` — **0 warnings, 0 errors**.
3. `bun run build` — succeeds cleanly (`dist/`).
4. `bun test tests/unit` and `npm run test:unit` — identical pass counts (currently **214/214** across 31+ files). Keep explicit `.ts` extensions on relative runtime imports in pure modules and avoid non-erasable TypeScript syntax so Node 26's native strip-only runner works with zero flags.
5. `npm run test:logic` — 8 pure-Node specs pass with zero browser launch.
6. `npm test` (and `npm run test:engines` / affected `--project=webkit-desktop` when touching UI animations, focus, storage, AI, or Worker code).
7. Never claim a check passed if you could not run it — state explicitly what was skipped or blocked.

What CI actually runs:

- `ci.yml` (`CI`, `paths-ignore: ['**.md', 'docs/**']` on `push`):
  - `lint-and-typecheck`: `npm ci --ignore-scripts --prefer-offline --no-audit --no-fund`, runs `typecheck`, `oxlint`, and `node --test --test-reporter=tap tests/unit/*.test.ts` (`>= 195` passing) in parallel, then builds `dist/`.
  - `rust-wasm`: PR path-filtered for `crates/`, `scripts/build-wasm.mjs`, `public/wasm/`, `src/lib/wasm/`, `package.json`, and `ci.yml`; runs `npm run test:rust` and `node --test tests/unit/taste-v2.test.ts`.
  - `dependency-audit`: `npm audit --audit-level=high`.
- `e2e.yml` (`E2E`, `paths-ignore: ['**.md', 'docs/**']` on `push`):
  - `build`: builds `dist-e2e/` and `dist-e2e-nokey/` once (`e2e-dist`, retention **3 days**).
  - `logic-specs`: runs the 8 pure-Node specs once via `--project=logic` with zero browser install.
  - `playwright`: 5 UI-only matrix jobs (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`; `--workers=3`, per-browser cache via `actions/cache@v6`).
- `lighthouse.yml` (`Lighthouse CI`, `paths-ignore: ['**.md', 'docs/**']`): builds `dist/` and runs SHA-pinned `treosh/lighthouse-ci-action` v13 against `./lighthouserc.json`.
- `codeql.yml` (`CodeQL`, `paths-ignore: ['**.md', 'docs/**']` + weekly cron): scans `javascript-typescript`, `actions`, and `rust` (`build-mode: none`, `queries: security-extended`).

**PowerShell / Windows notes:** Do not use `&&` / `||` chaining or POSIX flags in PowerShell 5.1; use `;` with `$LASTEXITCODE` checks. Set env vars via `$env:VAR='value'`.

## Repository map

```text
index.html                      HTML shell + theme-color split meta
wrangler.jsonc                  Cloudflare Worker config (name: "moodsift", run_worker_first: true, fetch_redirect_error, traces.enabled: false)
vite.config.ts                  Vite 8 build + worker/dev-proxy.ts middleware
playwright.config.ts            10 projects: `logic` (8 pure-Node specs) + 9 browser UI projects (workers: 3)
tsconfig.json                   strict TS 7, allowImportingTsExtensions, noEmit, includes tests/
.oxlintrc.json                  oxlint plugins: typescript, unicorn, oxc, import
lighthouserc.json               Lighthouse CI assertions
bunfig.toml                     Bun preload configuration (scripts/bun-preload.ts)
crates/moodsift-core/           pure-Cargo Rust/WASM crate (ABI v6: score, score_v2, holdout_metrics, cosine, zscore, rank_norm, rocchio, multi-interest, MMR, fuzzy search)
public/wasm/                    moodsift_core.wasm (60,283 B / 23,068 B gz; single canonical binary)
worker/
  index.ts                      Worker entry: ASSETS + COOP/COEP + enforced CSP + /api/* + /wasm/*.wasm + /models/* + .map block
  cors.ts                       strict CORS origin validator + preflight handler
  rate-limit.ts                 per-relay in-memory rate limits
  tmdb-proxy.ts                 same-origin allowlisted TMDB v3 relay (TMDB_TOKEN/TMDB_KEY Worker secrets)
  omdb-proxy.ts                 optional same-origin OMDb relay (OMDB_KEY Worker secret)
  series-graph-proxy.ts         optional same-origin Series/Films Graph relay (SERIES_GRAPH_KEY, split 6h/no-store cache)
  image-proxy.ts                same-origin allowlisted TMDB artwork relay (/api/img/{size}/{file})
  model-proxy.ts                strict same-origin Hugging Face relay (allow-listed repos + 40-char SHAs from ai-policy & embeddings)
  dev-proxy.ts                  Vite dev/preview middleware wrapping all Worker relays
scripts/
  bun-preload.ts                deterministic Bun preload (env defaults, fetch guard, DOM stubs)
  build-e2e-nokey.mjs           cross-platform keyless build wrapper
  build-wasm.mjs                pure-Cargo Rust/WASM build + SHA-256 allowlist generator
  generate-ai-manifest.mjs      regenerates/verifies src/data/ai-manifest.json from upstream HF commits
  taste-eval.mjs                  multi-engine benchmark (v1/v2/v3, 6 personas × 5 seeds + real CSV/backup dataset mode)
src/
  main.ts                       app bootstrap (static SIL OFL Fontsource defaults)
  App.svelte                    Svelte 5 shell (Top Bar default, optional Sidebar / Compact dock)
  state/                        app, appearance, compare, profile, ui, workspace (.svelte.ts runes bridges)
  components/                   45 Svelte 5 components across:
    cards/                      PosterShelf, TitleCard
    landing/                    LandingScreen, SampleCard, TopShelfHero
    modals/                     CommandPalette, CompareDialog, CompareTray, ShortcutHelpModal, TitleDetailModal
    quiz/                       QuizScreen
    rating/                     RatingScreen
    results/                    ResultsScreen
    search/                     SearchStage, SearchInput, SentenceFilterBar, SearchFilterBar, FacetSidebar (collapsible Refine sheet), ResultShelves, SearchEmptyState
    settings/                   SettingsShell (desktop rail + animated pill, mobile drill-in), SettingsNav, SettingsPreviewStage, SettingsSectionView, AiDiagnosticsCard, TasteMemoryCard, controls/*
    shell/                      TopNavBar (ICON.settings rounded gear), MobileNavBar, SpatialSidebar, ProfilePopover, TelemetryNotice
    ui/                         CreditsRail, GlassFilterDefs, Icon, MatchMeter, PosterImage, StarRating, ToastHost, WatchlistButton, WatchProviders
  data/
    quiz-questions.ts, rating-seeds.ts
    ai-manifest.json            generated SHA-256 + byte sizes (26 files across Qwen3-0.6B, LFM2.5-350M, bge-small-en-v1.5)
    ai-runtime-manifest.json    generated SHA-256 + byte sizes for pinned Transformers.js & ONNX Runtime Web WASM/loader assets
  styles/                       tokens.css (Cinema Graphite OKLCH), palettes.css (9 palettes), liquid-glass.css, search.css, episodes/{heatmap,shell}.css, settings/{cards,controls,index-cards,shell}.css, etc.
  lib/
    # Core state, catalog & privacy
    media-key.ts                composite movie:123 / tv:123 identity (IDs collide across types!)
    i18n/                       locale.ts (20 locales, RTL for Arabic), messages.ts (lazy Inlang/Paraglide-format loader for 15 language packs)
    tmdb.ts, tmdb/constants.ts  proxied catalog/OMDb clients + genre/keyword/vibe lookup tables; genreMatch?: 'any' | 'all'
    results-controller.ts       pure holdout fingerprint & recall seed helpers extracted from ResultsScreen
    health.ts                   /api/health probe
    region.ts                   streaming region (~50 countries), uses storage.ts safeGet/safeSet/safeRemove
    sentry.ts, sentry-privacy.ts  optional crash-only Sentry + strict allowlist & structural IPv4/IPv6 loopback parser
    router.ts                   History API router (deferred Jellyfin /library & /collections absent)
    browser-profile.ts          6 Blink/WebKit/Gecko × Desktop/Mobile profiles + zero-network SIMD probe
    # Scoring & Taste engines
    engine.ts                   deterministic Taste v1 engine; era is HARD filter
    taste/                      spec, features, reference-v2, eval, shadow (profileCatalog + v1/v2/v3 comparator), embeddings (bge-small-en-v1.5 + ABI v5 TS fallbacks), embedding-cache, embedding-worker (WebGPU-first), v3-client, v3-status
    wasm/                       verifiedWasm, wasmChecksums, coreBridge, engine-worker (ABI v5)
    # Local persistence & imports
    storage.ts                  safe localStorage wrappers
    profile.ts, profile/types.ts  local profile, HistoryEntry.source ('calibration'|'result'|'search'|'import'), ratedAt, dismissedKeys
    profile-codec.ts            MOODPROFILE|3|json|… only (rejects non-v3 records)
    letterboxd.ts, imdb.ts      CSV importers sharing parseCsv()
    # Domain helpers
    resource-guard.ts, catalog-cache.ts, content-filters.ts, link-resolver.ts, query-parser.ts
    search-highlight.ts, mood-spaces.ts, up-next.ts, adaptive-theme.ts, card-format.ts
    # Appearance & Settings
    appearance.ts               9 palettes, defaults ('graphite'), undo/redo, looks, export/import
    episode-graph-style.ts      Season trend graph style ('smooth'|'range'|'line', independent key)
    series-trend-math.ts        Pure trend layout, Fritsch-Carlson spline, linear path, axis domain, label thinning
    fonts.ts                    9 self-hosted SIL OFL 1.1 Fontsource pairings (Space Grotesk + Geist + Geist Mono + Instrument Serif italic)
    settings-schema.ts          8-section declarative schema (defaultValue: 'graphite')
    settings-summary.ts         live summary strings per section
    # On-device AI
    ai-policy.ts                SOURCE OF TRUTH: Qwen3-0.6B & LFM2.5-350M pinned SHAs, eligibility, /no_think, output checks
    ai-settings.ts              AI mode (cinematch-local-ai:v1)
    ai-integrity.ts             streaming SHA-256 + byte-size verification + resolve/main → SHA rewrite
    ai-runtime-integrity.ts     SHA-256 + byte-size verification for CDN-loaded Transformers.js & ORT WASM before blob: execution
    sha256.ts, ai-diagnostics.ts, ai-engine.ts, ai-worker.ts, llm.ts
tests/
  fixtures.ts                   mockTmdb, mockSearchResults, completeQuiz, toResults, openSettings
  unit/*.test.ts                30 pure-logic suites (189 tests; node:test + assert/strict; Bun + Node 26)
  *.spec.ts                     23 Playwright specs (8 pure-Node in `logic` + 15 UI specs incl. focus-hitboxes.spec.ts; duplicate local-ai-matrix.spec.ts deleted)
```

When you add, move, or change the purpose of a file listed in `README.md`'s
Architecture section, update `README.md` (and this map) in the same change.

## Hard constraints (do not violate)

1. **Svelte 5 runes architecture, zero React.** Build UI with Svelte 5 components under `src/components/` and runes state bridges under `src/state/*.svelte.ts`. Keep pure domain modules in `src/lib/` free of Svelte imports and Node 26 strip-only safe (explicit `.ts` extensions on relative runtime imports).
2. **Strict TypeScript, zero new `any`.** `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch` are on.
3. **Deterministic ranking.** `src/lib/engine.ts` and `src/lib/taste/reference-v2.ts` own scoring and ordering. On-device AI only rewords supplied rule-based reasons.
4. **Presentation stays presentation-only.** Never override Reduced Motion, Reduced Transparency, High Contrast, text size, or user layout prefs. **"Motion: Off always wins."** Tailored desktop vs. mobile UI layouts are explicitly encouraged where ergonomics differ (e.g., wide unboxed desktop matrices/split grids vs. swipeable mobile carousels and `44px` horizontal-scroll grids), rather than forcing one cramped layout onto both.
5. **Honest UX copy.** Plain JSON v3 marker is not encryption; model sizes are approximate weight-file sizes; device heuristics aren't free RAM; unavailable fields say so instead of guessing; landing gallery titles are popular, not personalised.
6. **Accessibility & Hallmark floor:** keyboard operable (roving tabindex, focus traps, Escape unwind/restore), screen-reader labelled, WCAG 2.2 AA contrast in every palette (dark & light), `:focus-visible` outlines, no `transition: all`, no uppercase eyebrows, no decorative `·` separators, no purple-blue gradients, no card-in-card nesting.
7. **Locked product decisions:**
   - **Settings UI** stays on the `cabfc44` desktop left-rail + animated pill layout (Concept 2 desktop card index was reverted in `2a13d6b` at user request), keeping `defaultValue: 'graphite'` and the Apple-style gear icon (`ICON.settings`).
   - **TMDB attribution** is text-only inside **Settings → About & Advanced** (`data-tmdb-attribution`), absent from Landing, zero logo SVG (enforced by `hallmark.test.ts`).
   - **Jellyfin routes** (`/library`, `/collections`) stay absent from `src/lib/router.ts` (enforced by `hallmark.test.ts`).
   - **`APP_VERSION`** is `1.15.0` matching `package.json` (enforced by `hallmark.test.ts` and `tests/local-ai-diagnostics.spec.ts`).

## Domain invariants (easy to break)

- **Movie/TV ID collisions.** Always key ratings, watchlist, caches, `getPersonBestWork()` deduplication, and imports by `media-key.ts` (`movie:123` / `tv:123`), never bare numeric `id`.
- **Search discovery vs. Search ratings.** `SearchStage.svelte` discovery stays on TMDB `/discover`, `/search`, `/recommendations`, `/similar`, and person credits — never routed through `engine.ts`. Ratings *made* inside Search persist with `source: 'search'` and real `ratedAt` timestamps and feed Taste Memory / future Results recommendations.
- **Taste v2 holdout promotion gate.** `runShadowComparison()` in `src/lib/taste/shadow.ts` requires `evaluatedRatings >= 4 && ndcgAtK > v1 && precisionAtK >= v1` in `auto` mode; pass `timestampMs: ratedAt` from `ResultsScreen.svelte` so 180-day recency decay activates.
- **Never a dead end.** Preserve `ensureBatch()` escalation in `ResultsScreen.svelte`.
- **Era is a hard filter**, not a scoring nudge.
- **Rating debounce** on result cards is ~1.6 s; rated titles leave the unseen pool while recently rated cards stay visible with stars filled.
- **CSV imports.** Re-importing Letterboxd or IMDb replaces only that provider's prior import. Both share `parseCsv()` in `src/lib/imdb.ts`; 10 MiB file-size guard before decoding.
- **Version parity.** `APP_VERSION` in `src/lib/app-version.ts` must equal `package.json` `version` (enforced by `hallmark.test.ts` and `tests/local-ai-diagnostics.spec.ts`).

## Privacy & local storage invariants

Nothing leaves the browser except same-origin Worker proxy calls (`/api/tmdb/*`,
`/api/omdb`, `/api/img/*`, `/api/health`, `/wasm/*.wasm`, `/models/*`), optional
on-device AI runtime CDN fetches (only when opted in), and optional anonymous
crash-only Sentry events (`VITE_SENTRY_DSN` set, opt-out live). No analytics,
no cookies, no accounts. Flag any new outbound request or storage key and update
`PRIVACY.md` + `CREDITS.md` in the same change.

| Key | Purpose |
| --- | --- |
| `cinematch.profile.v2` | `MOODPROFILE\|3\|json\|<JSON>` (v3-only) — ratings (`0.5–5` half-stars), optional `watched[]`, optional bounded metadata (`overview`, `keywords`, `genreIds`, `peopleIds`, `voteCount`), watchlist (max 1,500), `dismissedKeys`, avatar |
| `cinematch.profile.v2.unreadable` | Unreadable record set aside — never overwritten or deleted |
| `cinematch.profile.v1` | Legacy profile key — deleted only on explicit taste-memory erasure |
| `cinematch.taste-memory:v1` | `{ version, paused }` |
| `cinematch-appearance:v1` | Appearance preferences (`palette: 'graphite'`, `mode`, `cardType`, `designStyle`, `surfaceStyle`, `adaptiveTint`, `navLayout`, `compactMode`, `engineVersion`, `browserEngine`, motion, effects, `customAccent`) |
| `cinematch-workspace:v1` | Workspace prefs (family-safe filter, exploration count, spaces) |
| `cinematch-looks:v1` | Saved appearance looks (up to 3) |
| `cinematch-vibe:v1` | One-time landing vibe selector state |
| `cinematch-recent-searches:v1` | Recent Search queries (up to 6 entries, via `storage.ts`; not cleared by Erase Taste Memory) |
| `cinematch-last-quiz:v1` | Most recent completed quiz answers (via `storage.ts`, strictly validated on read) |
| `cinematch-streaming-services:v1` | Selected streaming provider IDs keyed by region code (via `storage.ts`) |
| `moodsift-shell-v*` | Cache Storage — strictly scoped app-shell assets for offline open (bypasses `/api/*`, `/models/*`, `/wasm/*`) |
| `cinematch-local-ai:v1` | On-device AI mode (independent of appearance undo/redo, looks, export, reset) |
| `cinematch-telemetry:v1` | Anonymous crash-only Sentry opt-out preference |
| `cinematch-telemetry-notice:v1` | One-time crash-diagnostics notice dismissal |
| `cinematch-region` | Streaming region override (via `storage.ts`) |
| `cinematch-locale:v1` | Display language override (20 regional locales, RTL for Arabic; via `storage.ts`) |
| `cinematch-heatmap-theme:v1` | Episode-ratings heatmap colour theme (`classic` default, 8 themes, via `storage.ts`) |
| `cinematch-episode-graph:v1` | Episode season trend graph style (`smooth` default, `range`/`line`, via `storage.ts`, independent of appearance resets) |
| `cinematch.chunk-reload` | One-time dynamic chunk reload guard flag (via `storage.ts`) |
| `moodsift-series-graph:v1` | Cache Storage — public Series/Films Graph community ratings (comments stay memory-only) |
| `moodsift-ai-integrity-v1` | Cache Storage — verified model-file SHA-256 receipts |
| `moodsift-embeddings` | IndexedDB — cached Taste v3 embedding vectors (cleared on Erase Taste Memory) |

## On-device AI invariants

Full policy: [docs/Moodsift-Local-AI-Engine-Policy.md](docs/Moodsift-Local-AI-Engine-Policy.md).

- **Reword only.** Any failure, timeout, `<think>` leakage, wrong year, or invalid format keeps the original reasons.
- **Lineup:** `lfm2.5-350m` (Balanced & Fastest default; `license=other` — verify before commercial use) and `qwen3-0.6b` (Best, Apache-2.0, `/no_think` soft switch). `Gemma-3-270M`, `SmolLM2`, and `Qwen2.5` are removed.
- **Taste v3 embedding runtime (strict shadow-only):** `Xenova/bge-small-en-v1.5` (`q8` 34 MB, 384-d, 512 ctx, MIT) pinned in `src/lib/taste/embeddings.ts`, allowlisted in `worker/model-proxy.ts`, cached via `src/lib/taste/embedding-cache.ts` (IndexedDB, cleared on Erase Taste Memory), and wired via `embedding-worker.ts` + `v3-client.ts`. Runs lazily only when `aiMode !== 'lightweight'` and `>= 4` rated titles exist; never reorders active Results in v1.15.0.
- **Unified resource management & idle worker unload:** `defaultResourceGuard` coordinates OMDb enrichment (`ResultsScreen.svelte`), WASM batch calls (`coreBridge.ts`), LLM load/generation (`llm.ts`), and Taste v3 embeddings (`v3-client.ts`). Workers terminate automatically when idle (`60 s` WASM & embedding, `120 s` LLM preserving its 150-entry string cache).
- **Eval harness:** `scripts/eval-ai-models.mjs` (`npm run ai:eval`) runs offline policy/output checks (`--mode=dry-run`); `--mode=live` documents manual hardware benchmarks.
- **Ready = init + smoke check + integrity.** Serial & deterministic. Lightweight / data saver returns immediately with zero imports, cache opens, hashes, or network requests.
- **Same-origin `/models/` relay** (`worker/model-proxy.ts`, mirrored in `worker/dev-proxy.ts`): allow-listed repos and 40-char commit SHAs only; GET/HEAD/Range only; HTTPS Hugging Face redirects (max 5); streamed body; never forward client credentials/query strings; reject `main`/branches/tags.
- **Do not override `wasmPaths`** in `src/lib/ai-worker.ts`. Multi-threaded WASM only when `self.crossOriginIsolated`; WebGPU only after `navigator.gpu.requestAdapter()` with `shader-f16`.
- **Manifest & checksums:** generate `src/data/ai-manifest.json` (currently 26 files) via `npm run ai:manifest`, never hand-edit.
- **Hybrid compute:** keep neural inference in `ort-web` (`Transformers.js`), deterministic math / cosine batching / ranking / MMR / fuzzy search in `crates/moodsift-core` (Rust WASM ABI v5).

## Worker & security invariants

- **`run_worker_first: true`** and **`compatibility_flags: ["fetch_redirect_error"]`** in `wrangler.jsonc`.
- **`observability.traces.enabled: false`** in `wrangler.jsonc` until outbound fetch-span URL query-string redaction is verified (OMDb/TMDB query-param keys).
- **CSP is enforced** in `worker/index.ts` (no longer Report-Only), alongside `COOP: same-origin`, `COEP: credentialless`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, and `Referrer-Policy: strict-origin-when-cross-origin`. Document `script-src` contains no CDN hosts and no `blob:`; AI workers verify SHA-256 against `src/data/ai-runtime-manifest.json` before executing runtime JS or pinned ORT WASM via `blob:` URLs.
- **CORS/Origin checked before rate limits** on every relay route (`/api/tmdb/*`, `/api/omdb`, `/api/series-graph/*`, `/api/img/*`, `/models/*`) so disallowed cross-origin requests cannot consume a client's IP bucket.
- **`.map` files blocked** with 404 from public static assets (iterative percent-decode guard). Unknown `/api/*` or `/models` paths return JSON 404.
- **Null-body responses** (`101`, `204`, `205`, `304`): pass `null` body when wrapping responses.
- **Former `/api/recommend` route is removed** (enforced by `hallmark.test.ts`).
- **PR #102 SonarCloud S1313:** `src/lib/sentry-privacy.ts` uses structural IPv4/IPv6 octet/hex parsing for loopback/private host suppression (no hardcoded IP strings).

## Testing conventions

- **Mock everything external.** Use `tests/fixtures.ts` (`mockTmdb`, `mockSearchResults`, `completeQuiz`, `toResults`, `openSettings`).
- **Keyless build (`:4322`)** tests zero TMDB requests and static sample card; both `vite preview` servers run via `node node_modules/vite/bin/vite.js` with `--bypass-lock`.
- **Keep `workers: 3` or lower** everywhere; keep `PLAYWRIGHT_SKIP_BUILD=1` working.
- **Pure-Node specs (`tests/*.spec.ts` without `page`)** belong in `NON_BROWSER_SPECS` (`playwright.config.ts`) so they run once in `--project=logic`, not 5× inside browser runners.
- **Unit tests (`tests/unit/*.test.ts`):** `node:test` + `node:assert/strict`, type-checked by `tsc --noEmit`, run identically on Bun and Node 26.
- **Never use fixed sleeps** for async mounts or CSS animations (`waitForAnimations(page)` in `tests/a11y.spec.ts`).

## Known limitations / backlog

- **Live on-device AI hardware benchmark** (`scripts/eval-ai-models.mjs --mode=live`) & real WebGPU/WASM timing not yet run; verify Liquid Open License for `LFM2.5-350M` before commercial use.
- **TMDB logo SVG** deferred (text-only notice in Settings → About; revisit before public launch).
- **Jellyfin integration** (`/library`, `/collections`, Server Connect) remains deferred.
- **Letterboxd `reviews.csv`** deferred (`letterboxd.ts` parses `ratings.csv` only).
- **Cross-engine Playwright (`npm run test:engines`)** not re-run since `2a13d6b` revert.
