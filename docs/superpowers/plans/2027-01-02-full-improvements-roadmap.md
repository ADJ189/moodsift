# Moodsift Full Improvements Roadmap (Waves 1–8) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Execute all unshipped Moodsift improvements across quiz truthfulness, contract testing, mobile ergonomics, streaming-service filtering, scoped PWA stability, Rust/WASM ABI v6 + WebGPU efficiency, real-dataset Taste benchmarking, global localization, multilingual embedding evaluation, and large-file decomposition — without regressing existing security, privacy, or performance invariants.

**Architecture:** Moodsift remains a Svelte 5 runes + strict TypeScript + Cloudflare Worker (`worker/index.ts`, Workers Static Assets, `run_worker_first: true`) application with zero cookies, zero accounts, and deterministic ranking backed by `crates/moodsift-core` (Rust/WASM) and optional WebGPU embeddings. Every wave lands as an independently testable, shippable slice that respects existing hard gates (`hallmark.test.ts`, COOP/COEP, CSP, SHA-256 AI integrity, and Taste v1 retention until real-dataset evidence clears the promotion gate).

**Tech Stack:** Svelte 5 runes, TypeScript 7.1 (strict, Node 26 strip-only safe), Vite 8.4 (Rolldown/Oxc), `oxlint` 1.100, Cloudflare Workers + Durable Objects, Rust (`wasm32-unknown-unknown`, `crates/moodsift-core`), WebGPU/ONNX Runtime Web (`@huggingface/transformers`), `@inlang/paraglide-js` (Wave 7), Playwright `1.66.1` (`workers: 3`), `node --test` / `bun test`.

**Spec:** User-approved Statement of Intent (Jan 2, 2027) grounded against the Jan 2, 2027 Moodsift improvement report and codebase `HEAD` `73ce8e0`.

## Already Shipped at `73ce8e0` (Do NOT Redo)

- Audit 25 (Taste v3 opt-in prompt + Data Saver/cellular skip): shipped in `src/components/results/ResultsScreen.svelte` & `src/lib/ai-policy.ts`.
- Audit 27 (immutable caching for `/assets/*` and `/wasm/*.wasm`): shipped in `worker/index.ts`.
- Audit 16 partial (`vibe` scoring in Taste v2): `VIBE_GENRE_BOOST` and `vibeBonus = 0.18` shipped in `src/lib/taste/reference-v2.ts` (TMDB discover recall for `vibe` is still open — Wave 1).
- `ENRICH_LIMIT` raised from 8 to `24` (when filters active) / `12` otherwise in `ResultsScreen.svelte`.
- Full-pool evaluator `evaluateFullPoolWith()` shipped in `src/lib/taste/eval.ts` and wired in `scripts/taste-eval.mjs`.
- CI unit-test floor raised from `105` to `195` in `.github/workflows/ci.yml`.
- Cross-tab profile sync + `dismissedKeys` preservation shipped in `8c2622f` (`src/lib/profile.ts`).
- `OmdbQuotaGuard` DO + IPv6 `/64` rate limits + proxy hardening shipped in `ef1b530`.

## Global Constraints

- **Svelte 5 runes, zero React, zero new `any`.** Pure modules under `src/lib/` stay Svelte-free with explicit `.ts` extensions on relative runtime imports (Node 26 strip-only safe).
- **Deterministic ranking.** On-device LLMs only reword rule-based reasons; never reorder titles.
- **Family content bridge never breaks.** `company: 'family'` (and new `young_kids` / `teens` options) fail closed on missing certifications and mature ratings/horror. Never backfill non-verified titles into a family-filtered pool.
- **Dry-pool rule for non-safety filters.** Rank exact matches at the top, then backfill with clearly labeled similar titles and an honest UI note showing where exact matches end.
- **Taste v1 retention gate.** Keep `RecommendationEngine` (`src/lib/engine.ts`) until `docs/Taste-Engine-Benchmark.md` demonstrates Taste v2 beats v1 on a **real-world** rating dataset (MovieLens 100K/1M via `links.csv` and/or personal Letterboxd/IMDb CSV), never synthetic personas alone.
- **Locked presentation decisions.** Keep `instrument-serif` italic accent in `src/main.ts`; do **not** split CSS by screen; keep `src/styles/touch.css` as the final stylesheet import (`tests/unit/hallmark.test.ts`). Keep `APP_VERSION` synced with `package.json`.
- **Security & isolation invariants.** Preserve `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless`, enforced CSP + boot-script hash, strict Worker proxy allowlists, and `moodsift-ai-integrity-v1` SHA-256 verification.
- **Service Worker boundary.** Bypass `/api/*`, `/models/*`, and `/wasm/*` unconditionally so Range requests, COOP/COEP, live proxies, and AI integrity receipts are never intercepted.
- **Privacy & storage transparency.** Document every new `localStorage` / IndexedDB / Cache Storage key in `PRIVACY.md` and `AGENTS.md` in the same change.
- **Verification baseline per wave:** `bun run typecheck`, `bun run lint` (0 errors, 0 warnings), `bun run build`, `npm run test:unit`, `bun test tests/unit`, `npm run test:logic`, `npm test` (plus `npm run test:rust` for Wave 5 and `npm run test:engines` when touching UI/SW/Workers).

## Review Focus

