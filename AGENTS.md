# AGENTS.md — Moodsift

Instructions for AI coding agents (Claude, Copilot, Cursor, Codex, Gemini, etc.) working in this repo. Humans: see `README.md` and `CONTRIBUTING.md`.

## What this is

Moodsift (v1.14.2) is a Svelte 5 + TypeScript movie/TV recommendation web app with a spatial Liquid Glass shell. A 7-question quiz plus a few ratings feeds a **deterministic client-side scoring engine** over live TMDB data. Optional on-device AI rewords the explanation text only. No accounts, no analytics, no server-side user data.

- **Live:** https://moodsift.adj189.workers.dev/
- **Stack:** Svelte 5 (runes, `@sveltejs/vite-plugin-svelte`) + TypeScript (`strict`) + Vite 8. Cloudflare Worker (Workers Static Assets). Tests: Playwright + axe, plus native Deno tests. Lint: oxlint. Canonical runtime is Node 26 for GitHub Actions CI, build pipelines, and Cloudflare Worker development/deployment via Wrangler. Deno 2.9+ is supported as an optional user/developer preference for running local tasks and native pure-logic tests (`tests/deno/`).
- **Deploy target:** a real Cloudflare **Worker** (`wrangler.jsonc`, `main: worker/index.ts`), *not* Pages; built and deployed using Node/Wrangler.

## Commands

```bash
npm install
cp .env.example .env     # VITE_TMDB_TOKEN (or VITE_TMDB_KEY) required for live data; VITE_OMDB_KEY optional
npm run dev              # Vite dev server (port 5173)
npm run typecheck        # tsc --noEmit — covers src/, worker/, tests/, configs
npm run lint             # oxlint
npm run build            # tsc --noEmit && vite build
npm test                 # Playwright fast gate, chromium-desktop + chromium-mobile (mocked TMDB)
npm run test:devices     # tablet, 320px, landscape, WebKit/Firefox mobile
npm run test:engines     # WebKit + Firefox desktop/mobile
npm run test:matrix      # every Playwright project (slow; release check)
npm run test:deno        # native Deno tests for pure modules
npm run test:visual      # opt-in screenshot specs (baselines are NOT committed)
npm run ai:manifest      # regenerate src/data/ai-manifest.json (needs huggingface.co access)
npm run ai:manifest:check  # release gate: committed manifest must match upstream
npm run worker:dev       # run the real Worker locally against dist/
deno task check|lint|build|test   # same gates through Deno
```

Every Playwright command must keep `workers: 3` or lower. Do not raise it: each
test drives a real multi-screen flow and more workers make the shared preview
server and host CPU the thing being measured. Do not add `workers` overrides
that bypass the config.

**Definition of done for any change:** `npm run typecheck`, `npm run lint` and `npm run build` pass clean. Run `npm test` when you touch UI, storage, AI, or the Worker. CI also runs `npm audit --audit-level=high` and Lighthouse. If you could not run something, say so explicitly — never claim it passed.

## Hard constraints (do not violate)

