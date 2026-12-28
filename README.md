<div align="center">

<img src="public/logo.png" width="120" alt="Moodsift logo" />

# Moodsift

**Find what to watch, in 60 seconds.**
Seven quick questions, a few titles you already know, and a live pull from thousands of real TMDB titles — matched to your taste, not re-sorted from a fixed list.

**[Open the live app → moodsift.adj189.workers.dev](https://moodsift.adj189.workers.dev/)**

[![Build](https://img.shields.io/badge/build-Vite%208-7c5cf0?style=flat-square)](https://vitejs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square)](https://www.typescriptlang.org)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![No framework](https://img.shields.io/badge/framework-none-22d3ee?style=flat-square)](#tech-stack)
[![Deploy](https://img.shields.io/badge/deploy-Cloudflare%20Workers-f38020?style=flat-square)](#deployment)

</div>

## Contents

| | |
|---|---|
| **Product** | [Features](#features) · [Screenshots](#screenshots) |
| **Build & run** | [Tech stack](#tech-stack) · [Getting started](#getting-started) · [Configuration](#configuration) · [Testing](#testing) · [Deployment](#deployment) |
| **Under the hood** | [Architecture](#architecture) · [How recommendations work](#how-recommendations-stay-fresh) · [On-device AI](#on-device-ai) · [Performance](#performance) |
| **Project** | [Roadmap](#roadmap) · [Contributing](#contributing) · [Privacy](#privacy) · [Security](#security) · [Credits](#credits) · [License](#license) |

---

## Features

### Discover — the quiz and live catalog

- **Live catalog, not a fixed list.** Every query hits TMDB's `/discover` endpoints directly — hundreds of candidates per query, filtered by genre, era, format, and language, so results actually change with your answers.
- **Adaptive quiz.** Seven quick questions, including a dedicated anime / Western cartoon / sitcom style pick. Later questions narrow their own options based on what you've already answered — picking "horror" won't then offer "light & fun" as a tone.
- **Genre-weighted taste calibration.** Picking a mood pulls ~75% of the titles you rate live from TMDB in that genre, with the rest kept as broadly-known anchors — rating "horror" actually calibrates against horror, not a fixed generic list.
- **An era pick that's actually enforced.** Era (classic/mid/recent) is a hard filter on the candidate pool, not just a scoring nudge.
- **Precise / Grouped toggle.** Grouped is a wide, forgiving pool (default). Precise holds results to a 68%+ match floor and returns fewer, tighter picks.
- **Letterboxd import.** Drop in a `ratings.csv` export to skip manual re-rating; the latest import replaces the previous imported library, and ratings you gave in the app are never touched.

### First impression — the landing gallery

- **A real look at what's popular, honestly labelled.** With a TMDB key, the landing page shows a swipeable poster gallery of eight popular movies and series — *popular, not personalised*, and it says so. Drag, swipe, tap, use the arrow buttons or the keyboard; *Explore title* opens the title in the search flow. It auto-advances gently (with a Pause button), respects Reduced Motion, costs two TMDB requests, and falls back to the static sample card with no key or if TMDB is unreachable.

### Explore — search, cast and where to watch

- **Search a title, see what's actually similar** — or search an actor, director, or other crew and see their best-known work. Results come from TMDB's own recommendation/credit data rather than being re-scored against your quiz answers, since taste isn't the same every session and a title's own data doesn't depend on who's asking.
- **Cast & crew, click-through.** Every title's detail view shows its top-billed cast and director(s)/creator(s); click anyone to open their page — photo, bio, and best-known work ranked by rating.
- **Streaming availability with a manual region picker.** See where a title can be streamed, rented, or bought (JustWatch data via TMDB) on both the search screen and the results detail sheet. Defaults to a guess from your browser's locale, but a dropdown lets you pick any of ~50 supported countries and re-checks instantly; your pick is remembered on this device.
- **Hover for the quick take, click for the full picture.** Hovering a result shows a synopsis and ratings preview; clicking opens the detail sheet with TMDB / Rotten Tomatoes / Metacritic / IMDb scores, streaming availability, a trailer link, and the watchlist toggle.

### Personalize — a profile with no account

- **Local profile.** Created automatically on first visit: your rating history and watchlist persist across sessions, and every past rating feeds back into the engine, so a returning session starts informed instead of cold. No signup, no sync, nothing sent anywhere — reachable any time from the profile icon in the header, with a one-click reset. Choose from 11 colors and a curated set of film-themed icons for your avatar.
- **Taste memory controls.** Settings → Taste memory shows how your profile is stored on this device (compressed local storage — storage optimisation, not encryption), lets you pause personalization, export or import a backup, and erase everything. Unreadable saved data is set aside, never overwritten or deleted.
- **Import your ratings.** On the rating step, import a Letterboxd or IMDb ratings CSV (the provider is detected from the file's header row). Parsing happens entirely in your browser.
- **Watchlist.** Bookmark any result from its card or the detail sheet; manage the list from the header on any screen.
- **Compare shortlist.** Pick 2–3 results and compare them side by side (type, year, genres, TMDB rating, match reasons; unavailable fields say so rather than guessing).

### Refine — keep going after the first results

- **Rate right on the card.** Every recommendation has an inline star row, and the grid re-curates using every signal collected so far (this session's ratings plus everything your local profile remembers). Rating updates instantly; re-curation debounces ~1.6 s so a quick streak of taps doesn't re-render on every click. Titles you've just rated stay on screen with their stars filled while the rest of the grid adjusts around them.
- **"Give me another."** One click pulls a fresh, unseen set from TMDB.
- **Never a dead end.** If a narrow filter combination runs low, the app escalates through fallbacks — a later TMDB page, a loosened Precise floor, then a labeled repeat — instead of leaving a blank screen.

### Appearance — make it yours

- **Settings workspace / Theme Studio** (Overview · Cards & layout · Search · Theme · Readability · Motion & performance · AI engine · Taste memory · Advanced). Pick a **card type** (Interactive, Poster gallery, Editorial, Compact), a **design style** (Cinematic, Minimal, Film journal, Glass, Neon noir) and a **search type** (Grouped, Compact, Expanded, Full page) independently, or start from a preset. These change presentation only. The theme tools: System/Dark/Light, 8 hand-tuned palettes (each with separate, contrast-checked dark and light maps), custom accent, 8 self-hosted font pairings, text size, line spacing, content width, density, poster size, card corners, results layout, motion profile, and particle level. Live preview, undo/redo, up to three saved looks, versioned export/import, and reset (appearance only — never ratings or watchlist).
- **Command menu** (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> or <kbd>/</kbd>) and shortcut help (<kbd>?</kbd>).
- **Accessible by default.** Keyboard- and screen-reader-operable, axe-tested, WCAG AA text contrast across every palette, and Motion: Off always wins.

### On-device AI — optional

- Turns each result's rule-based reasons into one natural sentence, running entirely in a Web Worker. Picks a model and quantization tier from your device's memory, core count and WebGPU support, and falls through several CDN options and a short, resource-checked list of pinned models until one fully loads and passes a start-up check.
- No API key; titles, quiz answers, and prompts are not sent for AI processing. The Transformers.js runtime still comes from a public CDN; model files are fetched through the same Moodsift origin, as described below.
- **Same-origin model relay.** Transformers.js is pointed at `/models/<repo>/resolve/<pinned-sha>/<file>` instead of Hugging Face. `worker/model-proxy.ts` accepts only the repositories and full commit SHAs in `ai-policy.ts`, follows Hugging Face's storage redirects server-side, relays `GET`/`HEAD` and byte ranges, and streams the body back. The Vite dev and preview servers use the same handler, so local testing matches production. This removes the browser's CORS/redirect dependency; it is not an open proxy. Transformers.js 4.3.1's discovery helpers omit `revision`, so `ai-integrity.ts` normalises every same-origin request for the candidate's exact repository to its pinned SHA before it is sent; the relay itself still rejects `main`, branches and tags.
- Choose the priority under Settings → AI engine (Best quality / Balanced / Fastest / Lightweight data saver). It only rewords the rule-based reasons — ranking stays deterministic. Opt-in, never a dependency.
- **Test on this device** (same tab) runs the same load path as normal use and produces a privacy-safe report you can copy. Eligible model downloads recorded in the committed manifest are checked against their pinned sizes and SHA-256 checksums; a mismatch fails closed and falls through to the next candidate. Unmanifested files and cached files without a verification record can be accepted as not verified.

### Privacy

- **No tracking, no server account.** Network requests include TMDB/OMDb API calls and optional AI downloads. Runtime files are downloaded directly from public CDNs, whose hosts receive those requests; only model files are relayed through the app's own Worker. On builds configured with `VITE_SENTRY_DSN`, optional anonymous crash-only Sentry diagnostics are enabled by default outside localhost preview and can be turned off live under **Settings → Advanced → Anonymous crash diagnostics** (zero Session Replay, zero behavioral/network/console breadcrumbs, strict allowlist scrubber). The local profile lives entirely in your browser's `localStorage`. Details in [PRIVACY.md](./PRIVACY.md).

## Screenshots

<p align="center">
  <img src="docs/screenshots/landing.webp" alt="Moodsift landing page with the popular-picks gallery" width="900" />
  <br /><sub><b>Landing</b> — the quiz entry point and swipeable popular-picks gallery</sub>
</p>

<p align="center">
  <img src="docs/screenshots/results.webp" alt="Moodsift results page showing a top pick and strong matches" width="900" />
  <br /><sub><b>Results</b> — your top pick, grouped strong matches, and per-title match scores</sub>
</p>

<p align="center">
  <img src="docs/screenshots/search.webp" alt="Moodsift title search with movie, TV and people filters" width="900" />
  <br /><sub><b>Search</b> — find a title you love and see what's actually similar</sub>
</p>

---

## Tech stack

Svelte 5 + Strict TypeScript 7 (`strict: true`) + Vite 8 (Rolldown / Oxc, Rust). Pure domain logic stays framework-agnostic in `src/lib/`, with optional SHA-256-verified Rust/WASM compute (`crates/moodsift-core/`, `1,040 B` gzipped) and seamless TypeScript fallback.

| | |
|---|---|
| **UI** | Svelte 5 (runes mode, Top Bar default layout + optional Sidebar / Compact dock) |
| **Language** | TypeScript 7, `strict: true` + `svelte-check` |
| **Compute** | Deterministic TS engine (`engine.ts`), Taste Engine v2 reference (`src/lib/taste/`), pure-Cargo Rust/WASM (`crates/moodsift-core/`) |
| **Build** | Vite 8 (Rolldown / Oxc, Rust) |
| **Lint** | oxlint (Rust, 96 rules incl. `import` plugin) |
| **Data** | [TMDB](https://www.themoviedb.org/documentation/api) (required), [OMDb](https://www.omdbapi.com/) (optional) |
| **Diagnostics** | Optional, opt-out anonymous crash-only Sentry in the browser (`@sentry/svelte`, env-only `VITE_SENTRY_DSN`); native Cloudflare observability in the Worker |
| **On-device AI** | [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) v4, model files via the same-origin `/models/` relay, Web Worker, WebGPU with a WASM fallback |
| **Tests** | Playwright + axe across Chromium, WebKit and Firefox, desktop and mobile; Node 26 / Bun unit, Chaos Monkey, perf-budget & hallmark suites (`tests/unit/`); Cargo + Clippy (`wasm32`) |
| **Runtime** | Node 26 (canonical for CI, Worker deploy, Playwright); Bun recommended locally for fast scripts and unit tests |
| **Deploy target** | Cloudflare Workers (Workers Static Assets + `/models/` relay) |

## Getting started

Node.js (v26) is the official runtime used by the project, GitHub Actions CI, and Cloudflare Worker tooling. Locally, you can also use Bun (`bun run lint`, `bun test tests/unit`) for faster execution.

The live deployment already has `VITE_TMDB_TOKEN` set as a Cloudflare **project variable**, so production builds need nothing from you — this section is for running the app locally.

```bash
npm install
cp .env.example .env
npm run dev        # local Vite dev server
```

| Command | What it does |
|---|---|
| `npm run dev` | Local Vite dev server |
| `npm run typecheck` | Strict TypeScript, zero errors (covers `src/` and `worker/`) |
| `npm run lint` | oxlint |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run worker:dev` | Run the actual Cloudflare Worker locally via wrangler, serving `dist/` |
| `npm test` | Fast Playwright gate: Chromium desktop + mobile |
| `npm run test:devices` | Tablet, 320 px, landscape and mobile form factors |
| `npm run test:engines` | WebKit and Firefox desktop + mobile |
| `npm run test:matrix` | Every project in one run (all specs, all engines/devices) |
| `npm run test:unit` | Pure-logic unit tests via Node 26 (`node --test`) |
| `bun test tests/unit` | Same unit tests via Bun (faster locally) |

## Configuration

Fill in `.env`:

| Variable | Required | Where to get it |
|---|---|---|
| `VITE_TMDB_TOKEN` | Yes for local dev — the app runs in a "TMDB not configured" demo state without it | [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) → API Read Access Token (v4) |
| `VITE_OMDB_KEY` | No — adds Rotten Tomatoes / Metacritic / IMDb as a secondary signal | [omdbapi.com/apikey.aspx](https://www.omdbapi.com/apikey.aspx) (free tier) |

`VITE_`-prefixed vars are build-time only — Vite bakes them into the client bundle, the Worker doesn't read them at request time. That's why they're set as Cloudflare **project variables** (used at build time), not Worker secrets.

### Connectors

| Connector | Status | Purpose |
|---|---|---|
| **TMDB** | Required | Live catalog, search, similarity, streaming availability |
| **OMDb** | Optional | Rotten Tomatoes / Metacritic / IMDb as a scoring signal |
| **Letterboxd** | Optional | Import a `ratings.csv` export for taste calibration |
| **IMDb** | Optional | Import an IMDb ratings CSV export (1–10 mapped to 0.5–5 stars; TV episodes and games are skipped and counted) |
| **Local profile** | Always on | Compressed localStorage identity, rating history, watchlist, with taste-memory controls — this browser only |
| **On-device AI** | Optional, opt-in | Loads a small quantized model at runtime through the same-origin `/models/` relay (never part of `npm install` — see the comment at the top of `src/lib/ai-worker.ts`) |

## Testing

```bash
npm run test:install   # once: downloads Chromium for the fast gate
npx playwright install chromium firefox webkit   # full engine/device matrix
npm test               # fast gate: Chromium desktop + mobile
npm run test:devices   # tablet, 320 px, landscape, WebKit/Firefox mobile
npm run test:engines   # WebKit + Firefox desktop/mobile
npm run test:matrix    # every project (slow; the release check)
npm run test:unit      # pure-logic unit tests (Node 26, no browser)
bun test tests/unit    # same unit tests (faster locally with Bun)
npm run test:visual    # opt-in screenshot comparisons
```

Every Playwright command pins `workers: 3`. Each project drives a real
multi-screen flow against one shared preview server, so more workers test the
host rather than the app. Projects are: `chromium-desktop`,
`chromium-mobile`, `chromium-tablet`, `chromium-small` (320 × 640),
`chromium-landscape`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`
and `firefox-mobile`. Firefox cannot emulate `isMobile`, and touch-gesture
synthesis uses the Chrome DevTools Protocol, so those few tests are skipped
(rather than silently passed) on engines that cannot run them.

The suite covers appearance persistence/validation, the quiz → rating →
results flow, rating a result, movie/TV id collisions, library re-import
semantics, compare, the command menu, keyboard/focus rules, profile storage
and taste-memory controls, the local-AI policy/engine/integrity/diagnostics
logic (including a 3 families × 2 backends × 4 modes × 7 device-profile
matrix with injected fakes — no model is downloaded), Worker isolation/CSP
headers and null-body asset responses (the unused `/api/recommend` route was
removed), the same-origin `/models/` proxy (allow-list, redirects,
Range/HEAD, traversal rejection), viewport/zoom/forced-colors/reduced-motion
behaviour, blocked and unreadable storage, and axe accessibility scans across
every palette, card type, design style and search type.

The pure-logic unit suite (`tests/unit/`) uses `node:test` + `node:assert/strict`
and covers the modules that do not need a DOM: media keys, the scoring
engine's determinism and hard filters, the profile codec, SHA-256, the
IMDb/Letterboxd importers, AI candidate policy and the relay's path/redirect
rules. It runs natively under both Node 26 (`npm run test:unit`) and Bun
(`bun test tests/unit`) and is type-checked by `tsc --noEmit`.

Real model downloads and real-device inference are not exercised by either
suite. Visual baselines are intentionally **not committed** (rendering
differs between machines): generate them where they'll be compared with
`npm run test:visual -- --update-snapshots`. CI builds `dist/`, `dist-e2e/`, and `dist-e2e-nokey/` once after audit,
typecheck, oxlint, and unit tests, then fans out to Lighthouse CI (`v13`) and
five parallel Playwright runners (`chromium-desktop`, `chromium-mobile`,
`firefox-desktop`, `webkit-desktop`, and `webkit-mobile`, with per-engine
browser caching and at most 3 workers per runner). CodeQL scans
`javascript-typescript`, `actions`, and `rust`.

## Deployment

```bash
npm run deploy   # builds, then runs `wrangler deploy` via Node/npm
```

Moodsift deploys as a genuine Cloudflare Worker (`wrangler.jsonc` declares `main: worker/index.ts`), built and deployed with Node/npm and Wrangler (Node 26). The Worker serves the built `dist/` folder via Workers Static Assets and handles the `/models/` relay (the unused `/api/recommend` route and Worker Sentry SDK were removed — Worker errors stay in Cloudflare's native observability). `run_worker_first: true` keeps the Worker in front of static assets so `/models/` cannot be shadowed by a file in `dist/` and the COOP/COEP/CSP headers are actually applied to HTML and asset responses. Live at **https://moodsift.adj189.workers.dev/**.

Set `VITE_TMDB_TOKEN` (and optionally `VITE_OMDB_KEY`) as **project variables** in the Cloudflare dashboard so they're present when `npm run build` runs; `.env` is gitignored and never committed.

The Worker's `name` in `wrangler.jsonc` (`moodsift`) is also the `workers.dev` subdomain, and `wrangler deploy` matches on it — renaming it later creates a brand-new, unconfigured Worker instead of updating the one that already has your variables.

---

## Architecture

```text
src/
  App.svelte         Svelte 5 shell (Top Bar default, optional Sidebar / Compact dock, History router)
  state/             thin runes bridges: app, appearance, compare, profile, ui, workspace
  components/        30 Svelte 5 components (landing, quiz, rating, results, search, settings, shell, modals, ui)
  lib/
    tmdb.ts          live catalog — /discover, search/multi, /recommendations, /similar, /watch/providers, credits
    engine.ts        deterministic scoring engine (quiz + ratings → matchPct + reasons; era is HARD filter)
    taste/           Taste Engine v2 TS reference/fallback (spec, features, reference-v2, eval)
    wasm/            verifiedWasm.ts, wasmChecksums.ts, coreBridge.ts (lazy SHA-256-verified WASM bridge)
    browser-profile.ts  6 Blink/WebKit/Gecko × Desktop/Mobile profiles + zero-network SIMD probe
    sentry.ts, sentry-privacy.ts  optional, opt-out crash-only browser diagnostics (strict allowlist scrubber)
    router.ts        History API router (deep links, Back/refresh restore)
    resource-guard.ts   adaptive concurrency guard with OOM/timeout hysteresis
    catalog-cache.ts schema-versioned TTL/LRU catalog cache
    content-filters.ts  hard content & library filters (family-safe, runtime, studio, watched/unwatched)
    link-resolver.ts TMDB / IMDb / Letterboxd URL parser (strict HTTPS allow-list)
    query-parser.ts  local natural-language query parser → editable filter chips
    mood-spaces.ts   Moods Spaces (Solo / Date / Friends / Family) & Edit Home shelf config
    up-next.ts       Up Next queue, batch edit & smart Box Set grouping
    adaptive-theme.ts   WCAG AA contrast guard for artwork-derived tints
    settings-schema.ts  8-section schema-driven settings registry & Settings Search
    omdb.ts, letterboxd.ts, imdb.ts, profile.ts, profile-codec.ts, storage.ts, media-key.ts, region.ts
    appearance.ts, fonts.ts, theme.ts, icons.ts, toast.ts, a11y.ts, artwork.ts, fx.ts, ambient.ts
    llm.ts, ai-worker.ts, ai-policy.ts, ai-settings.ts, ai-engine.ts, ai-integrity.ts, sha256.ts, ai-diagnostics.ts
  data/              quiz questions, rating seed titles, ai-manifest.json
crates/
  moodsift-core/     pure-Cargo Rust/WASM crate (score, rank, eval, import, artwork, search; zero external crates)
scripts/
  build-wasm.mjs     pure-Cargo baseline + SIMD WASM builder, checksum updater, cargo test + clippy runner
  build-e2e-nokey.mjs   cross-platform keyless E2E build wrapper
  generate-ai-manifest.mjs  regenerates/checks pinned AI model manifest
worker/
  index.ts           Cloudflare Worker entry — serves dist/ via ASSETS, routes /models/, stamps COOP/COEP/CSP
  model-proxy.ts     same-origin pinned Hugging Face relay (allow-list, redirect checks, GET/HEAD/Range)
  dev-proxy.ts       Vite dev/preview middleware wrapping worker/model-proxy.ts
public/wasm/         moodsift_core.wasm & moodsift_core_simd.wasm (1,040 B gzipped each)
tests/               Playwright E2E/a11y/matrix specs (workers: 3)
tests/unit/          15 pure-logic suites (83 tests): engine, taste-v2, chaos-monkey, perf-budgets, hallmark, privacy
.github/workflows/   ci.yml (Node 26 unit + build, path-filtered rust-wasm, audit), e2e.yml (5 Playwright runners), codeql.yml (JS/TS, actions, Rust), lighthouse.yml
```

**Deterministic & self-sufficient.** All ranking runs client-side with zero required server compute; the former unused `/api/recommend` Worker route and Worker Sentry SDK were removed.

### Search vs. the quiz engine

`SearchScreen.svelte` uses TMDB's own `/recommendations`, `/similar`, and person credits — never `engine.ts`. Pasted TMDB/IMDb/Letterboxd links resolve locally via `link-resolver.ts`, and natural-language queries surface editable parsed filter chips via `query-parser.ts`.

### How recommendations stay fresh

1. The quiz and calibration ratings seed an initial TMDB query (up to 3 pages × 2 media types), hard-filtered by era if one was picked.
2. `engine.ts` scores every candidate and returns the top batch, excluding anything already shown.
3. Rating a result card feeds that title's own genre/vibe tags straight back into the engine, and the grid re-scores after a short debounce. Rated titles leave the scoring pool (they already got a verdict) but the most recent few stay on screen with their stars filled.
4. If a re-score comes back empty, `ensureBatch()` in `results.ts` escalates: retry ignoring the "already shown" set, pull a later TMDB page window, drop Precise mode's match floor, and only as a last resort show the pool's best titles again — with a small note whenever it had to compromise.

### On-device AI

The full policy is in [`docs/Moodsift-Local-AI-Engine-Policy.md`](docs/Moodsift-Local-AI-Engine-Policy.md). In short: ranking is deterministic and never changes; local AI only rewords the supplied reasons; a model is reported ready only after it fully initialises and passes a smoke generation; generation is serial and deterministic; and any failure keeps the original reasons. Model weights and supporting files are fetched from `/models/` on the Moodsift origin and relayed by `worker/model-proxy.ts`; the integrity tracker verifies those same-origin responses against the generated SHA-256 manifest. Cloudflare Workers AI is deferred and not called by the frontend. Model sizes are approximate weight-file sizes, not memory use or measured performance.

<details>
<summary>History: why on-device AI used to fail</summary>

`ai-worker.ts` used to manually pin `wasmPaths` (where the WASM binary that runs the model is fetched from) at `@huggingface/transformers`'s own CDN folder — but that folder only contains a JS glue file, not the `.wasm` binary. The real binary ships in the separate `onnxruntime-web` package. Every WASM-tier load therefore 404'd on the binary fetch, which is most devices — WebGPU is the minority path. Fixed by not overriding `wasmPaths` at all; the library's own default is correct by construction.

Two related hardening fixes went in alongside it: a real `navigator.gpu.requestAdapter()` check before attempting the WebGPU tier, and multi-threaded WASM only when the page is actually cross-origin isolated (`self.crossOriginIsolated`). `worker/index.ts` sets the COOP/COEP headers on every response so the fast path is available; without them the worker still runs, single-threaded.

</details>

### Performance

- **Lazy-loaded screens.** Landing is the only screen in the initial bundle; quiz/rating/results/search are separate chunks fetched on first navigation.
- **Request caching + de-dupe.** `tmdbFetch()` caches by request URL for the session (capped at 300 entries) and collapses concurrent identical requests into one.

---

## Roadmap

- **Letterboxd reviews.** `letterboxd.ts` currently only parses a `ratings.csv` export (star ratings, for taste calibration). Pulling in actual review *text* is planned but not started — Letterboxd has no public review API, so this needs more design work on where the data comes from.

## Contributing

Issues and PRs are welcome. Before opening a PR:

```bash
npm run typecheck   # must be clean — strict mode, covers src/, worker/ and tests/
npm run lint        # must be clean
npm run build       # must succeed
npm test            # Chromium desktop + mobile
npm run test:unit   # Node/Bun pure-logic unit tests (or `bun test tests/unit`)
npm run test:devices  # form-factor matrix (add test:engines/matrix for a release)
```

Keep the "no framework" constraint in mind — new UI goes through `src/lib/dom.ts`'s `el()` helper, not a new dependency. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full workflow and scope, and the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Privacy

No accounts, no analytics, no tracking — everything Moodsift remembers about you lives in your browser's localStorage, and the only network calls are the direct TMDB/OMDb requests needed to fetch and score titles (plus, only if you opt in, the on-device AI's runtime and model downloads). See [PRIVACY.md](./PRIVACY.md) for the full breakdown.

## Security

See [SECURITY.md](./SECURITY.md) for the reporting policy. Dependabot is configured for weekly npm checks.

## Credits

TMDB, JustWatch (via TMDB), OMDb, and a handful of open-source libraries and design references make this project possible — see [CREDITS.md](./CREDITS.md) for full attribution.

## License

Apache 2.0 — see [LICENSE](./LICENSE).