1. **Movie/TV ID collisions in new streaming/i18n/MovieLens caches** — Provider IDs, localized title overrides, MovieLens links, and offline watchlist snapshots must always key by `movie:123` / `tv:123` via `src/lib/media-key.ts`.
2. **Family-safe TV shows lacking TMDB certifications** — TMDB `/discover/tv` has no certification param and many shows omit `content_ratings`; failing closed can yield thin TV results, so the UI must state how many unrated TV shows were hidden instead of silently loosening safety or pretending none exist.
3. **Localized TMDB plots poisoning English-only `bge-small-en-v1.5` embeddings** — If TMDB fetches non-English titles/overviews while `bge-small-en-v1.5` is active, embedding vectors degrade and corrupt IndexedDB cache entries unless embeddings keep English source text (or cache keys include the text language).
4. **Cloudflare Workers Static Assets 25 MiB per-file limit & AI Range requests** — Evaluating `multilingual-e5-small` must verify that neither the quantized ONNX weights nor the ~17 MB XLM-R tokenizer break asset limits, `/models/` streaming Range handling, or mobile RAM/Data Saver budgets.
5. **Service Worker stale chunks & update deadlock** — Caching hashed assets must not break the one-time chunk-reload recovery in `src/App.svelte`, must skip all `/api/*`, `/models/*`, `/wasm/*` routes, and must cleanly activate updates without trapping users on broken assets.

---

## File Map (Key Additions & Modifications)

- **Wave 1 (Quiz Truthfulness & Cleanup):** `src/lib/types.ts`, `src/data/quiz-questions.ts`, `src/components/quiz/QuizScreen.svelte`, `src/lib/tmdb.ts`, `src/lib/engine.ts`, `src/lib/taste/reference-v2.ts`, `src/components/results/ResultsScreen.svelte`, `public/logo-transparent.png` (delete), `AGENTS.md`.
- **Wave 2 (Contract & Filter Tests):** `tests/unit/quiz-filter-contracts.test.ts` (new), `tests/unit/worker-proxies.test.ts`.
- **Wave 3 (Mobile Quiz, Expanded Options & Persistence):** `src/styles/quiz.css`, `src/styles/liquid-glass.css`, `worker/tmdb-proxy.ts`, `src/data/quiz-questions.ts`, `src/lib/types.ts`, `src/lib/tmdb.ts`, `src/lib/quiz-storage.ts` (new), `tests/fixtures.ts`, `tests/flows.spec.ts`.
- **Wave 4 (Streaming Filter, Web Share & Scoped PWA):** `worker/tmdb-proxy.ts`, `src/lib/streaming-services.ts` (new), `src/components/results/ResultsScreen.svelte`, `src/components/modals/TitleDetailModal.svelte`, `src/lib/share.ts` (new), `public/manifest.webmanifest` (new), `public/sw.js` (new), `index.html`, `src/main.ts`, `src/lib/pwa.ts` (new).
- **Wave 5 (Rust/WASM ABI v6 & Off-Main-Thread Ranking):** `crates/moodsift-core/src/lib.rs`, `crates/moodsift-core/src/rank.rs`, `crates/moodsift-core/src/v2.rs` (new), `src/lib/wasm/verifiedWasm.ts`, `src/lib/wasm/coreBridge.ts`, `src/lib/wasm/engine-worker.ts`, `src/lib/taste/reference-v2.ts`, `src/lib/taste/features.ts`, `src/lib/taste/shadow.ts`, `src/components/results/ResultsScreen.svelte`.
- **Wave 6 (Real-Dataset Benchmark & v1 Gate):** `scripts/prepare-movielens-eval.mjs` (new), `scripts/taste-eval.mjs`, `docs/Taste-Engine-Benchmark.md` (update), `tests/unit/taste-eval-harness.test.ts`.
- **Wave 7 (Global i18n & Multilingual Model Evaluation):** `src/lib/i18n/locale.ts` (new), `messages/*.json` (new, Paraglide JS), `vite.config.ts`, `src/lib/tmdb.ts`, `src/lib/taste/embedding-cache.ts`, `src/lib/taste/v3-client.ts`, `worker/model-proxy.ts`, `scripts/eval-multilingual-models.mjs` (new), `docs/Multilingual-Embedding-Eval.md` (new).
- **Wave 8 (Large-File Splits & Final Hardening):** `src/styles/episodes/*` (split from `episodes.css`), `src/lib/tmdb/*` (split with `src/lib/tmdb.ts` barrel), `src/lib/profile/*` (split with `src/lib/profile.ts` barrel), `src/components/results/*` (extract subcomponents/controller from `ResultsScreen.svelte`).

---

## Wave 1: Quiz Truthfulness, Family Bridge, Dry-Pool Backfill & Quick Cleanup

**Goal:** Ensure every existing quiz answer accurately affects TMDB recall and/or ranking, never breaks family safety, cleanly backfills non-safety dry pools with similar picks, and clears stale repo debt.

### Task 1.1: Wire `Skip`, `Surprise me`, updated `Era` ranges, and `company: 'family'` safety bridge

**Files:**
- Modify: `src/lib/types.ts` (extend `Era` & `Mood` optional sentinel `'any' | 'surprise'` while keeping backwards compatibility)
- Modify: `src/data/quiz-questions.ts`
- Modify: `src/components/quiz/QuizScreen.svelte`
- Modify: `src/components/results/ResultsScreen.svelte`
- Test: `tests/unit/quiz-truthfulness.test.ts` (new)

