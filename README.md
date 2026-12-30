<div align="center">

<img src="public/logo.png" width="120" alt="Moodsift logo" />

# Moodsift

**Find what to watch, in 60 seconds.**
Seven quick questions, a few titles you already know, and a live pull from thousands of real TMDB titles — matched to your taste, not re-sorted from a fixed list.

**[Open the live app → moodsift.adj189.workers.dev](https://moodsift.adj189.workers.dev/)**

[![Build](https://img.shields.io/badge/build-Vite%208-7c5cf0?style=flat-square)](https://vitejs.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square)](https://www.typescriptlang.org)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Svelte 5](https://img.shields.io/badge/framework-Svelte%205-ff3e00?style=flat-square)](#tech-stack)
[![Deploy](https://img.shields.io/badge/deploy-Cloudflare%20Workers-f38020?style=flat-square)](#deployment)

</div>

## Contents

| | |
|---|---|
| **Product** | [Features](#features) / [Screenshots](#screenshots) |
| **Build & run** | [Tech stack](#tech-stack) / [Getting started](#getting-started) / [Configuration](#configuration) / [Testing](#testing) / [Deployment](#deployment) |
| **Under the hood** | [Architecture](#architecture) / [How recommendations work](#how-recommendations-stay-fresh) / [On-device AI](#on-device-ai) / [Performance](#performance) |
| **Project** | [Roadmap](#roadmap) / [Contributing](#contributing) / [Privacy](#privacy) / [Security](#security) / [Credits](#credits) / [License](#license) |

---

## Features

### Discover — the quiz and live catalog

- **Live catalog, not a fixed list.** Every query hits TMDB's `/discover` endpoints through Moodsift's Worker relay (`/api/tmdb/*`) — hundreds of candidates per query, filtered by genre, era, format, and language, so results actually change with your answers.
- **Adaptive quiz.** Seven quick questions, including a dedicated anime / Western cartoon / sitcom style pick. Later questions narrow their own options based on what you've already answered — picking "horror" won't then offer "light & fun" as a tone.
- **Genre-weighted taste calibration.** Picking a mood pulls ~75% of the titles you rate live from TMDB in that genre, with the rest kept as broadly-known anchors.
- **An era pick that's actually enforced.** Era (classic/mid/recent) is a hard filter on the candidate pool, not just a scoring nudge.
- **Precise / Grouped toggle.** Grouped is a wide, forgiving pool (default). Precise holds results to a 68%+ match floor and returns fewer, tighter picks.
- **CSV imports.** Drop in a Letterboxd `ratings.csv` or IMDb "Your Ratings" CSV export to skip manual re-rating; the latest import replaces only that provider's prior import, and ratings you gave in the app are never touched.

### First impression — the landing gallery

- **A real look at what's popular, honestly labelled.** When TMDB is configured, the landing page shows a swipeable Top Shelf poster gallery of popular movies and series — *popular, not personalised*. Drag, swipe, tap, use arrow buttons or keyboard; *Explore title* opens the title in Search. It auto-advances gently (with Pause), respects Reduced Motion, and falls back to the static sample card when TMDB is unavailable.
- **Attribution lives in Settings → About.** The TMDB non-endorsement notice is shown text-only in **Settings → About & Advanced** (not on the landing page; logo SVG deferred for now).

### Explore — redesigned Search & inline ratings

- **Spotlight Search (`SearchStage`).** Full-width Spotlight underline field with prefix hints (`director:`, `genre:`, `p:`, `g:`, `y:`, `Cmd/Ctrl+K`, `Esc`), an editable **Sentence Filter Bar** summarizing active filters, and an **icon Filter Bar** (`Movies & TV`, `Genre` multiselect popover with count badge, `All selected` / `Any selected` toggle, `+N more`, and `Clear genres`, plus `Year`, `People`, `Sort`, and a collapsible `Refine` sheet).
- **Top Shelf hero & grouped shelves.** Top result renders as a backdrop-scrim Top Shelf hero above poster shelves, powered by TMDB's own `/recommendations`, `/similar`, and person credits — never routed through `engine.ts`.
- **Rate directly from Search.** Inline 1–5 star ratings on the Top Shelf hero, title detail view, history shelf, and result cards save locally with `source: 'search'` and real `ratedAt` timestamps. Search *discovery* stays on TMDB endpoints; ratings made in Search feed Taste Memory and future Results recommendations (with 180-day recency decay in Taste v2).
- **Cast, crew & where to watch.** Click through top-billed cast and directors/creators for photo, bio, and best-known work ranked by rating. Check JustWatch streaming availability (via TMDB) for ~50 selectable regions, remembered locally.

### Personalize — a profile with no account

- **Local profile.** Created automatically on first visit: rating history (calibration, results, search, imports), watchlist, and `"Not for me"` dismissals persist in `localStorage` as plain versioned JSON (`MOODPROFILE|3|json|…`; legacy `lz-string` and v1 migration removed in v1.15.0). No signup, no sync, nothing sent anywhere.
- **Taste memory controls.** **Settings → Profile & Taste** shows saved counts and storage size, lets you pause personalization, export or import a readable JSON backup (preview first; Merge or Replace), and erase everything. Unreadable saved data is set aside, never overwritten or deleted.
- **Watchlist & Compare shortlist.** Bookmark any title from cards or detail sheet; compare 2–3 results side by side (unavailable fields say so rather than guessing).

### Refine — keep going after the first results

- **Rate right on the card.** Inline star rows re-curate the grid using session + profile ratings (debounced ~1.6 s). Recently rated cards stay visible with stars filled while the rest adjusts around them.
- **Watched & half-star rating UX.** Mark any movie or TV show as **Watched** (unrated exposure) or rate it **0.5–5 stars** from result cards, the detail modal (`Not for me` dismissal included), Search, or the **Log watched & rated titles** modal in **Settings → Profile & Taste** (live TMDB search + trending starter grid with automatic metadata enrichment).
- **Taste Engine v1 + v2 + v3 shadow evaluation (Rust/WASM ABI v5 + WebGPU-first).** Selectable `Auto (v1/v2) | Taste v2 | v1 fallback | v3 shadow` in **Settings → Discovery**. Taste v3 runs in **shadow-only evaluation** with no visible reordering of Results; promotion remains on the roadmap. Fixed profile starvation across all engines with separate `profileCatalog`, added YouTube-style Stage-1 multi-source recall (`discoverMultiSourceCandidates`), session-only impression fatigue, Meta-style multi-interest soft max-sim, asymmetric negative Rocchio centroid, 180-day recency decay, adaptive blend gating, z-score/rank fusion, and MMR diversity. See [docs/Taste-Engine-Benchmark.md](./docs/Taste-Engine-Benchmark.md) for synthetic benchmark results (`v3-adaptive-z` `72.9%` pairwise accuracy, `0.761` H-NDCG@10 vs `v2-fixed` `68.7%` / `0.698` and `v1-fixed` `61.3%` / `0.655`).
- **"Give me another."** Pulls a fresh unseen batch from TMDB with `ensureBatch()` escalation (ignore "shown" → later TMDB page → drop Precise floor → labeled repeat) so narrow filters never leave a blank screen.

### Appearance & Settings

- **Cinema Graphite default & 100% self-hosted SIL OFL typography.** Default palette is **Cinema Graphite** (OKLCH chromatic neutrals, warm amber accent) among **9 contrast-checked palettes** (dark & light) and **9 font presets** led by **Space Grotesk Variable** (display), **Geist Variable** (body/UI), **Geist Mono Variable** (metadata/diagnostics), and static **Instrument Serif** `400-italic` (hero mood accents only) — zero runtime font CDN requests.
- **8-section Settings shell (`SettingsShell`).** Desktop persistent left rail with animated active indicator pill, live preview rail, and mobile grouped drill-in view, launched from the rounded gear icon (`ICON.settings`) in the Top Bar, Mobile Nav Bar, or optional Spatial Sidebar. Generated declaratively from `src/lib/settings-schema.ts` with `Ctrl+K` search, undo/redo, and appearance export/import (never touching ratings, watchlist, AI mode, or telemetry).
- **Command menu** (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>K</kbd> or <kbd>/</kbd>) and shortcut help (<kbd>?</kbd>).
- **Accessible by default.** Keyboard- and screen-reader-operable, axe-tested, WCAG 2.2 AA text contrast across palettes, and **Motion: Off always wins.**

### On-device AI — optional

- Turns each result's rule-based reasons into one natural sentence inside a Web Worker (`@huggingface/transformers` v4). Ranking stays strictly deterministic.
- **Pinned compact lineup:** **LFM2.5-350M** (`q4f16` ~255 MB WebGPU / `q8` ~510 MB WASM, default for Balanced & Fastest — `license=other`, confirm before commercial use) and **Qwen3-0.6B** (`q4f16` ~570 MB WebGPU / `q8` ~618 MB WASM, Apache-2.0, `/no_think` soft switch for Best quality). Earlier `Qwen2.5-0.5B`, `SmolLM2-360M`, `SmolLM2-135M`, and `Gemma-3-270M` tiers were dropped.
- **Taste v3 embedding runtime (`bge-small-en-v1.5`):** `Xenova/bge-small-en-v1.5` (`q8` ~34 MB, 384-d, 512 ctx, MIT) is pinned, allowlisted in `/models/`, backed by a bounded IndexedDB cache (`src/lib/taste/embedding-cache.ts`, keyed by `revision:textVersion:mediaKey`, cleared on Erase Taste Memory), and runs **WebGPU-first with automatic WASM fallback** via `embedding-worker.ts` + `v3-client.ts` behind `defaultResourceGuard` with idle unload. Auto-downloads on **Balanced / Fastest / Best** AI modes only with a subtle status banner — never in **Lightweight / data saver** mode.
- **Same-origin `/models/` relay.** `worker/model-proxy.ts` accepts only exact repos and 40-char commit SHAs from `src/lib/ai-policy.ts` and `src/lib/taste/embeddings.ts`, follows HTTPS Hugging Face redirects server-side (max 5 hops), relays `GET`/`HEAD`/`Range`, and streams bodies back. **Test on this device** exercises the same load path and produces a privacy-safe copyable report.

### Privacy

- **Proxy-only transport, no accounts, no behavioral analytics.** TMDB, OMDb, artwork, WASM, and model requests flow through Moodsift's own Cloudflare Worker (`/api/tmdb/*`, `/api/omdb`, `/api/img/*`, `/api/health`, `/wasm/*.wasm`, `/models/*`), keeping API keys strictly server-side as Worker secrets.
- **Optional crash-only Sentry diagnostics.** On builds with `VITE_SENTRY_DSN`, anonymous crash-only Sentry reporting defaults ON outside localhost with a small first-run toast notice (`Keep on` / `Turn off`) and live opt-out in **Settings → Privacy & Data**. Zero Session Replay, zero DOM/fetch/XHR/console breadcrumbs, strict allowlist `beforeSend` scrubber, and structural IPv4/IPv6 loopback suppression (`src/lib/sentry-privacy.ts`). See [PRIVACY.md](./PRIVACY.md), [CREDITS.md](./CREDITS.md), and [docs/TELEMETRY_POLICY.md](./docs/TELEMETRY_POLICY.md).

## Screenshots

<p align="center">
  <img src="docs/screenshots/landing.webp" alt="Moodsift landing page with the popular-picks gallery" width="900" />
  <br /><sub><b>Landing</b> — quiz entry point and popular-picks gallery (captured prior to the latest typography/Search refresh)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/results.webp" alt="Moodsift results page showing a top pick and strong matches" width="900" />
  <br /><sub><b>Results</b> — top pick, grouped strong matches, and per-title match scores</sub>
</p>

<p align="center">
  <img src="docs/screenshots/search.webp" alt="Moodsift title search with movie, TV and people filters" width="900" />
  <br /><sub><b>Search</b> — find a title you love and see what's actually similar</sub>
</p>

---

## Tech stack

Svelte 5 + Strict TypeScript 7 (`strict: true`) + Vite 8 (Rolldown / Oxc, Rust). Pure domain logic stays framework-agnostic in `src/lib/`, with SHA-256-verified Rust/WASM compute (`crates/moodsift-core/`, ABI v5 single canonical binary: 46,609 B raw / 20,162 B gzip) and seamless TypeScript fallback.

| | |
|---|---|
| **UI** | Svelte 5 (runes mode, 45 components; Top Bar default, optional Sidebar / Compact dock) |
| **Language** | TypeScript 7, `strict: true` + `svelte-check` |
| **Compute** | Deterministic TS engine (`engine.ts`), Taste Engine v2 (`src/lib/taste/`), pure-Cargo Rust/WASM ABI v5 (`crates/moodsift-core/`) |
| **Build** | Vite 8 (Rolldown / Oxc, Rust) |
| **Lint** | oxlint (Rust, 96 rules incl. `import` plugin) |
| **Data** | [TMDB](https://www.themoviedb.org/documentation/api) (required, proxied), [OMDb](https://www.omdbapi.com/) (optional, proxied) |
| **Diagnostics** | Optional, opt-out anonymous crash-only Sentry (`@sentry/svelte`, env-only `VITE_SENTRY_DSN`); Cloudflare Worker logs (`traces.enabled: false`) |
| **On-device AI** | [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js) v4 (`ort-web` WebGPU/WASM), model files via `/models/` relay, Web Worker |
| **Tests** | Playwright + axe across Chromium, WebKit, Firefox + browser-free `logic` project; Node 26 / Bun unit, Chaos Monkey, perf-budget & hallmark suites (`tests/unit/`, 20 files / 116 tests); Cargo + Clippy (`wasm32`) |
| **Runtime** | Node 26 (canonical for CI, Worker deploy, Playwright); Bun recommended locally for fast scripts and unit tests |
| **Deploy target** | Cloudflare Workers (`wrangler.jsonc`, Workers Static Assets, `run_worker_first: true`) |

## Getting started

Node.js (v26) is the official runtime used by CI and Cloudflare Worker tooling. Locally, Bun (`bun run lint`, `bun test tests/unit`) is recommended for speed.

```bash
npm install
cp .env.example .env
npm run dev        # local Vite dev server (mounts worker/dev-proxy.ts relays)
```

| Command | What it does |
|---|---|
| `npm run dev` | Local Vite dev server with Worker relay middleware |
| `npm run typecheck` | Strict TypeScript + `svelte-check` (`src/`, `worker/`, `tests/`, configs) |
| `npm run lint` | oxlint (0 warnings, 0 errors expected) |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run worker:dev` | Run the real Cloudflare Worker locally via Wrangler serving `dist/` |
| `npm run test:unit` | Pure-logic unit tests via Node 26 (`node --test`, 116 tests) |
| `bun test tests/unit` | Same 116 unit tests via Bun (with `scripts/bun-preload.ts`) |
| `npm run test:logic` | 8 non-browser Playwright specs (zero browser launch) |
| `npm test` | Fast Playwright UI gate: Chromium desktop + mobile |
| `npm run test:devices` | Tablet, 320 px, landscape, WebKit/Firefox mobile |
| `npm run test:engines` | WebKit and Firefox desktop + mobile |
| `npm run test:matrix` | All 10 Playwright projects (`logic` + 9 browser projects) |
| `npm run test:rust` | `cargo test` + `clippy --target wasm32-unknown-unknown -- -D warnings` |
| `npm run ai:manifest:check` | Verify `src/data/ai-manifest.json` against pinned Hugging Face SHAs |

## Configuration

For production Cloudflare Workers, store API keys as **Worker secrets** — never commit `.env` and never prefix API keys with `VITE_`:

```bash
wrangler secret put TMDB_TOKEN        # required (or TMDB_KEY for v3 auth)
wrangler secret put OMDB_KEY          # optional (RT / Metacritic / IMDb scores)
wrangler secret put ALLOWED_ORIGINS   # optional comma-separated CORS allowlist
```

`VITE_SENTRY_DSN` is the only build-time client variable (optional; leave unset to disable Sentry completely). Local `npm run dev` reads `TMDB_TOKEN`/`TMDB_KEY`/`OMDB_KEY` through `worker/dev-proxy.ts`.

### Connectors

| Connector | Status | Purpose |
|---|---|---|
| **TMDB** | Required | Live catalog, search, similarity, credits, streaming availability (proxied via `/api/tmdb/*` & `/api/img/*`) |
| **OMDb** | Optional | Rotten Tomatoes / Metacritic / IMDb secondary signal (proxied via `/api/omdb`) |
| **Letterboxd** | Optional | Local `ratings.csv` import for taste calibration |
| **IMDb** | Optional | Local "Your Ratings" CSV import (1–10 → 0.5–5 stars; episodes/games skipped & counted) |
| **Local profile** | Always on | Plain JSON v3 (`MOODPROFILE|3|json|…`) localStorage profile |
| **On-device AI** | Optional, opt-in | Lazy quantized ONNX models via same-origin `/models/` relay (never part of `npm install`) |

## Testing

Playwright pins **`workers: 3`** across all projects. The 8 pure-Node specs (`ai-manifest-script`, `local-ai-diagnostics`, `local-ai-engine`, `local-ai-integrity`, `local-ai-policy`, `model-proxy`, `profile-storage`, `worker-route`) live in the browser-free **`logic`** project (`npm run test:logic`) instead of repeating inside every browser engine. The duplicate `tests/local-ai-matrix.spec.ts` was removed (covered by `tests/unit/local-ai-matrix.test.ts`).

The **20 pure-logic unit suites (116 tests)** in `tests/unit/` use `node:test` + `node:assert/strict` and pass identically on Node 26 (`npm run test:unit`) and Bun (`bun test tests/unit`).

In GitHub Actions:
- **`ci.yml`** runs `typecheck`, `oxlint`, and Node 26 unit tests (`>= 105` passing floor) in parallel, builds `dist/`, runs path-filtered `rust-wasm` tests/clippy + WASM SHA-256 verification, and runs `npm audit --audit-level=high`.
- **`e2e.yml`** builds `dist-e2e/` and `dist-e2e-nokey/` once (3-day artifact retention), runs **`logic-specs`** once with zero browser downloads, and fans out to 5 browser runners (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`).
- **`lighthouse.yml`** runs Lighthouse CI (`v13`, `lighthouserc.json`).
- **`codeql.yml`** scans `javascript-typescript`, `actions`, and `rust` (`security-extended`).

Real model downloads and real-device LLM inference are not exercised by CI. Visual baselines are intentionally **not committed** (`npm run test:visual -- --update-snapshots`).

## Deployment

```bash
npm run deploy   # builds, then runs `wrangler deploy` via Node/npm
```

Moodsift deploys as a Cloudflare Worker (`wrangler.jsonc`, `main: worker/index.ts`, `run_worker_first: true`, `compatibility_flags: ["fetch_redirect_error"]`). The Worker serves `dist/` via Workers Static Assets, proxies `/api/tmdb/*`, `/api/omdb`, `/api/img/*`, `/api/health`, and `/models/*`, serves `/wasm/*.wasm` with strict MIME/CORP/immutable cache headers, blocks `.map` files publicly, and stamps COOP/COEP + enforced CSP headers on HTML/asset responses. `observability.traces.enabled` stays `false` until outbound fetch-span URL query-string redaction is verified.

Live at **https://moodsift.adj189.workers.dev/**. Do not rename `"name": "moodsift"` in `wrangler.jsonc` — it is the `workers.dev` subdomain.

---

## Architecture

```text
src/
  App.svelte         Svelte 5 shell (Top Bar default, optional Sidebar / Compact dock, History router)
  state/             6 runes bridges: app, appearance, compare, profile, ui, workspace
  components/        45 Svelte 5 components (cards, landing, modals, quiz, rating, results, search, settings, shell, ui)
  lib/
    tmdb.ts          proxied catalog client (/api/tmdb/*, /api/img/*), genreMatch 'any'|'all'
    engine.ts        deterministic scoring engine (quiz + ratings → matchPct + reasons; era is HARD filter)
    taste/           Taste Engine v2 + v3 foundation (spec, features, reference-v2, eval, shadow, embeddings, embedding-cache)
    wasm/            verifiedWasm.ts, wasmChecksums.ts, coreBridge.ts, engine-worker.ts (ABI v5)
    browser-profile.ts  6 Blink/WebKit/Gecko × Desktop/Mobile profiles + zero-network SIMD probe
    sentry.ts, sentry-privacy.ts  optional crash-only Sentry + strict allowlist & structural loopback parser
    router.ts        History API router (deferred Jellyfin /library & /collections routes removed)
    resource-guard.ts, catalog-cache.ts, content-filters.ts, link-resolver.ts, query-parser.ts
    mood-spaces.ts, up-next.ts, adaptive-theme.ts, settings-schema.ts, settings-summary.ts
    omdb.ts, letterboxd.ts, imdb.ts, profile.ts, profile-codec.ts, storage.ts, media-key.ts, region.ts
    appearance.ts, fonts.ts, icons.ts, toast.ts, a11y.ts, artwork.ts, fx.ts, ambient.ts
    health.ts, card-format.ts, search-highlight.ts, app-version.ts, store.ts, types.ts
    llm.ts, ai-worker.ts, ai-policy.ts, ai-settings.ts, ai-engine.ts, ai-integrity.ts, sha256.ts, ai-diagnostics.ts
  data/              quiz questions, rating seed titles, ai-manifest.json (26 SHA-256 entries)
crates/
  moodsift-core/     pure-Cargo Rust/WASM crate (ABI v5: score, cosine, zscore, rank_norm, rocchio, multi-interest, MMR, fuzzy search)
scripts/
  bun-preload.ts, build-wasm.mjs, build-e2e-nokey.mjs, generate-ai-manifest.mjs
worker/
  index.ts           Cloudflare Worker entry (ASSETS, relays, /wasm/*.wasm, COOP/COEP + enforced CSP, .map block)
  cors.ts, rate-limit.ts, tmdb-proxy.ts, omdb-proxy.ts, image-proxy.ts, model-proxy.ts, dev-proxy.ts
public/wasm/         moodsift_core.wasm (46,609 B / 20,162 B gz; single canonical ABI v5 binary)
tests/               23 Playwright specs (8 pure-Node in `logic` + 15 UI specs)
tests/unit/          20 pure-logic suites (116 tests): engine, taste-v2, taste-v3-client, chaos-monkey, perf-budgets, hallmark, privacy
.github/workflows/   ci.yml, e2e.yml, codeql.yml, lighthouse.yml
```

### Search vs. the quiz engine

`SearchStage.svelte` uses TMDB's own `/discover`, `/search`, `/recommendations`, `/similar`, and person credits — never `engine.ts`. Pasted TMDB/IMDb/Letterboxd links resolve locally via `link-resolver.ts`, and natural-language queries surface editable filter chips via `query-parser.ts`. Ratings made inside Search persist to Taste Memory (`source: 'search'`, real `ratedAt` timestamp) so future Results picks learn from them.

### How recommendations stay fresh

1. Quiz and calibration ratings seed a TMDB `/discover` query (up to 3 pages × 2 media types), hard-filtered by era when picked.
2. `engine.ts` (v1) and `rankCandidatesV2` (v2) run in shadow mode (`src/lib/taste/shadow.ts`), feeding real `ratedAt` timestamps into v2's 180-day recency decay. `Auto` activates v2 only when holdout evidence strictly beats v1.
3. Rating a card feeds its tags straight back into scoring (debounced ~1.6 s on Results). Rated titles leave the unseen pool while recently rated cards stay visible with stars filled.
4. `ensureBatch()` escalates cleanly if filters run low so results never hit a dead end.

### On-device AI

Full contract: [`docs/Moodsift-Local-AI-Engine-Policy.md`](docs/Moodsift-Local-AI-Engine-Policy.md). Ranking is deterministic; local AI only rewords supplied rule-based reasons; a model is ready only after initialization, smoke generation, and integrity verification; and any failure keeps the original reasons. Model sizes are approximate weight-file sizes, not memory use or measured performance.

### Performance

- **Lazy-loaded screens & chunks.** Landing stays lean in the initial bundle; quiz, rating, results, search, and AI/ambient chunks load on demand.
- **Request caching + de-dupe.** `tmdbFetch()` caches by request URL and collapses concurrent identical requests; Worker proxies add edge caching.
- **Hybrid compute.** Neural inference runs in `ort-web` (WebGPU → WASM SIMD fallback); deterministic scoring, cosine batching, MMR, and fuzzy matching live in the tiny Rust/WASM crate (`moodsift-core`).

---

## Roadmap

- **Taste v3 promotion & live hardware eval** — run `scripts/eval-ai-models.mjs --mode=live` on real WebGPU/WASM hardware (`LFM2.5-350M`, `Qwen3-0.6B`, and `bge-small-en-v1.5`), confirm Liquid Open License terms before any commercial use, and evaluate promoting Taste v3 once real-device holdout metrics beat v2.
- **TMDB logo & Jellyfin integration** — revisit official TMDB logo in Settings → About before public launch; Jellyfin `/library` and `/collections` remain on hold.
- **Letterboxd reviews** — `letterboxd.ts` currently parses `ratings.csv` only.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md), [STANDARDS.md](./STANDARDS.md), and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md). Before opening a PR: `npm run typecheck`, `npm run lint`, `npm run build`, `npm run test:unit` (or `bun test tests/unit`), `npm run test:logic`, and `npm test`.

## Privacy & Security

See [PRIVACY.md](./PRIVACY.md), [docs/TELEMETRY_POLICY.md](./docs/TELEMETRY_POLICY.md), and [SECURITY.md](./SECURITY.md). Dependabot checks npm, GitHub Actions, and Cargo weekly.

## Credits & License

See [CREDITS.md](./CREDITS.md). Licensed under **Apache 2.0** — see [LICENSE](./LICENSE).