1. **Svelte 5 view layer with thin state bridges.** UI components live in `src/components/` using Svelte 5 runes (`$state`, `$derived`, `$effect`, `$props`). Framework-agnostic domain state stays in `src/lib/` (`store.ts`, `appearance.ts`, `profile.ts`) and is bridged to Svelte components via `src/state/*.svelte.ts` (`app`, `appearance`, `compare`, `profile`, `ui`). Do not introduce external UI/component kits or heavyweight state libraries, and keep `src/lib/` pure TS without Svelte imports so Deno/Node unit tests continue to run without a bundler.
2. **Strict TypeScript, no `any`** (two isolated worker-boundary casts already exist; don't add a third). `noUnusedLocals` / `noUnusedParameters` are on.
3. **Shared markup goes in a shared component.** If more than one screen uses it, put it in `src/components/ui/`, `src/components/cards/`, or `src/components/modals/` (e.g. `WatchProviders.svelte`, `CreditsRail.svelte`, `StarRating.svelte`, `WatchlistButton.svelte`, `TitleCard.svelte`, `PosterShelf.svelte`).
4. **Privacy: nothing leaves the browser except TMDB/OMDb calls** (plus optional model/runtime downloads for on-device AI). No analytics, telemetry, or new third-party requests. If a change genuinely needs one, flag it prominently and update `PRIVACY.md`.
5. **Ranking is deterministic and client-side** (`engine.ts`). AI must never choose or reorder titles.
6. **Honest UX copy.** Describe limitations accurately (e.g. compression is "storage optimisation, not encryption"; model sizes are "approximate weight-file sizes"). Don't overclaim.
7. **Presentation options stay presentation-only.** Card type, design style and search type must never change what is searched, scored or stored, and must never override Reduced Motion, Reduced transparency, High contrast, text size, or user layout settings. "Motion: Off always wins."
8. **Accessibility is a requirement**, not polish: keyboard operable, screen-reader labelled, WCAG AA contrast in every palette (light and dark), axe scans pass.

## Architecture map

```
src/
  main.ts               entry (initializes theme, mounts App.svelte)
  App.svelte            root shell: spatial sidebar (>= 861px) / mobile dock (<= 860px), lazy screens & modals
  state/                Svelte 5 rune bridges (`app`, `appearance`, `compare`, `profile`, `ui`)
  components/
    shell/              SpatialSidebar, MobileNavBar, ProfilePopover
    landing/            LandingScreen (eager), TopShelfHero, SampleCard
    quiz/               QuizScreen (lazy chunk)
    rating/             RatingScreen (lazy chunk)
    results/            ResultsScreen (lazy chunk)
    search/             SearchScreen (lazy chunk)
    cards/              TitleCard, PosterShelf (horizontal snap rails)
    modals/             TitleDetailModal, CompareTray, CompareDialog, CommandPalette, ShortcutHelpModal
    settings/           SettingsDrawer, SettingsPreviews, AiDiagnosticsCard, TasteMemoryCard
    ui/                 Icon, PosterImage, StarRating, WatchlistButton, MatchMeter, CreditsRail, WatchProviders, ToastHost
  data/                 quiz-questions.ts, rating-seeds.ts, ai-manifest.json
  styles/               tokens, primitives, liquid-glass, per-screen CSS, palettes, effects
  lib/
    tmdb.ts             live catalog (/discover, search/multi, /recommendations, /similar, /watch/providers); cached + in-flight de-dupe
    engine.ts           scoring: quiz + ratings → matchPct + reasons; era is a HARD filter
    rating-pool.ts      calibration list (~75% genre-weighted to chosen mood)
    omdb.ts             optional RT/Metacritic/IMDb signal
    letterboxd.ts, imdb.ts   ratings CSV importers (provider auto-detected from header)
    profile.ts, profile-codec.ts, storage.ts   local profile + compressed storage
    media-key.ts        `movie:123` / `tv:123` identity (ids collide across types!)
    store.ts            pub-sub store for domain flow & profile sync
    appearance.ts, theme.ts, fonts.ts   Settings / Theme Studio state & persistence
    card-format.ts      pure formatting helpers for title cards & metadata
    toast.ts            pure pub-sub notification queue (rendered by ToastHost.svelte)
    llm.ts              main-thread wrapper for on-device AI (timeouts, cache, status)
    ai-worker.ts        thin wiring for the Web Worker
    ai-engine.ts        unit-tested decisions: candidates, staging, failures
    ai-policy.ts        SOURCE OF TRUTH for model catalogue, pins, eligibility, output checks
    ai-integrity.ts, sha256.ts   streaming SHA-256 + size verification
    ai-diagnostics.ts   "Test on this device" pure classification & report logic
    ai-settings.ts      AI mode (own storage key)
worker/index.ts         serves dist/ via ASSETS; COOP/COEP; CSP; optional POST /api/recommend
scripts/generate-ai-manifest.mjs
tests/                  Playwright specs + fixtures.ts (mocked TMDB)
tests/deno/             native Deno tests (pure logic; run with `npm run test:deno`)
docs/                   Local-AI policy, Taste Memory, visual redesign spec, design audit,
                        UI-framework evaluation, device/engine test matrix
design.md               portable design system and anti-slop rules
```

When you add, move, or change the purpose of a file listed in the README's Architecture section, update that section in the same change.

## Domain rules that are easy to break

- **Movie/TV id collisions.** TMDB movie and TV ids overlap. Always key ratings, watchlist, caches and imports by `media-key.ts` (`movie:123` / `tv:123`), never by bare id. Test fixtures deliberately reuse ids to catch this.
- **Search is not the quiz engine.** `SearchScreen.svelte` uses TMDB's own similarity/credits data (`getSimilarTitles`, `getPersonBestWork`), not `engine.ts`. Don't route search through the scorer.
- **Never a dead end.** `ensureBatch()` in `ResultsScreen.svelte` escalates (retry ignoring "shown" → later TMDB page → drop Precise floor → labeled repeat). Preserve that fallback chain.
- **Rating debounce** on result cards is ~1.6 s; rated titles leave the scoring pool but recent ones stay visible with stars filled.
- **TMDB rating shows only when TMDB has votes.** Unavailable fields say so rather than guess.
- **Imports:** Letterboxd/IMDb re-import replaces only that provider's earlier import; in-app ratings are never touched. IMDb 1–10 → 0.5–5 stars, original rating/scale/provider preserved; episodes/games/invalid rows skipped and counted.
- **Env vars** `VITE_*` are build-time only, baked into the client bundle. They are Cloudflare **project/build variables**, not Worker secrets. Never commit `.env`.
- **Do not rename the Worker** (`name: "moodsift"` in `wrangler.jsonc`). It is the workers.dev subdomain; renaming creates a new, unconfigured Worker.

## Local storage (don't change keys casually)

| Key | Purpose |
|---|---|
| `cinematch.profile.v2` | `MOODPROFILE\|2\|lz-utf16\|<LZ-String payload>` — ratings, watchlist, avatar |
| `cinematch.profile.v1` | Legacy plain JSON; removed only after v2 is written, read back, decoded, sanitised and identical |
| `cinematch.profile.v2.unreadable` | Unreadable v2 data set aside, never deleted |
| `cinematch.taste-memory:v1` | `{version, paused}` |
| `cinematch-appearance:v1`, `cinematch-looks:v1`, `cinematch-vibe:v1` | Appearance prefs, saved looks, vibe |
| `cinematch-local-ai:v1` | AI mode (independent of appearance) |
| `cinematch-region` | Streaming region override |

(The `cinematch` prefix is historical from the project's earlier name — keep it for compatibility.)

Rules: all profile writes go through `writeProfile()` (one write path; its result drives the "Saved on this device / Session only / Not saved" status). Every load runs the field-by-field sanitiser. Unreadable data is set aside, never overwritten or deleted. Appearance reset must never touch ratings or watchlist. Always access storage via the safe wrappers in `src/lib/storage.ts` (storage can be blocked or full).

## On-device AI rules

Full policy: `docs/Moodsift-Local-AI-Engine-Policy.md`. Key invariants:

- AI **only rewords** supplied rule-based reasons. Any failure, timeout or invalid output keeps the original reasons.
- A model is "ready" only after full init **and** a passing smoke generation. Never shorten loading, init, smoke-check or output-validation steps to appear faster.
- Generation is serial and deterministic. Model downloads happen at runtime and are **never** part of `npm install`.
- Model files go through the same-origin `/models/` relay (`worker/model-proxy.ts`), not directly to Hugging Face. The handler validates the repo/revision allow-list and every redirect hop, relays only GET/HEAD/Range, and streams; Vite dev/preview uses the same handler. Do not widen the allow-list, forward client credentials/query strings, or turn it into an open proxy.
- Pinned HF revisions live in `ai-policy.ts` (source of truth); `ai-manifest.json` must match and is generated from upstream, never hand-edited. Checksum mismatches **fail closed**, discard the cache, and fall through to the next candidate.
- **Transformers.js 4.3.1 discovery requests omit `revision`.** Its `get_pipeline_files` → `get_config` / `get_tokenizer_files` helpers and progress metadata probes request `resolve/main/...` even when `pipeline(..., { revision })` gets a full SHA. `ai-integrity.ts` normalises same-origin requests for the candidate's exact repo to its pinned SHA inside `trackedFetch` (installed as `env.fetch`). Keep that hook, keep the rewrite limited to the exact repo/origin/full SHA, and keep the relay strict — never allow `main`, branches or tags. The real-runtime regression test and vendored bundle are absent from this checkout; `tests/model-proxy.spec.ts` checks that the relay rejects `main`.
- Don't override `wasmPaths` in the worker (a past bug: wrong CDN folder → every WASM load 404'd).
- Multi-threaded WASM only when `self.crossOriginIsolated`; WebGPU only after a real `navigator.gpu.requestAdapter()`.
- Modes never silently switch to cloud AI, and the saved mode is never changed without user action. No AI path receives stored ratings or the profile.
- "Lightweight / data saver" means no model download and no inference at all.

## Worker / security

- `/api/recommend` is **off by default**: the `ai` binding is commented out in `wrangler.jsonc`, the frontend never calls it, and the route returns 503 without `env.AI` and fails closed without the shared `RECOMMEND_LIMITER`. Don't wire the frontend to it. Requests with >40 candidates are rejected, not truncated.
- `Content-Security-Policy: frame-ancestors 'self'` is enforced; the full CSP ships as **Report-Only** until validated in a real browser. Don't promote or tighten it without checking the live console.
- COOP/COEP (`credentialless`) headers are set on all asset responses for the AI worker's fast path. Don't remove them.
- Keep provider errors redacted in Worker responses.

## Testing conventions

- Tests build with a dummy TMDB key and **mock every TMDB response** (`tests/fixtures.ts`: `mockTmdb`, `mockSearchResults`, `openSettings`). Never hit the live API from tests.
- A second build with **no** key covers the "no key → no request, static sample visual" case (port 4322).
- New UI needs: a flow/regression test where behaviour changes, and an axe scan for new Settings sections / card types / design styles / search types.
- Playwright projects: `chromium-desktop`, `chromium-mobile`, `chromium-tablet`, `chromium-small`, `chromium-landscape`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`, `firefox-mobile`. `npm test` runs only the two Chromium projects; use `test:devices`, `test:engines` or `test:matrix` for the rest.
- Input synthesis that needs CDP (`newCDPSession`) is Chromium-only. Skip it explicitly on other engines with a reason; do not let it pass silently. Firefox does not support `isMobile` contexts.
- Native Deno tests live in `tests/deno/` and use `Deno.test` + `jsr:@std/assert`. That directory is excluded from `tsconfig.json`; `deno task test` type-checks it. Add a Deno test for new pure logic (codec, policy, parser, scoring) instead of a browser test that only needs Node.
- All test runners are pinned to at most 3 workers. Do not raise it.
- `APP_VERSION` in `src/lib/app-version.ts` must equal `package.json` `version` (a test fails on drift). Bump both together.
- Visual snapshots are intentionally not committed (`tests/**/*-snapshots/` is gitignored).

## Style

- Match existing patterns before inventing new ones. Small, scoped changes; don't mix a refactor with a feature.
- Comments explain *why* (this codebase has long, useful header comments on files — keep them accurate when behaviour changes).
- User-visible change → add a `CHANGELOG.md` entry (Added / Changed / Fixed, with a short "why"). Keep the "Not in this release" and "Verification" honesty: state what was and wasn't actually run.
- Don't invent data: no fabricated checksums, ratings, or performance claims.

## Known issues / watch-outs (verify before relying on these)

- `src/data/ai-manifest.json` now contains real generated sizes/SHA-256 values for every pinned repo/dtype. Regenerate it with `npm run ai:manifest` whenever a pin or required file changes; `npm run ai:manifest:check` is the release gate. Never invent or hand-edit hashes.
- `/models/` has no explicit Cloudflare edge-cache layer. Successful pinned responses, including `206` Range responses, carry a one-year immutable `Cache-Control` policy; errors are `no-store`. Add an R2/Cache API layer separately if repeat-download cost becomes a problem.
- `run_worker_first` is `true` so the Worker applies COOP/COEP and CSP headers to assets, and so `/models/` cannot be shadowed by a future `dist/models/` file. Do not change it back without re-checking those headers in a real Wrangler run.
- **`@types/node` 26.6.6 and CI Node 26** now match; keep them in step when bumping either.
- Full CSP is still Report-Only (see above).
- Real model downloads/inference and the deployed Worker have not been verified in every environment; confirm in CI and production. The Playwright matrix runs locally against a production build with mocked TMDB, not against the live API.
- **Browser binaries are version-bound.** `@playwright/test` 1.65 uses Chromium 158 / Firefox 159 / WebKit 27.2; after a Playwright bump run `npx playwright install chromium firefox webkit` (or the matching `test:install`) or every project fails at launch, not at an assertion.
- Keep docs in sync: when behaviour changes, update `README.md` (Architecture section included), `PRIVACY.md`, `SECURITY.md` and `CHANGELOG.md` in the same change.

## Working in this repo without a local clone

The maintainer often edits through the GitHub web UI, so at the end of every task provide:

1. **Files added / modified / deleted** — an explicit list of exactly what to upload to or remove from git.
2. Full file contents (or a diff / updated ZIP) for each changed file — no "rest unchanged" elisions.
3. What you ran (`typecheck`, `lint`, `build`, `test`) and the result, plus anything you could not run.
4. Any adjacent bugs you noticed (flag them; fix only if in scope or trivially safe).