**Interfaces:**
- Produces: `QuizAnswers` supporting `undefined` (skipped) and `mood: 'surprise'`, `Era` supporting `'recent_3y' | 'recent' | 'mid' | 'classic_70s' | 'pre_1970' | 'any'` (keeping `'classic' | 'mid' | 'recent' | 'any'` valid for stored data/tests).

- [ ] **Step 1: Write failing unit tests in `tests/unit/quiz-truthfulness.test.ts`**
  Assert:
  - Skipping a question leaves `answers[id]` undefined and never throws in `RecommendationEngine.processQuiz()` or `rankCandidatesV2()`.
  - `company: 'family'` returns `shouldAutoEnableFamilySafe(answers) === true`.
  - `mood: 'surprise'` omits `with_genres` in `discoverCandidates()` params.
  - `era: 'recent'` maps to a bounded recent date range (and `'recent_3y'` computes `currentYear - 2` through today).
- [ ] **Step 2: Run `npm run test:unit` (verify FAIL on missing helpers/mappings).**
- [ ] **Step 3: Implement minimal changes**
  - Add a Skip button (`data-quiz-skip`) in `QuizScreen.svelte` (clears current field & advances, works with reduced motion and keyboard).
  - Append `{ label: 'Surprise me', value: 'surprise', icon: '🎲' }` to the end of `mood` options in `quiz-questions.ts` (never insert before existing options).
  - Export `shouldAutoEnableFamilySafe(answers: QuizAnswers): boolean` in `src/lib/content-filters.ts` and use it to initialize `familySafeFilter` in `ResultsScreen.svelte` (`workspaceState.activeSpace.familySafeOnly || shouldAutoEnableFamilySafe(quizAnswers)`).
  - When `familySafeFilter` hides unrated TV titles, compute and display `hiddenUnratedCount` in `ResultsScreen.svelte` ("X TV titles without age ratings were hidden to stay family-safe").
- [ ] **Step 4: Run `npm run test:unit` & `bun run typecheck` (verify PASS).**
- [ ] **Step 5: Commit `feat(quiz): add Skip, Surprise me, and family-safe auto-enforcement`.**

### Task 1.2: Make `vibe` & `subtitles` drive TMDB recall + dry-pool similar-titles backfill

**Files:**
- Modify: `src/lib/tmdb.ts` (`discoverCandidates`, `discoverMultiSourceCandidates`, `inferVibe`, `ERA_RANGES`)
- Modify: `src/components/results/ResultsScreen.svelte` (`ensureBatch`)
- Test: `tests/unit/quiz-truthfulness.test.ts`

**Interfaces:**
- Produces: `VIBE_KEYWORD_MAP: Readonly<Record<Vibe, { movie: readonly string[]; tv: readonly string[] }>>` (verified numeric TMDB keyword IDs) and `DiscoverBatchResult = { items: CatalogItem[]; exactCount: number; backfillReason: string | null }`.

- [ ] **Step 1: Write failing tests**
  - `discoverCandidates({ vibe: 'dark' })` issues either a primary or additive recall request using verified `with_keywords` without returning empty when the strict query returns 0 items.
  - `discoverCandidates({ language: 'subtitles' })` requests non-English candidates (via an additive recall lane) rather than ignoring `'subtitles'`.
  - Dry-pool helper `mergeExactAndSimilarBackfill(exact, similar, { familySafeOnly })` places exact matches first, appends deduplicated similar items tagged `isBackfill: true`, **and strictly excludes non-family-safe items whenever `familySafeOnly === true`**.
- [ ] **Step 2: Run test to verify FAIL.**
- [ ] **Step 3: Implement additive `vibe`/`subtitles` recall in `src/lib/tmdb.ts` and labeled backfill section/divider in `ResultsScreen.svelte`.** Never relax `company: 'family'` / `familySafeOnly` during backfill.
- [ ] **Step 4: Run `npm run test:unit` and `npm test` (verify PASS).**
- [ ] **Step 5: Commit `feat(discovery): wire vibe/subtitles recall and safe dry-pool backfill`.**

### Task 1.3: Quick repo cleanup (`logo-transparent.png` + stale `AGENTS.md` counts)

**Files:**
- Delete: `public/logo-transparent.png` (keep master in `assets/brand/`)
- Modify: `AGENTS.md` (update CI floor `105` → `195`, update unit test file/count summary)

- [ ] **Step 1: Verify zero runtime/test references** via `git grep logo-transparent`.
- [ ] **Step 2: Remove `public/logo-transparent.png` and update `AGENTS.md`.**
- [ ] **Step 3: Run `bun test tests/unit` and `bun run build` (verify PASS).**
- [ ] **Step 4: Commit `chore: remove unreferenced logo-transparent.png and sync AGENTS.md counts`.**

---

## Wave 2: Quiz Filter-Effect & TMDB Request Contract Tests

**Goal:** Guarantee no quiz option or search facet can silently become a no-op again before adding more options or refactoring large files.

### Task 2.1: Parametrized quiz option effectiveness & Worker allowlist contract suite

**Files:**
- Create: `tests/unit/quiz-filter-contracts.test.ts`
- Modify: `tests/unit/worker-proxies.test.ts`

