<div align="center">

<img src="public/logo.png" width="120" alt="Moodsift logo" />

# Moodsift

**Find what to watch, in 60 seconds.**
Seven quick questions, a few titles you already know, and a live pull from thousands of real TMDB titles — matched to your taste, not re-sorted from a fixed list.

**[Open the live app → moodsift.adj189.workers.dev](https://moodsift.adj189.workers.dev/)**

[![Build](https://img.shields.io/badge/build-Vite%208-7c5cf0?style=flat-square)](https://vitejs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square)](https://www.typescriptlang.org)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Svelte 5](https://img.shields.io/badge/UI-Svelte%205-ff3e00?style=flat-square)](#tech-stack)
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

- **No tracking, no server account.** Network requests include TMDB/OMDb API calls and optional AI downloads. Runtime files are downloaded directly from public CDNs, whose hosts receive those requests; only model files are relayed through the app's own Worker. The local profile lives entirely in your browser's `localStorage`. Details in [PRIVACY.md](./PRIVACY.md).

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

Svelte 5 (runes + `@sveltejs/vite-plugin-svelte`) + TypeScript + Vite 8. Domain logic (`src/lib/`), deterministic scoring (`engine.ts`), and persistence remain framework-agnostic TypeScript modules bridged into Svelte via thin rune stores in `src/state/`. Non-landing screens, the Settings Studio, command palette, and modals are lazily loaded chunks, while the on-device AI worker and hero particle canvas load only on demand.

| | |
|---|---|
| **UI** | Svelte 5 (`$state`, `$derived`, `$effect`, `@sveltejs/vite-plugin-svelte`) |
| **Language** | TypeScript, `strict: true` |
| **Build** | Vite 8 |
| **Lint** | oxlint |
| **Data** | [TMDB](https://www.themoviedb.org/documentation/api) (required), [OMDb](https://www.omdbapi.com/) (optional) |
| **On-device AI** | [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) v4, model files via the same-origin `/models/` relay, Web Worker, WebGPU with a WASM fallback |
| **Tests** | Playwright + axe across Chromium, WebKit and Firefox, desktop and mobile; native Deno tests for pure logic |
| **Runtime** | Node 26 (canonical runtime for CI, Worker build/deploy, and Playwright matrix); Deno 2.9+ (optional developer preference for tasks and native pure-logic tests); at most 3 browser workers everywhere |
| **Deploy target** | Cloudflare Workers (static assets + a small API Worker; built and deployed via Node/npm and Wrangler) |

## Getting started

Node.js (v26) is the official runtime used by the project, GitHub Actions CI, and Cloudflare Worker tooling. Deno support is available as an optional developer preference for running tasks and native pure-logic tests.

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
| `npm test` | Fast Playwright gate: unit + Chromium desktop + mobile |
| `npm run test:devices` | Tablet, 320 px, landscape and WebKit mobile form factors |
| `npm run test:engines` | WebKit (desktop + mobile) and Firefox desktop |
| `npm run test:matrix` | Every project in one run (unit + all 8 browser/device projects) |
| `npm run test:deno` | Native Deno tests for the pure modules |
| `deno task dev` | Vite dev server through Deno instead of Node |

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
npm run test:install   # once: downloads Chromium, Firefox and WebKit
npm test               # fast gate: unit + Chromium desktop + mobile
npm run test:devices   # tablet, 320 px, landscape, WebKit mobile
npm run test:engines   # WebKit desktop/mobile + Firefox desktop
npm run test:matrix    # every project (all specs, all engines/devices)
npm run test:deno      # native Deno tests (no browser)
npm run test:visual    # opt-in screenshot comparisons
```

Every Playwright command pins `workers: 3`. Each project drives a real
multi-screen flow against one shared preview server, so more workers test the
host rather than the app. Projects are: `unit` (pure Node/JS specs, run once),
`chromium-desktop`, `chromium-mobile`, `chromium-tablet`, `chromium-small`
(320 × 640), `chromium-landscape`, `webkit-desktop`, `webkit-mobile`, and
`firefox-desktop`. Firefox cannot emulate `isMobile`, and touch-gesture
synthesis uses the Chrome DevTools Protocol, so those few tests are skipped
(rather than silently passed) on engines that cannot run them.

The suite covers appearance persistence/validation, the quiz → rating →
results flow, rating a result, movie/TV id collisions, library re-import
semantics, compare, the command menu, keyboard/focus rules, profile storage
and taste-memory controls, the local-AI policy/engine/integrity/diagnostics
logic (including a 3 families × 2 backends × 4 modes × 7 device-profile
matrix with injected fakes — no model is downloaded), the `/api/recommend`
Worker route, the same-origin `/models/` proxy (allow-list, redirects,
Range/HEAD, traversal rejection), viewport/zoom/forced-colors/reduced-motion
behaviour, blocked and unreadable storage, and axe accessibility scans across
every palette, card type, design style and search type.

The native Deno suite covers the pure modules that do not need a DOM: media
keys, the scoring engine's determinism and hard filters, the profile codec,
SHA-256, the IMDb/Letterboxd importers, AI candidate policy and the relay's
path/redirect rules. `deno task check|lint|build|test` mirror the npm
commands; `tsconfig.json` excludes `tests/deno` because Deno owns those
modules and their `jsr:`/explicit-`.ts` imports.

Real model downloads and real-device inference are not exercised by either
suite. Visual baselines are intentionally **not committed** (rendering
differs between machines): generate them where they'll be compared with
`npm run test:visual -- --update-snapshots`. CI also runs typecheck, lint,
build, dependency audit and Lighthouse on Node 26.

## Deployment

```bash
npm run deploy   # builds, then runs `wrangler deploy` via Node/npm
```

Moodsift deploys as a genuine Cloudflare Worker (`wrangler.jsonc` declares `main: worker/index.ts`), built and deployed with Node/npm and Wrangler (Node 26). Deno is not used in production deployment or CI workflows. The Worker serves the built `dist/` folder via Workers Static Assets and handles `/models/` plus the optional `/api/recommend`. `run_worker_first: true` keeps the Worker in front of static assets so `/models/` cannot be shadowed by a file in `dist/` and the COOP/COEP/CSP headers are actually applied to HTML and asset responses. Live at **https://moodsift.adj189.workers.dev/**.

Set `VITE_TMDB_TOKEN` (and optionally `VITE_OMDB_KEY`, `VITE_SENTRY_DSN`) as **project variables** in the Cloudflare dashboard so they're present when `npm run build` runs (and `SENTRY_AUTH_TOKEN` for source map uploads); set `SENTRY_DSN` as a Worker variable/secret for server-side error and trace capture. `.env` and `.dev.vars` are gitignored and never committed.

The Worker's `name` in `wrangler.jsonc` (`moodsift`) is also the `workers.dev` subdomain, and `wrangler deploy` matches on it — renaming it later creates a brand-new, unconfigured Worker instead of updating the one that already has your variables.

---

## Architecture

```
src/
  App.svelte         root spatial shell (collapsible Zen-style sidebar on desktop, floating dock on mobile) + lazy screen/modal host
  main.ts            entry point (theme init + Svelte mount)
  state/             Svelte 5 rune state bridges (`app.svelte.ts`, `appearance.svelte.ts`, `compare.svelte.ts`, `profile.svelte.ts`, `ui.svelte.ts`)
  components/
    shell/           `SpatialSidebar`, `MobileNavBar`, `ProfilePopover`
    landing/         `LandingScreen` (eager), `TopShelfHero` (Apple TV Top Shelf carousel, Pointer Events + transforms), `SampleCard`
    quiz/            `QuizScreen` (lazy)
    rating/          `RatingScreen` (lazy)
    results/         `ResultsScreen` (lazy)
    search/          `SearchScreen` (lazy)
    cards/           `TitleCard`, `PosterShelf` (horizontal snap-scroll shelves)
    modals/          `TitleDetailModal`, `CompareTray`, `CompareDialog`, `CommandPalette`, `ShortcutHelpModal`
    settings/        `SettingsDrawer`, `SettingsPreviews`, `AiDiagnosticsCard`, `TasteMemoryCard`
    ui/              `Icon`, `PosterImage`, `StarRating`, `WatchlistButton`, `MatchMeter`, `CreditsRail`, `WatchProviders`, `ToastHost`
  lib/
    tmdb.ts          live catalog — /discover/movie + /discover/tv, genre-mapped, era-classified,
                      paginated on demand; also search/multi, /recommendations + /similar, and
                      /watch/providers. Cached by request URL with in-flight de-duping
    engine.ts        scoring model — quiz + calibration ratings + in-session result ratings
                      → matchPct + reasons; era is a hard filter here
    rating-pool.ts   builds the calibration list — ~75% genre-weighted to the quiz's mood
    omdb.ts          optional secondary rating signal
    letterboxd.ts    parses a Letterboxd ratings.csv export
    imdb.ts          parses an IMDb ratings CSV export and detects which provider a file is from
    profile.ts       local profile — identity, avatar, rating history, watchlist, taste-memory controls
    profile-codec.ts versioned `MOODPROFILE|2|lz-utf16|…` compressed storage format (not encryption)
    storage.ts       safe localStorage wrappers (storage can be blocked or full)
    taste-memory-ui.ts` (moved to `TasteMemoryCard.svelte`)
    media-key.ts     `movie:123` / `tv:123` identity used for ratings, watchlist, caches
    store.ts         small pub-sub store — the entire "framework"
    dom.ts           tiny element-builder helper
    rating-ui.ts     shared watchlist-button and star-row builders
    providers-ui.ts  shared watch-providers section (region select + provider row)
    credits-ui.ts    shared cast/crew row builder
    region.ts        streaming-availability region (manual override → locale guess)
    appearance.ts    mode, palette, font, motion & layout preferences (validated, versioned, local)
    settings-panel.ts the Settings workspace / Theme Studio (previews in settings-previews.ts)
    card-ui.ts       shared pieces of a title card (type line, rating, quick actions)
    fonts.ts         self-hosted font presets, loaded on demand
    theme.ts, header.ts, icons.ts, toast.ts, command-palette.ts, compare.ts, ambient.ts, artwork.ts
    llm.ts           main-thread wrapper for the on-device AI: timeouts, caching, status
    ai-worker.ts     the on-device model — candidate list, staged load, smoke check, serial queue
    ai-policy.ts     pure policy: model catalogue, eligibility, prompt and output checks
    ai-settings.ts   the AI engine mode (own storage key, independent of appearance)
    ai-engine.ts     decision logic for loading and recommending a model, with the environment injected so it is unit-tested in Node
    ai-integrity.ts  streaming size + SHA-256 verification of model files against the manifest; pins every same-origin model request to the candidate's revision
    sha256.ts        small streaming SHA-256
    ai-diagnostics.ts, ai-diagnostics-ui.ts   "Test on this device" — pure report/classification logic, and its UI
    app-version.ts   app version string for diagnostic reports (must match package.json)
    sentry.ts        optional browser-side Sentry SDK init (inactive when VITE_SENTRY_DSN is unset)
    sentry-privacy.ts  pure Sentry breadcrumb, replay, and error URL scrubbers
  screens/           landing, quiz, rating, results, search — one module each, lazily loaded except landing
  components/        landing-carousel.ts — the landing page's popular-titles gallery (Pointer Events + CSS transforms)
  data/              quiz questions, taste-calibration seed titles, ai-manifest.json (pinned model files + checksums)
scripts/
  generate-ai-manifest.mjs         regenerates/checks the AI model manifest
  sentry-worker-sourcemaps.mjs     bundles the Worker and verifies/uploads Sentry source maps
worker/
  index.ts           Cloudflare Worker entry — serves dist/ via the ASSETS binding, routes
                      /models/ to the model relay, handles POST /api/recommend (optional, off
                      by default), and sets the COOP/COEP (`credentialless`) headers the
                      on-device AI's multi-threaded WASM path needs
  model-proxy.ts     same-origin model-file relay: pinned repo/revision allow-list, server-side
                      redirect validation, GET/HEAD/Range streaming, no open-proxy behaviour
  dev-proxy.ts       Vite dev/preview middleware that calls the same model-proxy handler
public/              logo, favicons, app icons, social image
assets/brand/        full-resolution logo masters (not served)
design.md            portable design system and anti-slop rules
docs/                Local-AI policy, Taste Memory, visual redesign spec, design audit,
                     UI-framework evaluation, device/engine test matrix
tests/               Playwright specs + fixtures.ts (mocked TMDB)
tests/deno/          native Deno tests for pure modules (no browser)
AGENTS.md            instructions for AI coding agents
```

**The client-side engine is fully self-sufficient.** `worker/index.ts`'s `/api/recommend` route is an enhancement layer, not a dependency — nothing in `src/` calls it. It is same-origin only, size/shape-validated, redacts provider errors, and supports an optional per-IP rate limit (see the commented `ratelimits` example in `wrangler.jsonc`). It is **off by default**: the `ai` binding is commented out in `wrangler.jsonc`, the route returns 503 without it, and it fails closed without the shared rate limiter. To use it, turn the AI binding on in the Cloudflare dashboard (Settings → Bindings), not just in `wrangler.jsonc`.

### Search vs. the quiz engine

`SearchScreen.svelte` is deliberately not "`ResultsScreen.svelte` with a search box." The quiz flow scores candidates against *this user's* stated preferences — right for "recommend me something", wrong for "what's actually similar to this title" or "what's this person's best work", since neither depends on who's asking. So similarity comes from TMDB's own data: `getSimilarTitles()` merges `/recommendations` with `/similar`, and `getPersonBestWork()` ranks a person's combined filmography by rating with a vote-count floor. None of this runs through `engine.ts`. Cast & crew (`CreditsRail.svelte`) ties the two together; from the results modal, clicking a person closes the modal and opens the search screen already loaded on them (`appState.openInSearch()`).

### How recommendations stay fresh

1. The quiz and calibration ratings seed an initial TMDB query (up to 3 pages × 2 media types), hard-filtered by era if one was picked.
2. `engine.ts` scores every candidate and returns the top batch, excluding anything already shown.
3. Rating a result card feeds that title's own genre/vibe tags straight back into the engine, and the grid re-scores after a short debounce. Rated titles leave the scoring pool (they already got a verdict) but the most recent few stay on screen with their stars filled.
4. If a re-score comes back empty, `ensureBatch()` in `ResultsScreen.svelte` escalates: retry ignoring the "already shown" set, pull a later TMDB page window, drop Precise mode's match floor, and only as a last resort show the pool's best titles again — with a small note whenever it had to compromise.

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
npm run test:deno   # native Deno tests
npm run test:devices  # form-factor matrix (add test:engines/matrix for a release)
```

Keep the UI/domain separation in mind — view components live in `src/components/` using Svelte 5 runes, while pure scoring, storage, and AI policy stay framework-agnostic in `src/lib/`. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full workflow and scope, and the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Privacy

No accounts, no analytics, no tracking — everything Moodsift remembers about you lives in your browser's localStorage, and the only network calls are the direct TMDB/OMDb requests needed to fetch and score titles (plus, only if you opt in, the on-device AI's runtime and model downloads). See [PRIVACY.md](./PRIVACY.md) for the full breakdown.

## Security

See [SECURITY.md](./SECURITY.md) for the reporting policy. Dependabot is configured for weekly npm checks.

## Credits

TMDB, JustWatch (via TMDB), OMDb, and a handful of open-source libraries and design references make this project possible — see [CREDITS.md](./CREDITS.md) for full attribution.

## License

Apache 2.0 — see [LICENSE](./LICENSE).