- [ ] **Step 1: Write `tests/unit/quiz-filter-contracts.test.ts` covering:**
  - Every `QuizQuestion` option in `QUIZ_QUESTIONS` produces either a distinct `discoverCandidates` request URL/param delta OR a measurable score delta in `RecommendationEngine` and `rankCandidatesV2` compared to skipping that question.
  - Every query param emitted by `discoverCandidates`, `discoverByFacets`, and `getTitleEnrichment` is present in `ALLOWED_QUERY_PARAMS` exported from `worker/tmdb-proxy.ts` (export `ALLOWED_QUERY_PARAMS` and `ALLOWED_ROUTE_PATTERNS` if not yet exported — read-only).
  - Every TMDB route path emitted by `src/lib/tmdb.ts` matches `ALLOWED_ROUTE_PATTERNS`.
  - Movie vs. TV genre ID separation: `mood: 'horror'` sends `with_genres=27` for movie and `with_keywords=315058` for TV (never `with_genres=27` on `/discover/tv`).
  - Family safety contract: unrated TV shows, `R`, `NC-17`, `TV-MA`, and `horror` never pass `isFamilySafe()`, even during dry-pool backfill.
- [ ] **Step 2: Run `npm run test:unit` & `bun test tests/unit` (verify all assertions pass).**
- [ ] **Step 3: Commit `test: add parametrized quiz-option and TMDB proxy contract suite`.**

---

## Wave 3: Mobile 2-Column Quiz, Landscape Clearance & Expanded Global Options

**Goal:** Make the quiz ergonomic on small portrait & landscape phones, then expand every question with verified TMDB mappings and many major regional languages.

### Task 3.1: Compact 2-column phone grid & sideways (`844×390`) dock clearance

**Files:**
- Modify: `src/styles/quiz.css`
- Modify: `src/styles/liquid-glass.css`
- Test: `tests/quiz-layout.spec.ts` (new Playwright check for `320×568`, `375×667`, `390×844`, `844×390`)

- [ ] **Step 1: Write failing Playwright test `tests/quiz-layout.spec.ts`** asserting:
  - On `320×568`, `375×667`, and `390×844`, `.quiz-options` renders 2 columns and at least 8 options are visible without vertical scrolling on Q1.
  - On `844×390`, the first row of `.quiz-option` buttons is NOT covered by `.mobile-glass-dock` (check bounding-box intersection).
  - All options meet touch-target floor (`>= 44px` height on coarse pointers; keep `touch.css` last).
- [ ] **Step 2: Run test (`npx playwright test tests/quiz-layout.spec.ts --project=chromium-mobile`) and verify FAIL.**
- [ ] **Step 3: Update `src/styles/quiz.css`** (2-column grid for narrow phones, compact padding/gap, hide verbose subtitle at very short viewports, clean label wrapping) and add `@media (max-width: 860px) and (max-height: 460px)` clearance rules so `.quiz` aligns from top with dock padding instead of vertically centering underneath the dock.
- [ ] **Step 4: Re-run `tests/quiz-layout.spec.ts` on Chromium & WebKit mobile (verify PASS).**
- [ ] **Step 5: Commit `feat(ui): compact two-column mobile quiz and landscape dock clearance`.**

### Task 3.2: Allowlist `with_type` & expand quiz options + major regional languages

**Files:**
- Modify: `worker/tmdb-proxy.ts` (allowlist `with_type`, validate `'0'..'6'`)
- Modify: `src/lib/types.ts`
- Modify: `src/data/quiz-questions.ts` (**append** new options after existing ones so `tests/fixtures.ts` remains green; cap visible initial options at 6–8 with a `"More"` expander for large lists like Languages)
- Modify: `src/lib/tmdb.ts` (verified movie+TV genre IDs and keyword IDs; `with_type=2` for Miniseries; `with_original_language` for regional languages)
- Modify: `src/lib/content-filters.ts` (certification tiers: `young_kids` ≤ G/TV-Y/TV-G, `teens` ≤ PG-13/TV-14, `family` ≤ PG/TV-PG + no horror, `parents` = exclude NC-17/TV-MA/sexually explicit keywords)
- Test: `tests/unit/quiz-filter-contracts.test.ts` (automatically validates every new option!)

**Languages to add (with ISO 639-1 `with_original_language`):**
`en` (English), `hi` (Hindi), `es` (Spanish), `ko` (Korean), `ja` (Japanese), `fr` (French), `pt` (Portuguese), `de` (German), `it` (Italian), `ar` (Arabic), `ta` (Tamil), `te` (Telugu), `ml` (Malayalam), `bn` (Bengali), `zh` (Mandarin), `tr` (Turkish), `ru` (Russian), `th` (Thai), `id` (Indonesian), `pl` (Polish), plus `subtitles` (non-English) and `any_lang` (no preference).

- [ ] **Step 1: Add failing tests** in `tests/unit/quiz-filter-contracts.test.ts` and `tests/unit/worker-proxies.test.ts` for `with_type`, Miniseries, Romance TV keyword/genre mapping, Fantasy split from Sci-Fi, Crime & mystery, True stories, Stand-up, Superhero, Reality (TV genre `10764`), age-rating tiers, and every regional language ISO code.
- [ ] **Step 2: Run `npm run test:unit` (verify FAIL).**
- [ ] **Step 3: Implement options + TMDB mappings + `"More"` toggle in `QuizScreen.svelte`** (keep existing options at index 0..N-1). Hide contradictory options via `filterOptions` (e.g., hide `Miniseries` when `mood` contradicts TV-only formats, hide `Reality` when `format === 'movie'`).
- [ ] **Step 4: Run `npm run test:unit`, `bun run typecheck`, `bun run lint`, and `npm test` (verify PASS).**
- [ ] **Step 5: Commit `feat(quiz): expand options, miniseries relay param, and global language picks`.**

### Task 3.3: Persist & reuse last quiz answers

**Files:**
- Create: `src/lib/quiz-storage.ts` (key: `cinematch-last-quiz:v1` via `src/lib/storage.ts`, validated strictly on read)
- Modify: `src/components/quiz/QuizScreen.svelte` (pre-populate or offer `"Use last answers"` chip when stored)
- Modify: `src/components/landing/LandingScreen.svelte` (optional quick `"Repeat last quiz"` action)
- Modify: `PRIVACY.md`, `AGENTS.md` (document `cinematch-last-quiz:v1`)
- Test: `tests/unit/quiz-storage.test.ts` (new)

- [ ] **Step 1: Write unit tests for validation, corrupt JSON fallback, and clear/reset behavior.**
- [ ] **Step 2: Implement `src/lib/quiz-storage.ts` and wire UI.**
- [ ] **Step 3: Verify tests + `typecheck` + `lint`.**
- [ ] **Step 4: Commit `feat(quiz): remember and reuse last quiz answers locally`.**

---

## Wave 4: Streaming-Service Filter, Web Share & Scoped PWA

**Goal:** Ship the highest-value user-facing features while strictly protecting COOP/COEP, Range requests, CSP, and AI integrity.

### Task 4.1: "Only on my streaming services" (`watch/providers` list + `flatrate` filter)

**Files:**
- Modify: `worker/tmdb-proxy.ts` (add route pattern `/^\/watch\/providers\/(?:movie|tv)$/` and query param `with_watch_monetization_types`, restricted to `flatrate|free|ads|rent|buy`)
- Create: `src/lib/streaming-services.ts` (storage key: `cinematch-streaming-services:v1` keyed by region code -> provider IDs; calls `/watch/providers/{movie|tv}?watch_region=<region>`)
- Modify: `src/lib/tmdb.ts` (`discoverCandidates` accepts `providerIds?: number[]` and emits `with_watch_providers=a|b`, `watch_region=<region>`, `with_watch_monetization_types=flatrate`)
- Modify: `src/components/results/ResultsScreen.svelte` (quick chip `"On my services"` + lightweight picker popover)
- Modify: `src/components/settings/SettingsSectionView.svelte` (manage saved services next to Region)
- Modify: `PRIVACY.md`, `AGENTS.md`
- Test: `tests/unit/streaming-services.test.ts` (new), `tests/unit/worker-proxies.test.ts`

- [ ] **Step 1: Write failing tests** for Worker allowlist (`/watch/providers/movie`, `/watch/providers/tv`, `with_watch_monetization_types`), per-region persistence, and `discoverCandidates` emitting pipe-joined IDs with `flatrate` + `watch_region`.
- [ ] **Step 2: Implement Worker allowlist + `streaming-services.ts` + UI picker.** If the filtered pool runs dry, apply Wave 1's backfill policy showing exact streaming matches first, then similar titles labeled *"Not verified on your selected services"*.
- [ ] **Step 3: Verify `npm run test:unit`, `bun run typecheck`, `bun run build`, and Playwright.**
- [ ] **Step 4: Commit `feat(streaming): add region-aware streaming service filter`.**

### Task 4.2: Web Share sheet (`navigator.share` + clipboard fallback)

**Files:**
- Create: `src/lib/share.ts` (builds clean share text + deep link using composite media keys; tries `navigator.share`, falls back to `navigator.clipboard.writeText` with toast feedback)
- Modify: `src/components/modals/TitleDetailModal.svelte`
- Modify: `src/components/shell/ProfilePopover.svelte` (share watchlist summary)
- Test: `tests/unit/share.test.ts` (new)

- [ ] **Step 1: Write unit tests for `buildTitleSharePayload()`, `buildWatchlistSharePayload()`, abort handling (`AbortError` silently ignored), and clipboard fallback.**
- [ ] **Step 2: Implement `src/lib/share.ts` and wire buttons (min 44px touch target).**
- [ ] **Step 3: Run tests & commit `feat(share): add Web Share sheet with clipboard fallback`.**

### Task 4.3: Stability-first scoped PWA (`manifest.webmanifest` + COOP/COEP-safe `sw.js`)

**Files:**
- Create: `public/manifest.webmanifest` (icons from existing `logo-96.png` / `apple-touch-icon.png` / `logo.png` — add `192x192` & `512x512` PNGs generated cleanly)
- Create: `public/sw.js` (versioned cache `moodsift-shell-v<APP_VERSION>`, **strict early-return bypass** for `/api/*`, `/models/*`, `/wasm/*`, non-GET, cross-origin, and `Range` requests)
- Create: `src/lib/pwa.ts` (registers SW only in production HTTPS/localhost, surfaces non-blocking `"Update ready — reload"` toast, never auto-reloads mid-quiz)
- Modify: `index.html` (`<link rel="manifest" href="/manifest.webmanifest">`), `src/main.ts`, `worker/index.ts` (serve `/sw.js` with `Cache-Control: no-store` and isolation headers!)
- Test: `tests/unit/pwa-sw.test.ts` (new — verifies bypass rules, cache-version cleanup, zero interception of `/api/*`, `/models/*`, `/wasm/*`), `tests/pwa.spec.ts` (new Playwright offline watchlist test)

- [ ] **Step 1: Write failing unit test verifying `sw.js` never intercepts `/api/*`, `/models/*`, `/wasm/*`, Range requests, or non-GET requests.**
- [ ] **Step 2: Add `public/manifest.webmanifest`, `public/sw.js`, `src/lib/pwa.ts`, and `Cache-Control: no-store` for `/sw.js` in `worker/index.ts`.**
- [ ] **Step 3: Verify `tests/unit/pwa-sw.test.ts`, `tests/unit/hallmark.test.ts` (CSP hash still matches!), `tests/pwa.spec.ts`, and `npm run test:engines`.**
- [ ] **Step 4: Commit `feat(pwa): add installable manifest and strictly scoped offline shell SW`.**

---

## Wave 5: Rust/WASM ABI v6, WebGPU Efficiency & Ranking Signal Upgrades

**Goal:** Push Taste v2 scoring signals further (keywords + separate director/actor weights + quality-sorted recall) and move the heavy scoring + holdout loop off the main thread using `crates/moodsift-core` (Rust/WASM ABI v6) while keeping WebGPU embeddings fast and clean.

### Task 5.1: Extend `crates/moodsift-core` to ABI v6 for full batch Taste v2 scoring + holdout eval

**Files:**
- Create: `crates/moodsift-core/src/v2.rs` (keyword Jaccard/cosine dot product, separate director vs. actor weights, decade/runtime/popularity terms, deterministic tie-break sort)
- Modify: `crates/moodsift-core/src/lib.rs` (bump `moodsift_abi_version()` to `6`, export `moodsift_score_v2_batch` & `moodsift_holdout_metrics` with `MAX_ALLOC_BYTES` / `MAX_BATCH_ITEMS` guards)
- Modify: `src/lib/wasm/verifiedWasm.ts`, `src/lib/wasm/coreBridge.ts`, `src/lib/wasm/engine-worker.ts` (handle `score_v2_batch` + `holdout_eval` messages; preserve 60 s idle worker unload & `defaultResourceGuard`)
- Regenerate: `public/wasm/moodsift_core.wasm` and checksums via `npm run build:wasm`
- Test: `crates/moodsift-core` Rust tests + `tests/unit/taste-v2.test.ts` (TS/WASM parity within `1e-9`)

- [ ] **Step 1: Add Rust unit tests & failing TS parity tests** covering director weight > actor weight, keyword overlap boosting, `NaN`/empty guards, and deterministic tie-breaking.
- [ ] **Step 2: Implement `v2.rs`, wire ABI v6 exports, run `npm run build:wasm && npm run test:rust`.**
- [ ] **Step 3: Wire `coreBridge.ts` + `engine-worker.ts` fallback parity; verify `node --test tests/unit/taste-v2.test.ts`.**
- [ ] **Step 4: Commit `feat(wasm): upgrade moodsift-core to ABI v6 with keyword and role-weighted scoring`.**

### Task 5.2: Quality-sorted Stage-1 recall & off-main-thread `runShadowComparison()`

**Files:**
- Modify: `src/lib/tmdb.ts` (`discoverMultiSourceCandidates`: add a `sort_by: 'vote_average.desc'` + higher `vote_count.gte` recall lane alongside `popularity.desc`, plus vary seed titles across refreshes)
- Modify: `src/lib/taste/features.ts` & `src/lib/taste/reference-v2.ts` (activate `decadeNorm`, `runtimeNorm`, `popularityNorm` behind tunable weights tested in Wave 6, or flag dead fields for removal)
- Modify: `src/lib/taste/shadow.ts` (add async `runShadowComparisonAsync()` dispatching batch scoring/holdout via `engine-worker.ts` with pure-TS fallback)
- Modify: `src/components/results/ResultsScreen.svelte` (call `runShadowComparisonAsync()` instead of blocking main thread; guard stale draw tokens)
- Test: `tests/unit/taste-v2.test.ts`, `tests/unit/perf-budgets.test.ts`

- [ ] **Step 1: Write failing tests** for quality-sorted recall lane dedupe, separate director vs. actor weighting, and stale-token cancellation on async shadow comparison.
- [ ] **Step 2: Implement recall lane, TS reference parity, and async worker bridge.**
- [ ] **Step 3: Verify `typecheck`, `lint`, `test:unit`, `test:rust`, and `npm test`.**
- [ ] **Step 4: Commit `perf(taste): add quality recall lane and move shadow ranking to worker`.**

---

## Wave 6: Real-Dataset Taste Benchmark Report & v1 Retention Gate

**Goal:** Solve the "no real user rating pool" problem reproducibly using public real-world ratings (MovieLens mapped to TMDB IDs via `links.csv`) plus optional personal CSV exports, produce `docs/Taste-Engine-Benchmark.md`, and formally decide whether to keep or retire Taste v1.

### Task 6.1: Offline MovieLens → TMDB dataset adapter & benchmark report

**Files:**
- Create: `scripts/prepare-movielens-eval.mjs` (converts locally downloaded MovieLens `ratings.csv` + `links.csv` + TMDB metadata JSON into the exact catalog/ratings JSON expected by `scripts/taste-eval.mjs --mode=dataset`, filtering users with ≥ 30 ratings; zero runtime app code or network tracking)
- Modify: `scripts/taste-eval.mjs` (ensure `v2-abi6` runner with keywords + separate director/actor weights is compared head-to-head against `v1-fixed`, `v2-prev`, and `v3-adaptive-z` using full-pool `NDCG@10/24`, `P@10`, `R@10`, pairwise accuracy, ILD, and latency)
- Update: `docs/Taste-Engine-Benchmark.md` (strictly separate `[SYNTHETIC]` vs. `[REAL: MovieLens]` sections, record exact dataset version/SHA, bootstrap 95% CIs, and **explicit Taste v1 keep/retire decision**)
- Test: `tests/unit/taste-eval-harness.test.ts`

- [ ] **Step 1: Add unit test using a tiny synthetic MovieLens-format fixture verifying `prepare-movielens-eval.mjs` preserves composite `movie:<tmdbId>` keys, timestamps, and half-star precision.**
- [ ] **Step 2: Implement `scripts/prepare-movielens-eval.mjs` and add ablation runners in `scripts/taste-eval.mjs` (testing `decadeNorm`, `runtimeNorm`, `popularityNorm`, keywords, director vs. actor weights, and quality-recall lift).**
- [ ] **Step 3: Run `npm run taste:eval` + MovieLens dataset run (if user downloads MovieLens locally) or personal Letterboxd/IMDb CSV; publish findings to `docs/Taste-Engine-Benchmark.md`.**
- [ ] **Step 4: Gate check:** Do **not** remove `src/lib/engine.ts` unless real-dataset `v2` strictly beats `v1` on `NDCG@10` with non-negative `P@10` and CI doesn't contradict. Record decision explicitly and commit `docs(taste): add real-dataset v1 vs v2 vs v3 benchmark report`.

---

## Wave 7: Global Localization & Multilingual Embedding Bundle Evaluation

**Goal:** Enable users across most regions to read titles, plots, and UI in their own language without breaking English-only AI embeddings or CSV imports — and rigorously evaluate whether bundling/relaying a multilingual embedding model has more pros than cons.

### Task 7.1: TMDB `language` param with English-locked embeddings & CSV imports

**Files:**
- Create: `src/lib/i18n/locale.ts` (storage key: `cinematch-locale:v1`, auto-detect from `navigator.languages`, supports `en-US`, `hi-IN`, `es-ES`, `fr-FR`, `pt-BR`, `de-DE`, `it-IT`, `ja-JP`, `ko-KR`, `zh-CN`, `ar-SA`, `ta-IN`, `te-IN`, `bn-BD`, `ml-IN`, `tr-TR`, `ru-RU`, `id-ID`, `th-TH`, `pl-PL`, plus RTL flag helper `isRtlLocale()`)
- Modify: `src/lib/tmdb.ts` (pass `language` on user-facing title/overview/episode fetches; keep **explicit `language: 'en-US'` override** option for `findCatalogItem()` CSV matching and `getEnglishEmbeddingSource()`)
- Modify: `src/lib/taste/embedding-cache.ts` (include text language tag in `fingerprintEmbeddingText` so localized and English vectors never collide)
- Modify: `src/lib/taste/v3-client.ts` (always pass English overview/title to `bge-small-en-v1.5` unless Wave 7.3 enables a verified multilingual model)
- Test: `tests/unit/locale-and-i18n.test.ts` (new)

- [ ] **Step 1: Write failing tests** proving: TMDB display calls send user locale, CSV import matching stays on `en-US`, and `embedding-cache.ts` keeps locale tags isolated.
- [ ] **Step 2: Implement `src/lib/i18n/locale.ts`, wire Settings locale selector, update `document.documentElement.lang` and `dir` (`rtl` for Arabic).**
- [ ] **Step 3: Verify `typecheck`, `lint`, `test:unit`, and `PRIVACY.md` / `AGENTS.md` key updates.**
- [ ] **Step 4: Commit `feat(i18n): add TMDB localized titles/plots with English-locked embeddings`.**

### Task 7.2: Paraglide JS UI translation architecture (major regional languages)

**Files:**
- Modify: `package.json`, `vite.config.ts` (add `@inlang/paraglide-js` plugin — tree-shaken per active locale, zero runtime bloat for unused languages)
- Create: `project.inlang/settings.json`, `messages/en.json` (canonical source strings extracted from Quiz, Results, Search, Settings, Modals, Errors), then wave-in translations for `hi`, `es`, `fr`, `pt`, `de`, `ja`, `ko`, `zh`, `ar`, `ta`, `te`, `tr`, `ru`, `id`
- Test: `tests/unit/i18n-parity.test.ts` (verifies zero missing keys, placeholder parity, and RTL smoke check in Playwright)

- [ ] **Step 1: Install `@inlang/paraglide-js` (update both `package-lock.json` and `bun.lock` for `hallmark.test.ts` parity!).**
- [ ] **Step 2: Extract English UI strings into `messages/en.json` and migrate components screen-by-screen (Quiz → Results → Search → Shell → Modals → Settings).** Keep `APP_VERSION` and TMDB attribution exact text intact in Settings → About (`hallmark.test.ts`).
- [ ] **Step 3: Add initial major regional message packs (`hi`, `es`, `fr`, `pt`, `de`, `ja`, `ko`, `zh`, `ar`, plus Indic/regional packs) with automatic English fallback for any missing key.**
- [ ] **Step 4: Verify `bun run build`, bundle size check (confirm unused locales are NOT shipped in main chunk), `npm test`, and RTL visual layout check for `ar`.**
- [ ] **Step 5: Commit `feat(i18n): integrate Paraglide JS across major regional languages`.**

### Task 7.3: Spike — Multilingual Embedding Model Bundling & Feasibility Evaluation

**Files:**
- Create: `scripts/eval-multilingual-models.mjs` (offline metadata/size/benchmark comparison harness)
- Create: `docs/Multilingual-Embedding-Eval.md` (concrete Go / No-Go report)

**Evaluate candidate models:**
1. `Xenova/bge-small-en-v1.5` (current baseline: 34 MB q8, 384-d, English-only, MIT)
2. `Xenova/multilingual-e5-small` (384-d, 100 languages, check exact ONNX q8/q4 weight MB + ~17 MB XLM-R tokenizer MB, license)
3. `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (384-d, 50+ languages, check ONNX q8/q4 MB + tokenizer MB, license)
4. `sentence-transformers` / `BAAI/bge-m3` or newer compact multilingual ONNX models if under 120 MB quantized.

**Mandatory checks in `docs/Multilingual-Embedding-Eval.md`:**
- [ ] **Exact artifact sizes** (weights + tokenizer + config) vs. **Cloudflare Workers Static Assets 25 MiB per-file limit** (confirm bundling directly inside `dist/` is impossible for >25 MiB single files without splitting/R2/relaying through `worker/model-proxy.ts`).
- [ ] **Download & cache cost** on mobile 4G/Data Saver + IndexedDB vector size (384-d vs 768-d/1024-d per 1,000 titles).
- [ ] **Memory/latency** on WebGPU (`shader-f16`) vs. WASM (multi-threaded COOP/COEP) across Blink/WebKit/Gecko profiles.
- [ ] **Cross-lingual retrieval quality** test on a curated bilingual movie/TV overview fixture (e.g., English query vs. Hindi/Spanish/Japanese/Arabic/Korean TMDB plot synopses).
- [ ] **Licensing & SHA-256 manifest impact** (`src/data/ai-manifest.json` + `worker/model-proxy.ts` allowlist).
- [ ] **Decision matrix:** Choose one of: **(A)** Keep English-locked `bge-small-en-v1.5` + English TMDB plot fetch (default zero bloat), **(B)** Add opt-in `/models/`-relayed multilingual model strictly for non-English locales when user opts in & not on Data Saver, or **(C)** Replace default (only if total size + quality + latency strictly beat baseline).
- [ ] **Commit `docs(ai): publish multilingual embedding bundling & feasibility evaluation`.**

---

## Wave 8: Safe Decomposition of Oversized Files & Release Hardening

**Goal:** Improve long-term maintainability by splitting the four largest files cleanly behind Wave 2–7's test coverage, then run the full release verification matrix.

### Task 8.1: Split the 4 oversized files (preserve public exports & CSS cascade)

- [ ] **`src/styles/episodes.css` (1,982 lines)** → split into `src/styles/episodes/{shell,heatmap,graph,modals}.css` imported in exact order in `src/main.ts` **before** `src/styles/touch.css`.
- [ ] **`src/lib/tmdb.ts` (1,509 lines)** → split into `src/lib/tmdb/{client,genres,discover,search,details,providers,episodes}.ts` with `src/lib/tmdb.ts` re-exporting all existing public APIs (zero caller churn, explicit `.ts` extensions).
- [ ] **`src/lib/profile.ts` (1,260 lines)** → split into `src/lib/profile/{types,storage,ratings,watchlist,sync,merge}.ts` with `src/lib/profile.ts` barrel preserving cross-tab sync invariants (`8c2622f`).
- [ ] **`src/components/results/ResultsScreen.svelte` (1,297 lines)** → extract `ResultsToolbar.svelte`, `FeaturedPick.svelte`, `ResultsStatusBanners.svelte`, and pure controller helper `src/lib/results-controller.ts`.
- [ ] Verify every file has a single clear responsibility, < 500 lines where natural, and **0 behavior changes**.

### Task 8.2: Final Verification & Docs Sync

- [ ] Update `README.md`, `AGENTS.md`, `PRIVACY.md`, `CREDITS.md`, and `CHANGELOG.md` for all added modules, storage keys, languages, Worker routes, and PWA/WASM updates.
- [ ] Run full verification gate:
  - `bun run typecheck`
  - `bun run lint` (0 warnings, 0 errors)
  - `bun run build`
  - `npm run test:unit` and `bun test tests/unit` (matching counts)
  - `npm run test:rust`
  - `npm run test:logic`
  - `npm test` and `npm run test:engines`
  - `npm run ai:manifest:check` and `npm run ai:runtime:check`
- [ ] Manual real-device QA checklist on iPhone Safari + Android Chrome (portrait, landscape `844×390`, install to home screen, offline watchlist open, streaming filter, share sheet, RTL Arabic check).
- [ ] Tag release & update `APP_VERSION` / `package.json` if shipping a minor version bump.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2027-01-02-full-improvements-roadmap.md`. Please review the plan. Which execution approach would you prefer?

- **Subagent-driven** - A fresh subagent implements each task and a fresh reviewer checks it before the next one starts, then a whole-branch review at the end. Most thorough; costs a fresh context per task and per review.
- **Native** - I implement every task myself in this session, the way this harness runs work, then one fresh reviewer on the most capable model checks the whole branch. Cheapest and fastest; no independent review until the end.

For this plan I recommend **Subagent-driven**, because it spans 8 loosely coupled subsystems (Quiz/TMDB, Worker proxies, PWA Service Worker, Rust/WASM ABI v6, real-dataset eval, i18n/Paraglide, multilingual model evaluation, and refactors) where independent per-task verification catches subtle invariant breaks (like family safety, COOP/COEP, or cache poisoning) before later waves build on them.

Does the plan capture what you want, and which approach should we use?
