# Changelog

All notable changes to this project are documented here.

## [Unreleased]

### Added

- **Episode heatmap Option C sizing, hybrid scroll box, and 3-style season trend graph** (`src/lib/{episode-graph-style,series-trend-math,series-trajectory}.ts`, `src/components/episodes/{EpisodeHeatmap,SeasonTrendChart,EpisodeRatingsScreen}.svelte`, `src/lib/settings-schema.ts`, `src/components/settings/SettingsSectionView.svelte`, `src/styles/{episodes,touch}.css`, `src/styles/settings/controls.css`, `tests/unit/{episode-graph-style,series-trend-math,storage-mock-helper,series-graph,heatmap-themes}.test.ts`, `tests/{series-graph,episode-chaos}.spec.ts`):
  - Fixed Option C extra-large rectangular cells sized via CSS container queries (`cqw`, subtracting outer `border-spacing` gaps): desktop `72×54px` max / `23px` number (`min 60×50px` / `19.2px`), tablet `min 56×50px`, mobile `≤ 640px` `56×50px` / `18px`, uniform radius, centered layout, RTL-safe `inset-inline-start` stickies, and nudged `4×4px` low-vote dot.
  - Placement & performance optimizations: single-season wrapped episode strip (hiding/disabling `Invert axis`), muted empty-row headers, `shouldDefaultSingleSeason` auto-collapse for massive shows (`totalCells > 400 || maxEpisodeNumber > 30 || seasons.length > 20`, picking highest `usableCount` with tie-break to latest; `15×23` stays open on desktop), chunked expansion (`< 800` DOM buttons initially), hybrid scroll box (`<= 25` rows unboxed; `> 25` rows `max-height: min(72vh, 760px)` with sticky top/left/AVG footer and `overscroll-behavior: contain`), table event delegation with cached O(R+C) imperative crosshair toggles, crisp 2px peak ring (no blur), and hover scale removed.
  - Season trend graph extracted to pure `series-trend-math.ts` with three selectable styles (`smooth` default Fritsch–Carlson curve, `range` min-max bars + average dot, `line` straight `<path>` with zero `<polyline>`), `rAF`-throttled `ResizeObserver` real-px SVG (`240px` desktop / `220px` mobile, literal `12–13px` axis text), unique `$props.id()` gradient ID, non-overlapping label thinning up to 200+ seasons, single tab stop roving tabindex, raised whisker/range-bar contrast (`>= 3:1`), and forced-colors borders.
  - Persisted under independent key `cinematch-episode-graph:v1` (`resetScope: 'none'`, cross-tab sync) with Settings → Appearance mini-SVG swatch radiogroup synced two-way with the graph header switcher; documented in `PRIVACY.md` and `AGENTS.md`.
  - Added unit, property, contrast, and cross-engine Playwright chaos suites (48/48 passing across Chromium, WebKit, and Firefox desktop & mobile); extracted shared `tests/unit/storage-mock-helper.ts` to remove duplicated `localStorage` stubs across unit tests.
- **Series Graph & Films Graph read-only integration** (`worker/series-graph-proxy.ts`, `src/lib/{series-graph,series-comments,series-trajectory,url-safety}.ts`, `src/components/series/{SeriesAttribution,CommentThread,SeriesTrajectoryTeaser}.svelte`, `src/components/episodes/{EpisodeRatingsScreen,EpisodeHeatmap,SeasonTrendChart,EpisodeDetailPanel}.svelte`, `src/styles/episodes.css`, `public/badges/series-graph-{light,dark}.svg`, `scripts/audit-series-graph.mjs`, `tests/unit/series-graph.test.ts`, `tests/series-graph.spec.ts`):
  - Server-side `/api/series-graph/*` Cloudflare Worker relay using `SERIES_GRAPH_KEY` only (no `VITE_` fallback), strict route/param allowlists, per-route `readBoundedText` caps (32 KiB show/film, 512 KiB episodes, 256 KiB comments), `429 Retry-After` passthrough, per-isolate rate limit (`15` / `1.5 req/s`), `seriesGraphConfigured` in `/api/health`, and split cache headers (`6h` edge / `1h` browser for ratings; `no-store` ephemeral comments).
  - Allowlisted TMDB `/tv/{id}/season/{n}` in `worker/tmdb-proxy.ts` with lazy `getTvSeriesMeta()` and `getTvSeasonEpisodes()` helpers in `src/lib/tmdb.ts`.
  - Shared `SeriesTrajectoryTeaser` mounted in both `TitleDetailModal.svelte` (Results) and `SearchStage.svelte` (`/title/tv/:id` & `/title/movie/:id` deep links) with TV trajectory sparkline + inline **Films Graph** movie ratings and spoiler-safe member comments.
  - Custom lazy-loaded `/title/tv/:id/episodes` page: default **seasons as columns** heatmap with **Invert axis** toggle, sticky top/left headers, single-season filter chips, accessible **Table view** toggle, roving keyboard navigation, inline SVG season trend chart, peaks & dips cards, collapsed Season `0` Specials toggle, TMDB episode detail panel/sheet, and plain-text spoiler-safe member comments (DOM-hidden until revealed, zero `{@html}`, safe `@[id:Name]` mention tokens, depth-3 cap, `safeHttpsUrl()` links).
  - Bundled official light/dark Series Graph attribution badge SVGs locally under `public/badges/` (zero hotlinking; documented exception distinct from TMDB's text-only rule) and updated `PRIVACY.md`, `CREDITS.md`, `LIMITATIONS.md`, and `AGENTS.md`.
- **Phase 0 coverage-audit script** (`scripts/audit-series-graph.mjs`): manual throttled (`<= 2 req/s`) CLI sampling 30 TV series + 12 movies against the go/no-go gate without writing raw API payloads to disk.

### Fixed

- **January 2027 code & security audit fixes** (`src/lib/{profile,tmdb,ai-runtime-integrity,ai-engine}.ts`, `src/lib/taste/embedding-worker.ts`, `worker/{omdb-guard,omdb-proxy,rate-limit,tmdb-proxy,model-proxy,index}.ts`, `wrangler.jsonc`, `index.html`, `SECURITY.md`, `.github/workflows/ci.yml`, `crates/moodsift-core/src/rank.rs`, `tests/unit/audit-2027-fixes.test.ts`, `tests/{flows,local-ai-engine}.spec.ts`, `tests/local-ai-matrix-cases.ts`, `tests/unit/{security-audit-fixes,worker-proxies}.test.ts`):
  - **Cross-tab profile sync (High, data loss)**: added `handleProfileStorageEvent()` in `src/lib/profile.ts` to reload `cinematch.profile.v2` (and `cinematch.taste-memory:v1` pause state) on `storage` events **without writing back** (avoiding tab ping-pong loops) and notify subscribers so open tabs stop overwriting each other's ratings and watchlist; handles profile erase (`newValue: null`) without resurrecting storage and avoids mutating `cinematch.profile.v2.unreadable` from passive listeners. Added a two-tab Playwright E2E regression test in `tests/flows.spec.ts` (targeting `.watchlist-btn:not(.watched-btn)`).
  - **Merge restore preserves dismissals**: merged and deduplicated `dismissedKeys` (capped at 500, omitted when empty) in `applyTasteMemoryImport()` merge mode (`src/lib/profile.ts`).
  - **OMDb server-side cache & daily quota guard**: added the single named SQLite Durable Object `OmdbQuotaGuard` (`worker/omdb-guard.ts`, `OMDB_GUARD` binding / `v2` migration in `wrangler.jsonc`) providing 24h caching for `Response: "True"` and 1h internal negative caching for `Response: "False"` (keeping browser `Cache-Control: no-store` on misses) on both `*.workers.dev` and custom domains, plus `caches.default` support on custom domains and a daily UTC upstream cap (`OMDB_DAILY_LIMIT`, default `900`). Tightened `RELAY_LIMITS.omdb` to `{ capacity: 20, refillPerSec: 0.1 }`.
  - **Series Graph per-client limit & IPv6 `/64` bucketing**: tightened `RELAY_LIMITS.seriesGraph` in `worker/rate-limit.ts` from `{ capacity: 15, refillPerSec: 1.5 }` to `{ capacity: 4, refillPerSec: 0.4 }` so a single client or small group cannot saturate the global `5 req/s` `SeriesGraphRateLimiter` window, and added `normalizeClientIp()` to bucket IPv6 addresses by `/64` prefix and map IPv4-mapped IPv6 (`::ffff:a.b.c.d`) to IPv4.
  - **TMDB retry & parameter hardening**: added `TmdbHttpError` in `src/lib/tmdb.ts` so `4xx` responses (including `404` and `429`) fail immediately instead of retrying; restricted `append_to_response` in `worker/tmdb-proxy.ts` to allowlisted `keywords,credits` tokens and forced `include_adult=false` whenever supplied.
  - **Model relay allowlist & sandbox CSP**: restricted `worker/model-proxy.ts` to manifest-listed files from `src/data/ai-manifest.json` plus safe optional config/tokenizer metadata probes, and sent `Content-Security-Policy: default-src 'none'; sandbox` on both normal and error responses.
  - **Fail-closed ONNX WASM verification**: updated `resolveVerifiedWasmUrls()` (`src/lib/ai-runtime-integrity.ts`), `src/lib/ai-engine.ts` (removing the unverified CDN fallback loop), and `src/lib/taste/embedding-worker.ts` to fail closed on `onnxruntime-web` version mismatches; updated mock manifests in `tests/local-ai-engine.spec.ts` and `tests/local-ai-matrix-cases.ts` to pin matching hashes.
  - **Docs, CI & Clippy cleanup**: reworded `index.html` `meta description` / `og:description` to remove `"nothing tracked off your device"`, updated `SECURITY.md` with the actual `15 MB` / `5,000,000`-character backup import guard and new relay protections, raised the CI unit-test floor from `105` to `195` in `.github/workflows/ci.yml` (`198` passing), and resolved the `clippy::manual_range_contains` warning in `crates/moodsift-core/src/rank.rs`.
- **CSS hygiene & `AppRoute` narrowing** (`src/styles/settings/index-cards.css`, `src/App.svelte`): removed stale duplicate `src/styles/settings/index-cards.css` on `quens` and narrowed `screen === 'episodes'` before the `return { name: screen }` fallback in `routeForCurrentState()`.
- **CodeQL & SonarCloud cleanup** (`tests/unit/hallmark.test.ts`, `src/lib/{series-graph,series-comments}.ts`): replaced the inline `<script>` regex in `hallmark.test.ts` with case-insensitive `indexOf` extraction (resolving CodeQL `js/bad-tag-filter` alert) and switched `NaN` to `Number.NaN` across `series-graph.ts` and `series-comments.ts`.

## [1.15.0] — 2026-12-30

Consolidates every unreleased `Quadro` and Svelte 5 milestone change alongside the v1.15.0 roadmap release: full Tier 1–3 legacy removal (incl. `lz-string`), unified `defaultResourceGuard` + idle worker termination, strict shadow-only Taste v3 runtime wiring (`bge-small-en-v1.5`), `scripts/eval-ai-models.mjs`, CI `ci-dist` artifact reuse for Lighthouse, and Fontsource patch updates.

### Added

- **Taste Engine v3 full stack, Rust/WASM ABI v5, Watched/half-star UX & browser optimizations** (`crates/moodsift-core/src/v3.rs`, `src/lib/wasm/{coreBridge,engine-worker,wasmChecksums}.ts`, `src/lib/taste/{embeddings,embedding-cache,embedding-worker,eval,reference-v2,shadow,spec,v3-client,v3-status}.ts`, `src/components/ui/{WatchedButton,StarRating}.svelte`, `src/components/modals/{TitleDetailModal,WatchedLoggerModal}.svelte`, `src/components/settings/TasteDiagnosticsCard.svelte`, `scripts/taste-eval.mjs`, `docs/Taste-Engine-Benchmark.md`, `tests/unit/taste-eval.test.ts`, `tests/taste-shadow-ui.spec.ts`):
  - **Rust/WASM ABI v5** single binary (`46,609 B` raw / `20,180 B` gz) adding `zscore_batch`, `rank_norm_batch`, `rocchio_centroid`, `multi_interest_max_sim`, and `mmr_select` (11/11 Rust tests + clippy `-D warnings`).
  - **WebGPU-first embedding worker** (`shader-f16` probe + automatic WASM fallback obeying `browser-profile.ts` `wasmMaxThreads`) auto-loading `Xenova/bge-small-en-v1.5` (~34 MB, MIT) in Balanced/Best AI modes (never Lightweight) with status banner and fallback to Taste v2/v1.
  - **YouTube/Meta/psychology upgrades & starvation fix**: separate `profileCatalog` across v1/v2/v3, Stage-1 multi-source recall (`discoverMultiSourceCandidates`), `getTitleEnrichment` (`append_to_response=keywords,credits`), multi-interest soft max-sim, asymmetric negative centroid, 180-day recency decay, session-only impression fatigue, adaptive blend gating, z-score/rank fusion, MMR diversity, and honest early-guess badge.
  - **Watched & half-star `0.5–5` UX**: first-class `watched[]` exposure log + bounded semantic metadata inside `cinematch.profile.v2`, `WatchedButton`, half-star `StarRating` with `onClear`/keyboard arrows, `Not for me` dismissal in `TitleDetailModal`, `WatchedLoggerModal` (live TMDB search + trending starter grid), and `TasteDiagnosticsCard` with privacy-safe JSON export.
  - **Benchmark & tests**: `scripts/taste-eval.mjs` (`npm run taste:eval`) recorded in [docs/Taste-Engine-Benchmark.md](./docs/Taste-Engine-Benchmark.md) (`v3-adaptive-z` `72.9%` pairwise accuracy / `0.761` H-NDCG@10 vs `v2-fixed` `68.7%` / `0.698`), `122/122` unit tests, `94/94` logic specs, `24/24` Chromium Playwright specs.
  - **Browser optimizations**: wired `--profile-blur-px` / `--profile-saturate-pct` into `header.css`, `primitives.css`, and `rating.css`; bounded `ENRICH_CONCURRENCY` and worker `numThreads` via `browser-profile.ts`; removed forced `fetchpriority="low"` on viewport posters in `PosterImage.svelte`; added `overscroll-behavior: contain` and `content-visibility: auto` to `WatchedLoggerModal.svelte`; honored `data-motion="off"` / `prefers-reduced-motion` on `#boot-loader img`.
- **Taste Engine v3 runtime wiring** (`src/lib/taste/embedding-worker.ts`, `src/lib/taste/v3-client.ts`, `src/lib/taste/embeddings.ts`, `src/lib/taste/embedding-cache.ts`, `worker/model-proxy.ts`, `src/data/ai-manifest.json`, `tests/unit/taste-v3-client.test.ts`): pinned `Xenova/bge-small-en-v1.5` (`ea104dacec62c0de699686887e3f920caeb4f3e3`, `q8` ~34.0 MB, 384-d, 512 ctx, MIT) via same-origin `/models/` relay with SHA-256 verification and bounded IndexedDB cache (`clearEmbeddingCache()` called on Erase Taste Memory). Regenerated `src/data/ai-manifest.json` (26 SHA-256 entries).
- **Unified resource management & worker lifecycle** (`src/lib/wasm/engine-worker.ts`, `src/lib/wasm/coreBridge.ts`, `src/lib/llm.ts`, `src/components/results/ResultsScreen.svelte`): added ABI v4 `cosine-batch` worker handler + `cosineBatchWasm()` with `cosineBatchTs` fallback; routed OMDb enrichment, WASM batch jobs, LLM load/generation, and Taste v3 embeddings through the shared `defaultResourceGuard` (heavy AI/embedding jobs serialize cleanly); added idle worker termination (`60 s` for WASM & embedding workers, `120 s` for LLM worker while preserving its 150-entry explanation cache); added `visibilitychange` `DISCOVERY_CACHE.pruneExpired()` in `ResultsScreen.svelte`.
- **AI eval harness** (`scripts/eval-ai-models.mjs`, `npm run ai:eval`): Node 26 CLI with offline `--mode=dry-run` policy/output verification (`qwen3` `/no_think`, `<think>` leakage, hallucinated years, abbreviations, length/format bounds) and `--mode=live` manual hardware benchmark guide.
- **Focus & hitbox regression gate** (`tests/focus-hitboxes.spec.ts`, `tests/search-integrity.spec.ts`, `tests/settings-integrity.spec.ts`, `tests/settings-studio.spec.ts`, `tests/unit/hallmark.test.ts`): asserts Command Palette & Search icon clicks focus their inputs with ring-free inner inputs, single unified `--focus-ring` across Search & Settings controls (incl. `textarea` and range sliders), coarse-pointer `>= 44px` hit areas via `elementFromPoint`, rapid `ArrowDown` tab settling + instant `Motion: Off`, nav indicator alignment after resize, mobile reverse drill-in, `320px` pill wrapping, dead search selector absence, and v1.15.0 legacy removal gate.
- **Search star ratings → Taste Memory → recency decay** (`src/lib/profile.ts`, `src/state/profile.svelte.ts`, `src/components/search/{ResultShelves,SearchStage}.svelte`, `src/components/results/ResultsScreen.svelte`): widened `HistoryEntry.source` to include `'search'`, exposed `profileState.ratingFor()` / `rateItem()`, added inline `<StarRating>` on Top Shelf hero, title detail view, history shelf, and result cards with live Taste Memory toast feedback, and passed `timestampMs: ratedAt` into `runShadowComparison()` so Taste v2's 180-day recency decay activates. Search *discovery* remains strictly on TMDB endpoints.
- **Redesigned Search stage** (`src/components/search/{SearchFilterBar,SentenceFilterBar,SearchInput,ResultShelves,FacetSidebar,SearchEmptyState,SearchStage}.svelte`, `src/lib/query-parser.ts`, `src/lib/tmdb.ts`, `src/styles/search.css`): Spotlight capsule search pill (`SearchInput.svelte`), prefix hints, editable sentence filter summary, icon filter chip bar with **Genre multiselect popover** (count badge, `All selected` / `Any selected` toggle joining TMDB `with_genres` with `,` vs `|`, `+N more`, `Clear genres`, URL-synced `gmatch=any`), director/cast search (`director:`, `getDirectorWork`), Top Shelf backdrop-scrim hero, collapsed-by-default horizontal Refine sheet, local WASM fuzzy matches, voice trigger, and recent searches.
- **Svelte 5 forward-port & Top Bar default shell** (`src/App.svelte`, 45 `src/components/**/*.svelte` components, 6 `src/state/*.svelte.ts` runes bridges, `src/components/shell/TopNavBar.svelte`, `src/components/shell/TelemetryNotice.svelte`, `src/styles/liquid-glass.css`), with optional Zen-style Sidebar (`SpatialSidebar.svelte`) and Compact dock, plus Apple-style Settings gear icon (`ICON.settings`).
- **Unified Cloudflare Worker proxies & strict CORS** (`worker/cors.ts`, `worker/tmdb-proxy.ts`, `worker/omdb-proxy.ts`, `worker/image-proxy.ts`, `/api/health`, `/wasm/*.wasm` MIME/CORP/immutable headers in `worker/index.ts` and mirrored in `worker/dev-proxy.ts`): moves `TMDB_TOKEN`/`TMDB_KEY`/`OMDB_KEY` strictly server-side as Worker secrets (zero keys baked into `dist/`).
- **6-profile Browser Engine Optimization layer** (`src/lib/browser-profile.ts`): Blink/WebKit/Gecko × Desktop/Mobile profiles with auto-detect, iOS WebKit forcing, manual override (`browserEngine`), CSS variables for Liquid Glass blur/saturation/scrollbars/hover/overscroll, and zero-network WASM SIMD probe.
- **Anonymous crash-only Sentry & structural loopback parser** (`src/lib/sentry.ts`, `src/lib/sentry-privacy.ts`, `tests/unit/sentry-privacy.test.ts`): `@sentry/svelte` (env-only `VITE_SENTRY_DSN`), default ON outside localhost preview, live opt-out toggle in Settings (`cinematch-telemetry:v1`), zero Session Replay, zero DOM/fetch/XHR/console breadcrumbs, strict allowlist `beforeSend`, PR #102 SonarCloud S1313 structural IPv4/IPv6 loopback parsing (`[::ffff:7f00:1]`, `127.0.0.0/8`, RFC 1918), and honest payload-vs-socket-IP disclosure in `PRIVACY.md`.
- **Taste Engine v2 + single Rust/WASM crate (ABI v4)** (`src/lib/taste/{spec,features,reference-v2,eval,shadow}.ts`, `crates/moodsift-core/`, `scripts/build-wasm.mjs`, `src/lib/wasm/{verifiedWasm,wasmChecksums,coreBridge,engine-worker}.ts`, `dismissedKeys` in `src/lib/profile.ts`): expanded genre taxonomy, two-vector Rocchio online learning, MMR diversity, ~2/24 seeded labelled exploration slice, holdout evaluation, batch typed-array scoring, fuzzy matching, DCG gain, `moodsift_cosine_batch`, SHA-256 allowlist verification, and strict `auto` promotion gate (`evaluatedRatings >= 4 && ndcgAtK > v1 && precisionAtK >= v1`).
- **Phase 2–4 pure domain modules**: Adaptive Resource Guard (`resource-guard.ts`), TTL/LRU `BoundedCatalogCache` (`catalog-cache.ts`), hard content filters (`content-filters.ts`), Metrolist URL link resolver (`link-resolver.ts`), local natural-language query parser (`query-parser.ts`), History API router (`router.ts`), Zen Moods Spaces (`mood-spaces.ts`), Up Next batch queue (`up-next.ts`), WCAG-guarded adaptive artwork tint (`adaptive-theme.ts`), 8-section schema-driven Settings registry with search (`settings-schema.ts`), and `src/state/workspace.svelte.ts`.
- **Bun deterministic preload, Node/Bun unit tests & browser-free `logic` CI** (`scripts/bun-preload.ts`, `bunfig.toml`, `tests/unit/*.test.ts`, `scripts/build-e2e-nokey.mjs`, `playwright.config.ts`, `.github/workflows/{ci,e2e,lighthouse,codeql}.yml`): 20 unit test suites running natively on both Bun and Node 26, `bun.lock` ↔ `package-lock.json` parity gate, `npm run test:logic` (`logic-specs` CI job running 8 non-browser specs once), `e2e-dist` 3-day retention, `paths-ignore` for `**.md` / `docs/**`, GitHub CodeQL (`javascript-typescript`, `actions`, `rust`), and `ci.yml` `ci-dist` artifact reuse for Lighthouse (making `lighthouse.yml` `workflow_dispatch`-only).
- **Standards & docs** (`.node-version`, `.nvmrc`, `STANDARDS.md`, `LIMITATIONS.md`, `ACCESSIBILITY.md`, `docs/TELEMETRY_POLICY.md`): rewritten `CREDITS.md`, updated `design.md`, `PRIVACY.md`, `SECURITY.md`, `AGENTS.md`, `README.md`, and `docs/*.md`.

### Changed

- **Version & Node engine** (`package.json`, `package-lock.json`, `bun.lock`, `src/lib/app-version.ts`, docs): bumped `1.14.2` → `1.15.0` and added `"engines": { "node": ">=26" }`.
- **Dependencies** (`package.json`, `package-lock.json`, `bun.lock`): updated `svelte` `5.63.0` → `5.63.1`, `@sentry/svelte` and `@sentry/bundler-plugins` `11.29.0` → `11.30.0`, `oxlint` `^1.95.0` → `^1.100.0`, `@playwright/test` `1.65.1` → `1.66.1`, `@types/node` `26.6.10` → `26.6.12`, `typescript` `^7.0.2` → `^7.1.2`, `vite` `^8.3.8` → `^8.4.6`, `wrangler` `4.168.0` → `4.177.0`, Fontsource v6 (`@fontsource-variable/bricolage-grotesque` → `6.0.2`, `dm-sans` → `6.0.1`, `fraunces` → `6.0.2`, `geist` / `geist-mono` / `inter` / `plus-jakarta-sans` / `sora` / `space-grotesk` / `ibm-plex-*` `6.0.1`, `manrope` / `instrument-serif` `6.0.0`), overrides `undici` `8.14.1` and `sharp` `0.35.6`.
- **Search pill (Variant B) & Command Palette `<label>` wrap** (`src/components/search/SearchInput.svelte`, `src/styles/search.css`, `src/components/modals/CommandPalette.svelte`, `src/styles/effects.css`): `56px` `<label class="search-hitarea">` capsule pill with sibling action pills wrapping cleanly at `≤ 480px`; `.cmd-bar` converted to `<label>` with ring-free inner input.
- **Unified focus language & hit-target floor** (`src/styles/*.css`, `src/styles/settings/{controls,index-cards,shell}.css`, `src/components/search/FacetSidebar.svelte`): single `--focus-ring` halo across controls (incl. `textarea` and `#facet-rating`), `>= 44px` coarse-pointer targets, non-overlapping `::after` expansion on `.star`, `.stg-switch`, `.modal-close`, and `.sidebar-collapse-btn`.
- **Settings directional crossfade (Variant A), indicator stability & mobile reverse drill-out** (`src/components/settings/{SettingsShell,SettingsNav}.svelte`, `src/styles/settings/{shell,index-cards}.css`): overlapped `12px` / `220ms` directional crossfade, `ResizeObserver` + `document.fonts.ready` indicator remeasure, `200ms` mobile reverse drill-out, and instant switch on `jumpToSetting` / `Motion: Off` / `prefers-reduced-motion: reduce`.
- **AI model lineup refresh** (`src/lib/ai-policy.ts`, `src/lib/ai-settings.ts`, `src/lib/ai-diagnostics.ts`, `src/data/ai-manifest.json`): keeps **Qwen3-0.6B-ONNX** (`q4f16` 570 MB / `q8` 618 MB, Apache-2.0, `/no_think`) for *Best quality* and **LFM2.5-350M-ONNX** (`q4f16` 255 MB / `q8` 510 MB, `license=other`, default) for *Balanced* and *Fastest*. Pruned `Gemma-3-270M-ONNX`, `Qwen2.5-0.5B`, `SmolLM2-360M`, and `SmolLM2-135M`.
- **Typography, Cinema Graphite default & Hallmark sweep** (`src/styles/tokens.css`, `src/lib/fonts.ts`, `src/lib/appearance.ts`, `src/lib/settings-schema.ts`): 100% self-hosted SIL OFL 1.1 **Space Grotesk Variable** + **Geist Variable** + **Geist Mono Variable** + static **Instrument Serif** `400-italic` accent; **Cinema Graphite** default (`defaultValue: 'graphite'`, 9 palettes / 9 font presets); removed uppercase eyebrows and decorative `·` separators in UI components.
- **Plain JSON v3 profile storage (v3-only)** (`src/lib/profile-codec.ts`, `src/lib/profile.ts`): writes and reads `MOODPROFILE|3|json|…` exclusively (legacy v2 LZ-String dual-read and v1 plain-JSON migration removed; unreadable records are still copied aside safely).
- **TMDB attribution & deferred routes** (`src/components/settings/SettingsSectionView.svelte`, `src/components/landing/LandingScreen.svelte`, `src/lib/router.ts`, `tests/unit/hallmark.test.ts`): text-only TMDB non-endorsement notice lives exclusively in **Settings → About & Advanced** (zero logo SVG); deferred Jellyfin `/library` and `/collections` routes removed.
- **Linting & Node 26 native strip-only compatibility** (`.oxlintrc.json`, `tsconfig.json`): enabled `oxlint` `import` plugin (96 rules), explicit `.ts` extensions on relative runtime imports in pure modules, and erasable class fields in `RuntimeImportError`, `IntegrityError`, and `ModelProxyError`.
- **Results setup error copy** (`src/components/results/ResultsScreen.svelte`): updated local dev error message to reference `TMDB_TOKEN` instead of `VITE_TMDB_TOKEN`.

### Removed

- **Tier 1 dead/orphaned files:** `src/components/cards/PosterShelf.svelte`, `public/wasm/moodsift_core_simd.wasm`.
- **Tier 2 deprecated dependency & facade:** `lz-string` (from `package.json`, `package-lock.json`, `bun.lock`, `profile-codec.ts`, and tests) and `src/lib/theme.ts` compatibility facade (`main.ts` and `CommandPalette.svelte` now import `appearance.ts` directly).
- **Tier 3 legacy migrations & fallbacks:** `MOODPROFILE|2|lz-utf16|` decoding (`profile-codec.ts`), `cinematch.profile.v1` migration (`profile.ts`), `cinematch-theme` migration and `searchType: 'compact'` → `density: 'compact'` migration (`appearance.ts`), `LegacyTab` / `LEGACY_MAP` (`ui.svelte.ts`; updated `ResultsScreen.svelte` to `'ai-performance'`), and `VITE_TMDB_TOKEN` / `VITE_TMDB_KEY` / `VITE_OMDB_KEY` Worker env fallbacks (`tmdb-proxy.ts`, `omdb-proxy.ts`, `dev-proxy.ts`).
- **Earlier Quadro / Svelte 5 removals:** `src/components/search/FilterChips.svelte`, `src/components/search/SearchScreen.svelte`, `src/components/settings/SettingsDrawer.svelte`, `src/components/settings/SettingsPreviews.svelte`, `tests/local-ai-matrix.spec.ts`, unused `/api/recommend` Worker route, 19 dead vanilla UI files (`src/screens/*.ts`, etc.), ~576 lines of dead CSS in `src/styles/search.css`, `deno.json` / `deno.lock` / `tests/deno/`, `docs/ui-framework-evaluation.md`, and `docs/visual-redesign-spec.md`.

### Reverted

- **Settings desktop Concept 2 card index** (`2a13d6b`): reverted desktop Settings back to the left-rail + animated pill layout per maintainer request (keeping `defaultValue: 'graphite'` and `ICON.settings`).

### Fixed

- Fixed remote Cloudflare `TS2353` build failure by syncing `ResultShelves.svelte` `ratingsByKey` prop and removing `FilterChips.svelte` (`f14676b`).
- Passed `--bypass-lock` to both `vite preview` commands in `playwright.config.ts` and added `PLAYWRIGHT_SKIP_BUILD=1` support.
- Fixed `tests/landing-carousel.spec.ts` autoplay `IntersectionObserver` race.
- Fixed SonarCloud findings on `ci.yml` / `lighthouse.yml` (`--ignore-scripts`, SHA-pinned actions, direct `./node_modules/.bin/*` invocations) and PR #102 S1313 loopback detection in `src/lib/sentry-privacy.ts`.

### On Hold

- Jellyfin full library/collections/Box Sets/Smart Collections/Server Connect integration, TMDB logo SVG, Letterboxd `reviews.csv`, and live hardware `eval-ai-models.mjs --mode=live` / Liquid Open License review.

## [1.14.2] — Code audit fixes and dependency updates

### Added

- Regression and unit tests covering null-body Worker asset responses (`tests/worker-route.spec.ts`), Settings Toast Undo clearing subsequent `customAccent` edits and `getPersonBestWork` composite movie/TV keying (`tests/regressions.spec.ts`), and Letterboxd CSV BOM/multiline/non-finite handling (`tests/deno/imports.test.ts`).

### Changed

- **Dependencies and config cleanup**: removed duplicate keys in `package.json` `devDependencies` and updated `@axe-core/playwright` (`4.14.1`), `@playwright/test` (`1.65.1`), `@types/node` (`26.6.7`), `oxlint` (`^1.95.0`), and `wrangler` (`4.168.0`), with matching versions in `deno.json` (`oxlint@1.95.0`, `@playwright/test@1.65.1`).
- **Vite 8 native config compatibility**: enabled `"allowImportingTsExtensions": true` in `tsconfig.json` and added explicit `.ts` extensions in `vite.config.ts`, `worker/dev-proxy.ts`, and `worker/model-proxy.ts` to resolve `configLoader: 'native'` build warnings.
- **CSV parser reuse** (`src/lib/letterboxd.ts`): reused `parseCsv` from `src/lib/imdb.ts`, gaining UTF-8 BOM stripping, multiline quoted-field parsing, and `Number.isFinite` rating validation.
- **Version** is `1.14.2` in `package.json`, `package-lock.json`, `src/lib/app-version.ts`, `AGENTS.md` and `docs/Moodsift-Local-AI-Engine-Policy.md`.

### Fixed

- **`src/lib/compare.ts`**: guarded `selected.size === 0` and initialized `closed`, `unsub`, and `release` before `subscribeCompare(render)` to eliminate a temporal dead zone `ReferenceError` when opening an empty comparison dialog.
- **`src/lib/tmdb.ts`**: switched `getPersonBestWork()` deduplication from bare numeric `id` to composite `mediaKey(raw.media_type, raw.id)` so colliding movie and TV IDs in a person's credits are both retained, and guarded `(raw.genres ?? [])` in `getTitleDetails()`.
- **`src/lib/omdb.ts`**: validated `imdbRating`, `Metascore`, and Rotten Tomatoes percentages with `Number.isFinite` so malformed upstream values never produce `NaN` scores.
- **`src/lib/profile.ts`**: enforced `Number.isSafeInteger(id)` in `sanitizeHistoryEntry()` and updated `cur.lastVisitAt` during Taste Memory merge imports.
- **`src/screens/rating.ts`**: added a 10 MiB file-size guard before decoding imported CSV text and preserved remaining stored imports from other providers when replacing one provider's CSV.
- **`src/lib/settings-panel.ts`**: preserved explicit `customAccent` presence in Toast Undo snapshots so Undo also clears a custom accent applied after a preset or reset toast appears.
- **`worker/index.ts`**: passed `null` body when wrapping null-body `ASSETS.fetch` responses (`101`, `204`, `205`, `304`) with isolation and CSP headers.

## [1.14.0] — Dependency refresh, Deno tests, engine/device matrix, anti-slop pass

A maintenance and hardening release. Every dependency is on a current stable
version, CI runs Node 26, the pure logic has a native Deno suite, and
Playwright now covers three browser engines and five form factors at no more
than three workers. A targeted design pass removes the generated-template
tells without changing the product's behaviour. No Svelte migration was
performed; the evaluation is in `docs/ui-framework-evaluation.md`.

### Added

- **Native Deno tests** (`tests/deno/`, 45 tests): media keys, deterministic
  ranking and hard filters, the profile codec, SHA-256 vectors, IMDb and
  Letterboxd importers, AI candidate policy and local AI engine matrix across 3 families × 2 backends ×
  4 modes × 7 device profiles, and the `/models/` relay's path/redirect rules.
  They use `Deno.test` and `jsr:@std/assert`, need no browser, and never
  download a model. `deno.json` adds `dev`, `check`, `lint`, `build`, `test`,
  `test:e2e`, `test:e2e:fast`, `test:engines`, `test:devices` and
  `ai:manifest:check` tasks. `npm run test:deno` is the npm entry point.
- **Device/environment matrix** (`tests/matrix.spec.ts`): every viewport, the
  24 × 24 px WCAG 2.2 target minimum, 200 % text, forced colors, reduced
  motion, system color scheme, blocked storage, an unreadable profile and a
  `de-DE` locale/timezone.
- **AI brute-force matrix** (`tests/local-ai-matrix.spec.ts`): 3 model
  families × 2 backends × 4 modes × 7 device profiles with injected
  runtime/fetch/cache fakes; verifies policy order, WebGPU eligibility,
  constrained-device limits and that generation never re-downloads a model.
- **Playwright projects** for tablet, 320 px, landscape, WebKit and Firefox,
  plus `test:devices`, `test:engines` and `test:matrix` scripts. `workers: 3`
  is enforced in the config and repeated in the scripts.
- `design.md` (portable design system and anti-slop rules),
  `docs/design-audit.md`, `docs/ui-framework-evaluation.md` and
  `docs/device-engine-test-matrix.md`.

### Changed

- **Dependencies**: `wrangler` 4.160.1, `@types/node` 26.6.6,
  `@playwright/test` 1.65.0, `oxlint` 1.93.0, `vite` 8.3.8. The lockfile
  overrides are `undici` 7.30.2 (not 8.x) and `sharp` 0.35.5. `npm audit`
  reports 0 vulnerabilities. CI (`ci.yml`, `lighthouse.yml`) moved from Node
  22 to Node 26, matching `@types/node`.
- **Design (targeted, not a redesign)**: the default body face is **Manrope**
  (was Inter; Inter stays in optional presets), the landing headline is solid
  instead of gradient-clipped, the mono eyebrow is gone and the privacy line
  moved under the CTA, the two-blob radial glow became one restrained
  top-light, default particles are `subtle` (was `balanced`), the large radius
  is 20 px (was 24 px), and the hero float is 4 px (was 8 px). All eight
  palettes, five design styles, four card types, four search types and eight
  font presets are unchanged.
- **Cross-engine safety**: screen changes no longer use
  `document.startViewTransition`, and the screen fade is opacity-only. Both
  changes remove a WebKit 27.2 renderer crash on repeated landing → quiz
  transitions (see Fixed).
- **Version** is `1.14.0` in `package.json`, `package-lock.json`,
  `src/lib/app-version.ts` and `AGENTS.md`.

### Fixed

- **WebKit renderer crash during the quiz flow.** Playwright's WebKit 27.2
  build consistently crashed the page on the landing → quiz transition (and
  again on quiz → rating) on Windows. Two triggers were isolated by
  bisecting injected CSS/JS: `document.startViewTransition` called
  repeatedly, and a `translateY` animation on the full-height `.screen`.
  `swap()` now performs a plain screen swap, and `@keyframes screen-in` fades
  opacity only. The behaviour (and Reduced Motion) is unchanged; the app no
  longer depends on a decorative API for correctness.
- **200 % text on a 393 px phone.** The header overflowed by 25 px because the
  wordmark and five actions could not shrink; the H1 ("something") also
  exceeded its column by 11 px. The brand now truncates with an ellipsis
  (its `aria-label` is unchanged) and the headline may break a long word only
  when necessary. Both are inside the viewport at 200 % text.
- **Test-harness correctness**: the touch-gesture tests skip explicitly on
  non-Chromium engines (CDP-only), the touch-context test skips on Firefox
  (`isMobile` is unsupported), and the 24 × 24 check ignores controls inside
  closed popovers (opacity 0, `pointer-events: none`) and off-screen panels.
  These were skipped/filtered for a stated reason, not silently passed.
- `tsconfig.json` excludes `tests/deno` so `tsc` does not try to own Deno
  modules; `deno task check` type-checks them instead.

### Not in this release

- **No Svelte (or other framework) migration.** Evaluation and recommendation
  only: keep the vanilla TypeScript UI. See `docs/ui-framework-evaluation.md`.
- No full Hallmark-style visual redesign, no new layout direction and no new
  component language. The existing screenshots were not re-shot.
- No real model download, real-device inference, production deployment or
  live-TMDB test run. The AI matrix uses fakes by design.

### Verification

- **Fast gate (`npm test`)**: 453 passed, 10 skipped, 0 failed across Chromium desktop and mobile (4.2m at 3 workers).
- **Engine matrix (`npm run test:engines`)**: 892 passed, 20 skipped, 0 failed across WebKit desktop, WebKit mobile, Firefox desktop, and Firefox mobile (16.7m at 3 workers).
- **Device & matrix suite**: 81 passed, 3 skipped, 0 failed across `chromium-small` (320px) and `chromium-landscape` (Pixel 7 landscape).
- **Local AI matrix & integrity**: 40 passed, 0 failed across `local-ai-matrix.spec.ts`, `local-ai-engine.spec.ts`, and `local-ai-integrity.spec.ts` with simulated backends and zero real model downloads.
- **Native Deno suite (`deno task test`)**: 45 passed, 0 failed in 581ms covering pure logic (scoring engine, media keys, sha256, codecs, importers, AI candidate policy, model proxy, and local AI matrix).
- **Deno Playwright execution (`deno task test:e2e`)**: Verified functional; runs all specs cleanly under Deno runtime.
- **Static checks & audits**:
  - `npm run typecheck` & `deno task check`: 0 errors.
  - `npm run lint` & `deno task lint`: 0 warnings, 0 errors (Oxlint 1.93.0 on 88 files).
  - `npm run ai:manifest:check`: 0 drift; `ai-manifest.json` matches Hugging Face upstream metadata.
  - `npm audit`: 0 vulnerabilities (overrides: `undici` 7.30.2, `sharp` 0.35.5).
  - Worker smoke: Same-origin `/models/` relay, range requests, security headers (COOP/COEP/CSP), and `/api/recommend` endpoints verified.

## [1.13.8] — Same-origin Hugging Face model relay

Local AI no longer asks the browser to fetch model files from `huggingface.co` directly. Every model artifact now comes from the Moodsift origin under `/models/`, so model loads no longer depend on Hugging Face's CORS and redirect behaviour. The relay is allow-listed, pinned to full commit SHAs, and streams bytes; it is not an open proxy. Inference still happens entirely on the user's device.

### Added
- **Same-origin `/models/` relay** (`worker/model-proxy.ts`): accepts only the repositories pinned in `src/lib/ai-policy.ts`, only full 40-character commit SHAs, and only `GET`/`HEAD`. It rebuilds the upstream URL from trusted constants, follows Hugging Face's repository → CDN redirects manually (max 5), requires every hop to stay on an HTTPS `huggingface.co`/`.hf.co` host, and refuses protocol downgrades, credentials and non-443 ports. Decoded `..`/traversal and ambiguous paths are rejected before any upstream call. Response bodies are streamed, not buffered; `Range`, `206` and `416` are preserved, and only representation headers (`content-type`, `etag`, `content-range`, …) are copied. Successful pinned responses, including `206`, carry a one-year immutable cache policy; errors are `no-store`.
- **Vite dev/preview wiring** (`worker/dev-proxy.ts`): the same handler runs in `npm run dev` and `vite preview`, so local behaviour matches the deployed Worker.
- **Tests**: `tests/model-proxy.spec.ts` covers the relay with a fake upstream, including pinned paths, redirects, methods, ranges and Worker routing. `tests/local-ai-integrity.spec.ts`, `tests/local-ai-engine.spec.ts` and `tests/ai-manifest-script.spec.ts` cover integrity tracking, engine behaviour and manifest generation.

### Changed
- **Transformers.js now loads from `/models/`**: `src/lib/ai-engine.ts` sets `env.remoteHost` to `${origin}/models/` and `env.remotePathTemplate` to the pinned `resolve/<sha>/` path; `src/lib/ai-worker.ts` computes that origin from the Worker location. `src/lib/ai-integrity.ts` recognises the same-origin base path and checks eligible manifested downloads on the relayed bytes.
- **Real manifest values**: `src/data/ai-manifest.json` now contains generated sizes and SHA-256 hashes for all 30 pinned files (previously empty placeholders). Regenerate with `npm run ai:manifest`; `npm run ai:manifest:check` remains the release gate.
- **`run_worker_first: true`** in `wrangler.jsonc`: the Worker must run before static assets so `/models/` cannot be shadowed by a future `dist/models/` file and so COOP/COEP/CSP headers are applied to HTML and asset responses. Verified against a local `wrangler dev`.
- **Wrangler pinned to `4.151.3`** in `package.json` and `package-lock.json`.
- **Version bumped to `1.13.8`** in `package.json`, `package-lock.json`, `src/lib/app-version.ts` and `AGENTS.md`.
- **Docs**: `README.md`, `SECURITY.md`, `PRIVACY.md`, `AGENTS.md` and `docs/Moodsift-Local-AI-Engine-Policy.md` describe the relay, its limits, the generated manifest and the privacy flow. The manifest note in `src/data/ai-manifest.json` now reflects real generated data.

### Security
- The relay cannot be turned into an open proxy: the upstream host is never taken from the request, redirect targets are validated on every hop, client credentials and query strings are not forwarded, and only approved repos/revisions are reachable.
- Manifested model downloads are checked against their sizes and checksums; a mismatch fails closed, discards the cached copy and falls through to the next eligible candidate. Unmanifested or unrecorded cached files can be accepted as not verified.

### Fixed
- **`resolve/main/...` requests during model discovery.** Transformers.js 4.3.1 does not pass `revision` to its file-discovery helpers (`get_pipeline_files` → `get_config` / `get_tokenizer_files`) or to its progress metadata probes. Even with `pipeline(..., { revision: <sha> })`, it requested `config.json`, `tokenizer_config.json`, `tokenizer.json`, `generation_config.json` and the ONNX weight at `resolve/main/...`; the strict relay correctly rejected `main`, so loading failed before the pinned component downloads could finish. `src/lib/ai-integrity.ts` now exports `pinModelRequestUrl()` and the tracker's `trackedFetch` rewrites every same-origin request for the candidate's **exact** repository to its full 40-character SHA before fetching (and before integrity parsing). Other repositories, other origins and non-SHA tracker revisions are left untouched, and the relay still rejects `main`, branches, tags and shortened SHAs.
- **Revision-pinning coverage gap.** This checkout has no real-runtime regression test or vendored Transformers.js bundle for the discovery request rewrite. The proxy test does check that the relay rejects `resolve/main/`.

### Not in this release
- No explicit Cloudflare edge-cache layer for `/models/`. Repeat downloads rely on immutable `Cache-Control`; add an R2/Cache API layer separately if download cost becomes a problem.
- No changes to ranking, quiz, storage, settings, or the optional `/api/recommend` route.

### Verification
Run here with Deno 2.9.8: `tsc --noEmit` (TypeScript 7.0.2), `oxlint` 1.89.0 and `vite build` 8.3.5 all clean; the targeted Playwright suites pass (138/138 for proxy, AI engine, integrity and profile storage; 22/22 for appearance with a 300 s timeout — the default 60 s is too short for the 80-keystroke focus test under Deno). Earlier verification also reported 33 Deno tests, but those test files and the vendored runtime are absent from this checkout, so those results cannot be reproduced here. Live checks: Vite dev and preview returned real pinned `config.json` (200), `HEAD` (200) and `Range: bytes=0-15` (206), and rejected a mutable `main` revision (404); a local `wrangler dev` Worker returned the same results, rejected `POST` (405), and stamped COOP/COEP/CSP on the root document. **Not completed:** the full 429-test two-viewport Playwright suite — browser actions are extremely slow under Deno here (about 50 s per UI test), so it was stopped after 25 passing, 0 failing. **Not run:** a full model download, real-device inference, production deployment, or a production-browser test. No production hashes or performance numbers are claimed beyond the generated manifest.

## [1.13.6] — Settings studio redesign (Projection Booth)

Presentation-only redesign of the Settings workspace, following `Moodsift-Settings-Projection-Booth-Redesign-Plan.md`. No preference, storage, AI, search, ranking or taste-memory logic changed; the nine section ids, legacy tab names, auto-save, undo/redo, compare/restore, looks, import/export and scoped resets are untouched.

### Changed
- **Studio shell** (`settings.css`, `settings-panel.ts`): charcoal surface (warm paper in light mode) with amber/copper detail colour built from the live tokens, so every palette and custom accent still works. A header with the studio identity and tagline, and a rail that reads as an index: grouped captions and index numbers (decorative, `aria-hidden` — tab names are unchanged). On phones the rail remains a labelled, scrollable tab row with an edge fade.
- **Editorial pane heads**: each section opens with an index numeral, kicker, title and one-line lede.
- **Fewer cards**: option groups are hairline contact sheets, controls are spec rows (label left, control right), groups use rules and small-caps headings instead of bordered boxes. On phones options become preview-left/text-right rows instead of small two-up tiles.
- **Preview stages** for Cards & layout, Search, Theme and Overview. Each is built once, uses local fictional samples, makes no requests, and is driven by the existing `<html>` data attributes, so changing a setting never remounts controls or moves focus, and Compare with before is shown too. Palettes are now mini-scenes (background, poster, title line, accent button) rather than colour dots.
- **Overview** is a studio home: the two stages, a spec-sheet of current card/style/search choices linking to their sections, and presets with thumbnails showing their own card type, style and search treatment.
- **Readability** gains a live type specimen (font, size, line spacing, content-width measure, contrast).
- **Motion & performance** is ordered from overall movement to optional decorative effects; the motion profile is a row list.
- **AI engine** uses a separate Signal Lab register. The diagnostics card now reads as a test run: question, controls, status, measured facts, what happened, next step. The long privacy/behaviour paragraph moved behind "What this test checks" (text unchanged). Selection is a neutral marker, never a green "ready" light.
- **Taste memory** is visually separated as personal data; **Advanced** states exactly what Reset covers and never touches.
- Selected states use a heavier frame plus a marker, not colour alone; focus rings are drawn inside clipped groups.

### Added
- `tests/settings-studio.spec.ts`.

### Fixed
- Keep controls scrolled into view below the sticky preview stage using its measured height, including after section and text-size changes.

### Not in this change
Motion micro-previews (no autoplay demos were added), new fonts (only the bundled ones are used), and committed screenshot baselines.

### Verification
Run: `npm run typecheck`, `npm run lint`, `npm run build` (all clean). **Not run:** the Playwright suites including the new spec and the axe scans (no browser could be downloaded here), and no visual check in a real browser. Contrast across all palettes/modes is unverified — run `npm test` and review the drawer in each palette before release.

## [Housekeeping — docs and package.json]

### Fixed
- `package.json` listed `@types/node` and `oxlint` twice in `devDependencies`. Duplicate JSON keys are ambiguous, so only the last value was ever used. The duplicates are removed and the values npm actually resolved (`@types/node` 26.6.5, `oxlint` ^1.88.0) are kept, so `package-lock.json` is unchanged. Note: CI runs Node 22 while `@types/node` is 26 — consider aligning them in a separate change.

### Changed
- Documentation brought up to date with v1.13.5: `README.md` (IMDb import, taste-memory controls, diagnostics and checksums, Architecture file list, lint/test steps), `CONTRIBUTING.md` (it said there was no automated test suite), `PRIVACY.md` (compressed storage, taste memory, IMDb, diagnostics, `/api/recommend` off by default), `SECURITY.md`, and the headers of the two `docs/` specs.
- Added `AGENTS.md` with instructions for AI coding agents.

### Removed
- `eslint.config.js`: dead file. The project lints with oxlint (`.oxlintrc.json`); ESLint and typescript-eslint are not dependencies and nothing referenced the config.

## [BUG Fix For v1.13.5]

### Fixed
- Preserve keyboard focus when starting, cancelling or finishing local AI diagnostics, and avoid mode recommendations after network-only fallback failures.
- Keep unreadable taste memory untouched when its aside copy cannot be saved, and reject oversized backup files before reading them into memory.

## [1.13.5] — Local AI diagnostics, model integrity, compressed taste memory, IMDb import

### Added
- **Test on this device** (Settings → AI engine): runs the real local-AI load path in a fresh Web Worker and reports *Passed*, *Passed with fallback* or *Failed* with model, backend, dtype, size, start-up time, integrity state and a readable reason. Progress stages, **Cancel**, **Retry**, an optional format check and a privacy-safe **Copy diagnostic report**. Lightweight / data saver reports that local AI is intentionally off and does nothing else.
- **Auto-recommendation**: when an earlier model fails and a smaller one works, the card offers **Use recommended mode** / **Keep current setting**. The saved mode is never changed silently and never switches to cloud AI.
- **Model checksum verification**: streaming SHA-256 + size verification of every manifested model file through Transformers.js' `env.fetch` hook; mismatches fail closed, discard the cached copy and fall through to the next eligible candidate. States *Verified* / *Not yet verified* / *Verification failed*. `npm run ai:manifest` generates the manifest from the pinned upstream revisions; `npm run ai:manifest:check` is the release gate.
- **Structured per-attempt failure records** (stage, resource origin+path, HTTP status, offline/timeout/CORS/HTTP/network/module/WASM/memory/integrity) replacing "last error only". ONNX WASM asset reachability is probed and falls back to same-version mirrors.
- **Compressed profile storage** (`cinematch.profile.v2`, LZ-String UTF-16, versioned `MOODPROFILE|2|lz-utf16|` record). Lossless; one write path; the v1 key is removed only after the v2 copy is read back and verified; unreadable data is set aside, never deleted.
- **Honest save status**: *Saved on this device* / *Session only* / *Not saved — storage unavailable*, updated from the result of every write.
- **Settings → Taste memory**: counts, storage size (raw vs stored characters), **Pause personalization**, **Export backup** (readable versioned JSON), **Import backup** (preview first; Replace or Merge) and **Erase saved taste memory**.
- **IMDb ratings CSV import** alongside Letterboxd (auto-detected from the header): exact TMDB match by IMDb id, 1–10 → 0.5–5 stars with the original rating, scale and provider preserved; episodes/games and invalid rows are skipped and counted. Re-importing a provider replaces only that provider's earlier import.

### Security / audit
- `undici` override raised to **7.30.1** (patched DoS); `npm audit` reports 0 vulnerabilities; CI now runs `npm audit --audit-level=high`.
- `/api/recommend` is **off by default**: the `ai` binding is commented out in `wrangler.jsonc` (the frontend never calls the route), and the route now fails closed unless the shared `RECOMMEND_LIMITER` binding is configured.
- Requests with more than 40 candidates are **rejected** instead of silently truncated.
- `Content-Security-Policy: frame-ancestors 'self'` is enforced; the full policy ships as **Report-Only** (it could not be validated in a real browser here — promote it after checking the console on the live site).

### Changed
- AI mode descriptions rewritten to match the product table. `src/lib/ai-worker.ts` is now thin wiring; decisions live in the unit-tested `src/lib/ai-engine.ts`.
- Existing tests that read the profile directly were updated for the v2 key; `a11y` scan includes the new section.

### Not in this release
Trakt / Simkl / TMDB-account OAuth connectors, Letterboxd import preview UI, a cached local taste summary, recency weighting, and separate per-provider copies of the same title (one canonical row per title; the last import wins). No AI path receives stored ratings today.

### Verification
Run here: `tsc`, `oxlint`, `vite build`, `npm audit`, and Node unit tests for the AI engine/diagnostics/integrity/SHA-256, Worker route, manifest generator, profile storage/migration/taste-memory/IMDb parser. Settings cards and the `llm.ts` lifecycle were exercised once in a simulated DOM (jsdom). **Not run:** the Playwright browser suites (no browser available), real model downloads/inference, real checksum generation (huggingface.co unreachable here), the deployed site.

## [Bug Fix For v1.13.0]

### Fixed
- Keep result card content visible while pointer effects are active in the Minimal design style.
- Remove the unavailable concept image reference from the visual redesign specification.

## [1.13.0] — Visual direction: card types, design styles, search types, Settings workspace

Implements `docs/visual-redesign-spec.md`, adapted to the 1.12 codebase. Three new, independent, saved choices — **card type**, **design style** and **search type** — change presentation only. They never change what is searched, recommended, scored or stored, and they never override Motion, Reduced transparency, High contrast, text size or the user's own layout settings.

### Added
- **Card type** (`cardType`): *Interactive* (default — quick actions and a short lift on hover or keyboard focus, always visible on touch), *Poster gallery*, *Editorial* (synopsis + a labelled Details button) and *Compact*. One shared card markup; `data-card-type` + `styles/cards.css` decide what shows. Cards now carry a type/genre line, a TMDB rating **only when TMDB has votes**, a bookmark and an Info quick action, and a text-labelled match badge ("94% match").
- **Design style** (`designStyle`): *Cinematic* (default), *Minimal*, *Film journal*, *Glass*, *Neon noir*. Pure decoration through `--ds-*` tokens; Glass is solid under Reduced transparency, High contrast and unsupported `backdrop-filter`; Neon noir lights only the hovered or focused card.
- **Search type** (`searchType`): *Grouped* (default), *Compact*, *Expanded* (with a preview pane) and *Full page* (inline results with All / Movies / TV Shows / People filters showing real counts). Search is now a proper ARIA combobox: `aria-activedescendant`, ↑/↓ wrap, Enter picks, Escape closes and keeps the typed text, "See all results" opens the full view. Loading skeletons, empty and error (with Retry) states; one-character queries make no request; debounce 200 ms; changing the type redraws from cached results with **no new request**. People show an optional "Known for" line taken from the same TMDB response.
- **Settings workspace** replacing the four-tab drawer: *Overview* (summaries, live mini-previews, four starter presets), *Cards & layout*, *Search*, *Theme*, *Readability*, *Motion & performance*, *AI engine*, *Advanced*. Visual option tiles with fictional-data previews; saved looks, custom accent, advanced effects and model details sit in disclosures; export/import is revealed on demand; reset-all lives in Advanced. On tablets and phones the rail becomes a scrolling category row and the panel a full-height sheet.
- **Starter presets** — Cinematic, Minimal, Film journal, Performance — write ordinary preferences (undoable, never touching text size, contrast, transparency, AI mode or your motion profile).
- Section reset for *Search*; *Theme* reset now includes the design style; *Cards & layout* reset includes the card type.
- `tests/design-options.spec.ts`, new axe scans for every Settings section, search type, card type and design style, and `mockSearchResults()` / `openSettings()` fixtures.

### Changed
- The dialog is titled **Settings**; the header button keeps its "Appearance settings" label. `openAppearancePanel()` accepts the new section ids and still accepts the old tab names.
- The poster-wide click target on cards is no longer a tab stop; the title link and the Details/Info action cover keyboard and screen-reader use.
- Card entrance stagger is 24 ms per card, capped after ten, and no longer pins the card's transform, so hover/focus lift actually applies.
- Existing tests were updated for the new Settings structure (tab names, disclosures, Advanced-section reset/export/import) and to scope `combobox` lookups to the command menu now that search is a combobox.

### Notes
- *Minimal* removes decorative glow and shadow; pointer tilt remains governed by **Motion & performance → Poster tilt** (the Minimal and Performance presets turn it off), so an explicit motion choice is never silently overridden.
- The concept image referenced by the spec (`docs/assets/moodsift-visual-redesign-reference.png`) was not part of the supplied archive.

## [1.12.0] — Landing gallery

### Added
- **Popular-titles gallery on the landing page.** With a TMDB credential, the hero's static sample card is replaced by a centre-focused poster deck of eight currently popular movies and series (four of each, interleaved, ordered by TMDB popularity). It is clearly labelled *Popular picks · Not personalised* — nothing is scored against your taste, and no match percentage is shown.
  - **Gestures:** drag or swipe the deck (a card tracks the pointer directly, then settles with a small spring); a drag past ~22% of the gallery width — or a quick flick — moves exactly one title. Vertical movement stays a normal page scroll. Tap a side poster to bring it forward; tap the centre poster or *Explore title* to open it in the existing title-search flow.
  - **Controls:** previous/next buttons, a dot pager (a labelled button per title), `←` `→` `Home` `End` while focus is inside, and a polite screen-reader announcement ("3 of 8: Title, year, movie"). Inactive posters are hidden from assistive technology and are never tab stops.
  - **Ambient backdrop:** a blurred, theme-masked backdrop cross-fades behind the deck (poster art as the fallback; plain gradient if neither loads) and never blocks the poster change.
  - **Idle auto-advance** every ~7 s, with a visible Pause/Resume button. It stops for hover, keyboard focus, drag, a hidden tab, an off-screen gallery, Pause, and reduced motion, and waits ≥ 8 s after any manual interaction.
  - **Motion:** follows Appearance → Motion *and* `prefers-reduced-motion`, live. Full = tilt, parallax and spring; Subtle = shorter and gentler; Off = no tilt, parallax, rebound or autoplay, with instant changes.
  - **Cost:** one `/discover` request per media type (two in total, through the existing cached/retrying TMDB client), cancelled if you leave the page; a skeleton with the final footprint reserves the space so nothing shifts.
  - **Fallbacks:** no TMDB key → no request and the static sample card, exactly as before; request failure or nothing usable → the sample card; a single title → a static card with no dead controls; a missing poster → an initial-letter tile.
- `getLandingShowcase()` in `src/lib/tmdb.ts`; `chevronRight`, `play` and `pause` icons.
- `tests/landing-carousel.spec.ts` (data/loading, fallbacks, navigation, keyboard, gestures, touch, motion preferences, autoplay with a paused fake clock, cleanup/cancellation, and a layout matrix from 1440 px to 320 px). `playwright.config.ts` now also serves a second, key-less build so the "no credential → no request" case is tested for real.

### Fixed
- A mostly-vertical mouse drag that ended over the same poster could still count as a click; any drag, in any direction, now suppresses the click (a plain tap still works).

### Known, unchanged
- At a 320 px viewport the page header's action buttons extend ~23 px past the viewport edge (pre-existing; not caused by the gallery).

## [1.11.0] — Moodsift: redesign + rebranding

CineMatch is now **Moodsift** (the old name was too common to be findable). Live at <https://moodsift.adj189.workers.dev/>.

### Changed — rebranding
- **New name everywhere:** app header, page title and meta description, Open Graph/Twitter tags, appearance-export error text, the "Moodsift Default" font pairing, Worker prompt, `package.json` (`moodsift`, version `1.11.0`, lockfile), `wrangler.jsonc` (`name: "moodsift"`, which is also the `workers.dev` subdomain), and every doc (README, CONTRIBUTING, PRIVACY, CREDITS, the local-AI policy).
- **Docs file renamed:** `docs/CineMatch-Local-AI-Engine-Policy.md` → `docs/Moodsift-Local-AI-Engine-Policy.md` (links updated; a stray upload-link line at the top of the file removed).
- **Storage keys deliberately unchanged** (`cinematch-appearance:v1`, `cinematch-local-ai:v1`, `cinematch.profile.v1`, `cinematch-region`, `cinematch-looks:v1`, `cinematch-vibe:v1`, and the `cinematch-appearance` export tag). They are internal identifiers; renaming them would silently wipe existing ratings, watchlists, looks and settings. Existing profiles and appearance exports carry over untouched.

### Added — new visual identity
- **New logo:** an iridescent liquid-chrome four-point star, replacing the film-sprocket badge. Shipped as a background-removed transparent PNG (`public/logo-transparent.png`, plus a 96 px header mark `logo-96.png`) and a normal dark-background PNG (`public/logo.png`). Full-resolution masters of both live in `assets/brand/` (not served).
- **Favicon and app icons:** `favicon-32.png`, `apple-touch-icon.png` (opaque tile, since iOS fills transparency with black); the old `logo.svg` / `favicon.svg` are removed.
- **Social preview:** `og-image.png` (1200×630) with Open Graph and Twitter card tags pointing at the new site.
- **Boot loader** now pulses the logo instead of showing a generic spinner (still pre-paint, still themed from the stored palette).

### Changed — docs
- **README restructured into categories:** Overview, Features (Discover · Explore a title · Personalize · Refine results · Appearance · On-device AI · Privacy), Tech stack, Getting started, Configuration, Architecture, Deployment, Testing, Roadmap and Project info. Content is preserved; the "why it used to fail" history now sits under Architecture.

### Fixed
- **A rated title went blank.** Rating a result re-curated the grid after the debounce, and rated titles are (correctly) excluded from the scoring pool — so the card you had just rated disappeared and left an empty slot, and with a narrow filter the whole grid could end up empty. The most recent rated titles (up to 6) now stay on screen with their stars filled, merged in match order with the fresh picks. Covers both the card star row and the detail sheet. Regression test added in `tests/regressions.spec.ts`.
- On-device AI selects WASM directly when a WebGPU adapter lacks `shader-f16`, which the configured GPU models require.
- Clarified that titles, quiz answers, and prompts stay on-device for AI processing, while runtime and model download hosts receive request metadata including the user's IP address.

### Dependencies
- `vite` 8.3.1 → 8.3.4, `@playwright/test` 1.56.0 → 1.64.1, `@axe-core/playwright` 4.10.2 → 4.14.0, `wrangler` 4.148 → 4.151.1, `oxlint` 1.87 → 1.88.0, `@types/node` 22.15 → 22.20.5 (kept on the 22 line to match the Node 22 used in CI and Cloudflare builds). `package.json` and `package-lock.json` are in sync; `npm audit` reports 0 vulnerabilities.
- Unchanged on purpose: `typescript` (7.0.2), Fontsource packages (5.3.0) and the `sharp` override are already at their latest releases; the `undici` override stays pinned at 7.30.0.

### Notes
- `wrangler.jsonc` now names the Worker `moodsift`. A Worker with that name needs its own `VITE_TMDB_TOKEN` (and optionally `VITE_OMDB_KEY`) build variables; the old `cinematch` Worker can be deleted once the new one is verified.
- The GitHub link in the header still points at `ADJ189/Cinematch`; GitHub redirects renamed repositories, so renaming the repo later is safe.

## [1.10.3] — Local AI review fixes

### Fixed
- A slow download is no longer abandoned as "stalled" while bytes are still arriving: the worker sends a throttled activity heartbeat independent of the displayed percentage (including at the 99% cap).
- An open AI engine panel now follows a mode change made in another tab, and releases that subscription when the panel closes.
- Output check: a standalone "No." is a sentence end, so `No. It is tense and dark.` is rejected; "No." before a number (`No. 1`) is still treated as an abbreviation.

## [1.10.2] — Local AI optimizer

Policy: [`docs/Moodsift-Local-AI-Engine-Policy.md`](docs/CineMatch-Local-AI-Engine-Policy.md). Ranking is unchanged and deterministic; local AI only rewords the supplied reasons. Cloudflare Workers AI is deferred — `/api/recommend` is untouched and not called by the frontend.

### Added
- **Settings → AI engine** with four modes — Best quality, Balanced (default), Fastest, Lightweight / data saver — stored under `cinematch-local-ai:v1`, independent of appearance (appearance reset, undo, looks and export never touch it). Data saver imports nothing and downloads nothing.
- Resource-first model choice (`ai-policy.ts`): Qwen2.5-0.5B, SmolLM2-360M and SmolLM2-135M at pinned Hugging Face revisions, exact backend/dtype per candidate (`q4f16` WebGPU, `q8` WASM). Low-resource and unknown-memory devices never automatically attempt Qwen.
- Staged loading status (checking device → runtime → download % → starting → quick check) and the chosen model, backend, dtype and approximate weight size once ready.
- Start-up smoke check: a model is only reported ready after a deterministic test generation returns usable text; otherwise it is disposed and the next candidate is tried.
- Strict output checks (one sentence, ≤ 20 words, no preamble/refusal/list/markdown). These verify format, not facts.
- Unit and browser tests for settings persistence, hostile stored values, data-saver (no worker, no model/CDN requests), failed load fallback, candidate order and output validation.

### Changed
- Generation is deterministic (no sampling) and serialised by a worker-side queue; cards update one at a time as each sentence completes, and a card with no usable sentence keeps its original reasons (previously a failed sentence collapsed the reason list into one joined line).
- Load timeout is now inactivity-based (120 s of silence) with a 20 min ceiling, instead of 60 s total; a generation timeout (30 s from when decoding starts) ends a wedged worker.
- Cache is bounded (150 entries), keyed by model + `movie:`/`tv:` key + summary, and cleared when the mode changes. Changing the mode resets the worker.
- Results and search buttons stay in sync with engine state, including across screens; in data saver the button opens the AI engine setting.

## [1.10.1] — Review fixes

### Fixed
- Command menu "Search titles for…" now works while the search page is already open (the screen consumes new targets itself) and no longer replays an old query later.
- `?` no longer opens shortcut help on top of the compare dialog or a detail sheet.
- Appearance drawer: applying/deleting a saved look no longer drops keyboard focus (the list is only rebuilt when looks change, and focus is handed to the equivalent control).
- Focus trap skips roving-tabindex options parked at `-1`, so Tab enters each grouped control once and arrow keys keep their purpose.
- Compare buttons are tracked in one self-pruning registry, so cards removed by "Different picks" are released immediately rather than lingering and repainting.
- "Compare with before" now also drives the hero particle canvas (and every JS-resolved effect) from the previewed preferences, not just the CSS.

## [1.10.0] — Theme Studio, compare, command menu, tests

### Added
- **Theme Studio:** up to three named *looks*, versioned appearance export/import (strict schema — unknown keys or out-of-list values reject the whole file; no ratings or profile data ever included), "Compare with before" preview, "Restore previous", undo/redo across all of it.
- **More layout & effect controls:** results layout (poster grid / spotlight / compact list), poster labels, shadows, grain; advanced effects (particle density, connection lines, pointer response, click pulse, poster tilt, hover glow, transition intensity). Everything is bounded, adapts *down* on touch/low-power, and Off always wins.
- **Artwork ambience:** a confined halo around your top pick tinted from its poster, with a safe fallback when the image can't be read. Decoration only.
- **Compare shortlist:** pick 2–3 results, compare side by side (type, year, genres, TMDB rating, match reasons; unavailable fields say so rather than guessing). Keyboard- and screen-reader-operable; swipeable on phones.
- **Command menu** (Ctrl/Cmd+K or "/") and shortcut help ("?") with documented conflict rules (never while typing, never on top of another dialog).
- Shared-element poster → detail transition and a one-time top-pick light sweep (both progressive, off with Motion: Off / Minimal).
- **Playwright + axe test suite** (desktop & mobile Chromium) and a CI job; opt-in visual-regression specs.
- Worker: best-effort in-memory rate limit when the Cloudflare binding isn't configured, `Retry-After`, and a timeout on the AI call.

### Fixed
- **Muted/accent text below WCAG AA** in several light palettes (found by axe): all palettes now keep secondary/muted text ≥ 4.5:1 and accent text ≥ 4.6:1 on page, surface and tinted surfaces.
- **Rating-card stars overflowed and overlapped** at 125% text; the results page could scroll sideways at large text + wide width.
- **A choice made just before reloading or closing the tab could be lost** to the save debounce; saves now flush on page hide.
- Focus trap now moves explicitly across dialog + toast; failed Letterboxd lookups no longer erase an earlier import.
- Custom-accent warning also covers accents too close to the page colour.

## [1.9.0] — Appearance system, hero redesign, correctness fixes

### Added
- **Appearance drawer** (header → sliders icon): System/Dark/Light, 8 hand-tuned palettes (each with separate dark and light maps, contrast-checked), custom accent with a contrast warning, 8 self-hosted font pairings, text size, line spacing, content width, density, poster size, card corners, soft-glass surfaces, high contrast, reduced transparency, motion profile and hero-particle level. Live preview, auto-save, undo/redo, per-section and global reset (appearance only — never ratings or watchlist), "Surprise me", a one-time skippable "Choose your vibe".
- **Landing hero redesign:** product-as-artwork sample match card (CSS only), calmer layout, phone-first CTA, honest copy.
- **One ambient canvas** (`ambient.ts`) replacing the CPU fluid solver: pauses when hidden/off-screen, capped DPR and particle count, pointer response only in Interactive mode on a hover pointer, fully torn down on leave.
- **Toasts** with Undo for watchlist/appearance actions; View-Transition screen changes (plain swap where unsupported or motion Off); scroll-to-top and heading focus on navigation.
- Fonts are bundled (Fontsource) — **no Google Fonts requests**; only the default pairing loads on first paint.

### Fixed
- **Movie/TV identity collisions.** TMDB reuses numeric ids across movies and shows, so a rating, watchlist entry or "already seen" filter for one could hit the other. Everything now keys on `movie:123` / `tv:123` (ratings, history, watchlist, engine, caches, DOM selectors).
- **"Who's watching" did nothing.** The quiz collected it but nothing used it; it now tilts genre/vibe weights (family away from horror/dark thrillers, friends toward comedy/adventure, date toward drama/warm).
- **Re-importing a smaller Letterboxd export left stale ratings steering results.** The latest import now replaces the previous imported library; ratings you gave in the app are never touched.
- **Landing could stay dimmed** after leaving a lazy screen mid-load; **ambient loop could start after you had already left** the landing screen.
- Search: a title chosen elsewhere in the app (pending title target) was ignored.
- Open detail sheet is closed when its screen unmounts; stale async re-curation can no longer overwrite a newer one.
- Misleading "offline demo mode" warning replaced with an accurate missing-TMDB-key message.
- Profile popover: Escape, `aria-expanded`, focus handling; logo no longer reloads the page; light-mode primary-button text contrast.
- CI: duplicate `permissions` key removed; Node 22.

## [1.8.0] — Audit fixes, security hardening, cinematic redesign

### Security
- **undici → 7.30.0** (npm `overrides`, lockfile regenerated). Clears all six reported advisories (the BalancedPool TLS bypass is fixed from 7.29.1; 7.30.0 is the newest 7.x). `npm audit` reports 0 vulnerabilities. undici is a dev-only transitive dependency of `wrangler`, so nothing ships to browsers.
- **`/api/recommend` hardened:** same-origin only (wildcard CORS removed), 16 KB body cap, strict allow-list input schema, de-duplicated/validated model output (every candidate returned exactly once), generic client errors (provider text and raw model output now stay in server logs), optional per-IP rate-limit binding.
- **COEP `require-corp` → `credentialless`.** Keeps the page cross-origin isolated for the on-device AI without blocking third-party TMDB images; also adds `nosniff` and a referrer policy to asset responses.

### Fixed
- **movie + sitcom returned zero candidates** (both media types disabled). Sitcom now forces series.
- **TMDB outages looked like "No matches."** Discovery and similar-title lookups now distinguish "every request failed" (retryable outage state) from a genuinely empty result, which offers a one-click "Broaden my matches".
- **Lazy-screen import failure left the app stuck loading.** Now shows a retry/reload state, with one guarded automatic reload for stale-chunk-after-deploy.
- **Theme storage could crash startup** in storage-blocked browsers; all storage goes through `src/lib/storage.ts`.
- **Profile JSON is now schema-validated** field by field; corrupt rows are dropped instead of trusted.
- **Match % is absolute.** It used to be min/max-scaled per batch ("92%" meant "top of this batch"). Now a fixed calibration curve, so the same title/taste gives the same % across searches. A separate relative `rankPct` is kept for ordering.
- **External (OMDb) ratings now influence ranking.** The top candidates are enriched (bounded concurrency, cached) before the scoring pass instead of after selection.
- **Letterboxd import rewritten:** the whole export (most recent 400 rows) is resolved on TMDB by title + year, half-star precision is kept, results are de-duplicated by TMDB id and persisted to the profile, all of it calibrates the engine, and a summary reports imported / matched / unidentified.
- **People/cast feature is wired end to end:** cast & director row in the detail sheet, person results in search, person pages, and the pending-search handoff.
- Search requests are cancellable (`AbortController`); landing avatar honors the chosen emoji; landing copy says seven questions and no longer overclaims privacy; demo mode makes no TMDB poster lookups; streaming availability says when it fell back from your region; fluid canvas pauses when off-screen; search no longer autofocuses on touch devices.
- **Accessibility:** detail view is a real dialog (focus moves in, Tab is trapped, Escape closes, focus returns, `aria-labelledby`); poster/title controls are real buttons with visible focus; reduced-motion removes movement instead of shrinking durations to 1ms.

### Changed (design)
- Landing: new headline/CTA, staged entrance, trust line, spotlight + grain backdrop.
- Quiz: slide transitions (reverse on Back), option stagger, selection pulse, dot progress with stage labels.
- Results: real-progress loading steps, featured #1 pick, themed shelves (Strong matches / Hidden gems / Worth a stretch), match meter with confidence label, "why it matched" chips, poster hover choreography, "Give me another".
- Detail view: "Why this recommendation?", cast row, bottom sheet on mobile.
- New design tokens: shadows, glows, focus ring, spacing scale, motion levels.

### Review follow-ups (also in 1.8.0)
- Letterboxd matching no longer sends TMDB's `year` filter (it hid films dated one year off); the ±1-year check now runs on unfiltered results, exact year preferred.
- A rating is counted once: titles that are both a seed/result rating and in the saved history are no longer applied twice.
- Taste affinities are saturated and large imported libraries are down-weighted, so heavy imports can't push every title to the top of the match curve (curve re-fitted).
- Search: an older person/title response can no longer overwrite a newer selection.
- Quiz: Back during the post-answer pause cancels the pending submit; the timer is cleared on leaving the screen.
- Results: OMDb lookups have a 3.5s timeout and a 6s overall budget, so a hung request can't block the first batch.
- Stale-chunk reload guard is reset only after a lazy screen actually loads, so a persistent failure shows the retry screen instead of reloading repeatedly.
- `/api/recommend` enforces the 16 KB cap while streaming the body (stops reading at the limit) rather than after buffering it.

- Import down-weighting now applies only to *imported* entries; ratings the person gave in the app in earlier sessions keep full weight regardless of library size. An import also no longer overwrites a rating the person gave themselves for the same film.
- Letterboxd matching considers the whole TMDB result page and searches in stages (stated year → unfiltered → adjacent years), so a title with many namesakes still resolves to the right film.

### Not changed (still open from the audit)
Watched/Not-for-me feedback, Tonight mode, Group Match, provider-aware filtering, browse collections, IMDb import, unit/E2E tests, and the shared-element poster transition are larger features and are not in this release.

## [1.7.1] — Lint and Lighthouse CI

### Added
- **oxlint.** Config in `.oxlintrc.json`, scripts `npm run lint` / `npm run lint:fix`. Chosen over ESLint/`typescript-eslint` because `typescript-eslint` hard-fails against TS 7's native compiler (no programmatic API yet — confirmed via live testing, known unresolved upstream gap pending TS 7.1); oxlint has no dependency on the `typescript` package so it's unaffected and needed no workarounds. Runs clean (0 findings) against the current codebase.
- **Lighthouse CI.** `lighthouserc.json` runs three headless-Chrome passes (desktop preset) against the built `dist/` and asserts on the four category scores only — accessibility is a hard `error` gate at 0.9, performance/best-practices/SEO are `warn` at 0.85–0.9. (Deliberately not the `lighthouse:recommended` preset, which also hard-asserts individual diagnostic-only audits.)
- **Two CI workflows:** `.github/workflows/ci.yml` (typecheck → lint → build, Node 22) and `.github/workflows/lighthouse.yml` (`treosh/lighthouse-ci-action` against the build).

## [1.7.0] — Manual streaming region, contributor docs

### Added
- **Region picker for streaming availability.** `getWatchProviders()` used to silently guess your country from the browser's locale and never let you change it — wrong for a browser locale that doesn't match where you actually subscribe, checking availability somewhere you're traveling to, or a household with multiple regional accounts. A new `region.ts` persists an explicit override (or falls back to the old locale guess) across ~50 JustWatch-covered countries; a dropdown next to the provider logos (search hero + results detail modal) lets you switch instantly and re-fetches for the new region. `providers-ui.ts` now exports `mountProviders()`, which owns the whole fetch → render → refetch-on-change lifecycle, replacing the old pattern of each call site fetching providers itself and calling a pure row-builder.
- **CONTRIBUTING.md, CODE_OF_CONDUCT.md, CREDITS.md, PRIVACY.md.** The README already had a short "Contributing" section and SECURITY.md already covered vulnerability reporting; these fill the remaining gaps a public repo's community-health checklist expects — a fuller PR/dev workflow doc, a Contributor Covenant code of conduct, attribution for the data sources and libraries this project depends on, and a plain-language explainer of what is and isn't collected (short version: nothing leaves the browser except the direct TMDB/OMDb API calls needed to fetch and score titles).

### Roadmap note
Letterboxd *review text* (not just star ratings, which `letterboxd.ts` already imports) is scoped for a future update — see the README's Roadmap section. Not part of this release.

## [1.6.0] — Search actors/directors, cast & crew, person pages

The Jellyfin/Plex "click a cast member to see their other work" pattern,
built on top of what 1.5.0 added. Jellyfin itself is a self-hosted media
*server* (C#/.NET, scans a local library) — a fundamentally different
architecture from this client-only, no-library TMDB app, so there's no
literal code to port. What carried over is the actual UX pattern, backed
by TMDB's own person/credits data instead of a local library scan.

### Added
- **Search people, not just titles.** The search screen now runs a title search and a person search (`/search/person`) together — search "Denis Villeneuve" or "Zendaya" as directly as a movie title.
- **Person pages.** Photo, department, birthday/place of birth, a short bio, and a "Best of {name}" grid — their combined filmography (`/person/{id}/combined_credits`) ranked by rating with a vote-count floor (same reasoning `discoverCandidates()` already applies elsewhere, so a one-review 9.8 short doesn't outrank a broadly-loved title).
- **Cast & crew on every title.** Both the search screen's title hero and the quiz-results detail modal now show the top-billed cast and director(s)/creator(s) (`getCredits()` — director comes from the crew list for movies, from TMDB's separate `created_by` field for TV, which genuinely differ, not an oversight). Click anyone to jump straight to their person page — from the results modal, that means closing the modal and switching to the search screen already loaded on that person, via a new `store.openInSearch()` navigation helper.
- **`getTitleDetails()`** in `tmdb.ts` — resolves a bare (id, type) to a full title, needed when navigation only carries an id (e.g. jumping to a title from someone's filmography).

### Changed — code quality
- **Extracted `src/lib/rating-ui.ts`.** The watchlist-toggle button and 5-star rating row were byte-for-byte duplicated between `results.ts` and `search.ts`; both now import one shared implementation.
- **Extracted `src/lib/credits-ui.ts`** for the same reason, shared between the search hero and the results modal.
- Net effect: two more real features shipped with *less* net duplication than before, not more — the shared-module pattern from 1.5.0 (`providers-ui.ts`) is now applied consistently rather than each new feature growing its own copy of card/button-building code.

## [1.5.0] — Title search + real similarity data, streaming availability, more avatars

### Added
- **Search screen (`src/screens/search.ts`).** Search for a specific movie or show and see what's actually similar to it. Deliberately *not* run through the quiz-calibrated engine — people's taste isn't the same every session, so a single title's similarity is better answered by TMDB's own data than by re-scoring it against stated quiz preferences from a different visit. `getSimilarTitles()` in `tmdb.ts` merges `/recommendations` (collaborative filtering — what people who engaged with this title also engaged with) with `/similar` (genre/keyword/cast overlap) as a fallback for titles where recommendations data is thin.
- **Streaming availability**, originally slated for a later v1.4.5 — feasible to include now, so it shipped here instead. `getWatchProviders()` pulls TMDB's JustWatch-sourced region data (guessed from the browser's locale, falling back to US) and renders stream/rent/buy provider logos with a link to full availability. Shown on the search screen's hero and, for consistency, on the quiz-results detail modal too — loaded asynchronously so it never blocks the rest of the detail view from rendering. Always paired with a "full availability" link, never presented as a standalone play action, since JustWatch/TMDB data isn't guaranteed complete or current.
- **On-device AI now also summarizes search-similar picks.** The same local model used to rewrite quiz-result reasons into one sentence (`explainPick()`) is reused here with a similarity-specific prompt instead of a quiz summary — "use AI to summarize/precise the recommends" is the same underlying feature applied to a second context, not a second AI integration.
- **More avatar options.** The color palette grew from 7 to 11, and a small picker for a curated, film-themed emoji set (🎬🍿🎭👾🐉🚀🔮🕵️👻🦇🧙📼) was added to the profile popover — pick a color, an icon, or both. The plain initial-letter avatar is still there as the default/fallback, never required to change.

### Changed — performance
- **Screens are now lazily loaded.** Landing is the only screen bundled into the initial script; quiz/rating/results/search each became a separate chunk, fetched on first navigation to that screen. Initial JS dropped from ~17.4 kB gzip to ~9.5 kB gzip — meaningful for the (common) case of someone previewing the landing page and leaving, who now never downloads the search screen's TMDB-similarity/watch-provider code at all.
- **`tmdbFetch()` now caches by request URL and de-dupes in-flight requests.** Reopening a detail modal, retyping a search you already ran, or two UI elements requesting the same title's watch providers in the same render all used to mean duplicate network calls; they now resolve from a session-lifetime cache (bounded to 300 entries) or collapse into the one request already in flight.
- **Extracted `src/lib/providers-ui.ts`.** The watch-providers row was on track to become two near-identical implementations (search screen + results modal); it's a single shared module instead.

### Scope note
File count is up (`search.ts`, `providers-ui.ts`, `search.css` are new — see the README's file list for the full upload manifest). The per-option emoji on the quiz screen are still untouched, same reasoning as 1.4.1.

## [1.4.1] — Custom icon set, warmer light theme

A continuation of 1.4.0's "closer to seriesgraph.com" pass — this part is
the visual craft layer on top of last version's functional one (local
profile, watchlist, hover preview).

### Added
- **`src/lib/icons.ts`** — a small custom inline-SVG icon set replacing the emoji chrome that was scattered through buttons and badges (🔀🌙☀️🍅Ⓜ️⭐✕ℹ️). Emoji render inconsistently across OS/browser (different weight, color, sometimes a completely different silhouette); a custom set inherits `currentColor` so it themes for free and reads as considered rather than default. Wired into the theme toggle, shuffle/back/close buttons, rating badges, the results note banner, and the empty-state actions.
- Rating rows (hover preview + detail modal) now use a middle-dot separator between icon+label pairs (`⭐ 8.4 · 🍅 91% · IMDb 8.2` → the same idea, rendered with the new icons) — a small nod to the "eps · rating · votes" chip style used on seriesgraph.com's show pages.

### Changed
- **Light theme is warmer.** The neutral canvas (backgrounds, surfaces, borders) shifted from a cool violet-tinted white to a warm cream/paper base — closer to the editorial, poster-forward feel of sites like seriesgraph.com, whose own `theme-color` is a warm `#f4eff0`. The violet/cyan/amber accent colors are unchanged; only the neutral canvas underneath them moved warm, since that's what was reading as "generic dark-app light-mode" rather than a considered light theme.
- `theme-color` meta (static in `index.html` and the JS-driven update in `src/lib/theme.ts`) both updated to match.

### Scope note
The per-option emoji on the quiz screen (mood/era/company/etc.) were left as-is — replacing dozens of option icons is a much larger, separate pass, and unlike the button/badge chrome, playful per-choice emoji in a quiz UI is a reasonably normal pattern rather than a polish problem.

## [1.4.0] — Local profile, watchlist, richer result previews

Moves the app from "everything resets when you close the tab" toward the
seriesgraph.com-style feel of a site that remembers you — without adding a
backend, a password, or anything that leaves the browser.

### Added
- **Local profile (`src/lib/profile.ts`).** A localStorage-backed identity — display name, avatar, and a full rating history — created automatically on first visit, no signup. Framed honestly in the UI as exactly what it is: on-this-device only, nothing synced, nothing sent anywhere. Falls back to session-only behavior (rather than crashing) if the browser is blocking storage (private mode etc.), and says so.
- **Ratings persist across sessions**, both from the calibration screen and the results screen. Closing the tab no longer resets your taste profile.
- **The engine now uses that whole history, every run.** Every previously-rated title (not just this session's) is fed into `engine.processResultRating()` before scoring, and excluded from ever being re-recommended — so a returning user's very first batch is already informed instead of a cold start every time. This is the concrete version of "let the AI use more data."
- **Watchlist.** A bookmark toggle on every result card and in the detail modal, a persistent watchlist panel in the header's profile popover (reachable from every screen), stored in the same local profile.
- **Hover/click info preview.** Hovering a result poster now reveals a quick-glance panel — synopsis snippet + TMDB/RT/IMDb ratings — using data already on the card (no extra fetch). Clicking still opens the full detail modal (cast-level synopsis, full ratings breakdown, trailer link, watchlist toggle, rate). Touch devices skip straight to the tap-through modal since there's no hover state to reveal the panel in.
- A landing-screen "Welcome back" banner for returning profiles, showing how many titles have been rated on this device and swapping the CTA to "Get fresh picks."

### Changed
- Landing page eyebrow copy updated from "no account" to "no server account / nothing leaves your device untracked" — still accurate (there's genuinely no backend or sync), now precise about what the local profile is.

### Scope note
This is the functional core of the "make it feel like seriesgraph.com" ask — persistence, a watchlist, richer previews. A full visual pass (new type scale, poster-wall layouts, a broader custom icon set matching that specific editorial look) is a separate, larger design pass and wasn't attempted wholesale here to avoid a half-finished reskin sitting on top of a half-tested one.

## [1.3.0] — Worker migration, three real bug fixes, resilience pass

### Fixed
- **On-device AI failed with "unavailable/error" on most devices.** Root cause: `ai-worker.ts` manually pointed `wasmPaths` at `@huggingface/transformers`'s own CDN dist folder to "pin" the WASM source — but that folder only ships a JS glue file, not the actual `.wasm` binaries (those live in the separate `onnxruntime-web` package, at a specific version transformers.js resolves internally). Every WASM-tier load 404'd on the binary fetch, which is most devices — WebGPU is the minority path. Fixed by not overriding `wasmPaths` at all; the library's own default is version-correct by construction. Also added a real `navigator.gpu.requestAdapter()` check instead of trusting `'gpu' in navigator` (true even with no usable adapter behind it), and gated multi-threaded WASM behind `self.crossOriginIsolated` (it needs `SharedArrayBuffer`, which throws without COOP/COEP headers — see "Changed" below for where those now come from).
- **Selecting an era (e.g. "Classic — pre-2000") could still surface newer titles.** `engine.ts` only applied era as a soft +12/-4 score nudge; TMDB's server-side date filter isn't airtight (re-release dates, missing region, occasional bad data), and a strong genre/vibe match could outscore the penalty regardless. Era is now hard-filtered in `engine.getResults()` before scoring — the era you pick is the era you get.
- **Recommendations "ran out" after rating just a few results.** Every rating triggered a debounced `rescore()` that excluded everything already in `shownIds` — which, for a narrower filter combination, could already cover the entire fetched pool after only 2-3 ratings. The next rescore silently returned an empty array and got rendered as-is: no fallback, no message, just a blank grid. Replaced with `ensureBatch()`, which escalates through fallbacks — retry ignoring the shown-set, pull a later TMDB page window, drop Precise mode's match floor, and only as a last resort show the pool's best titles again — surfacing an honest note (`.results-note`) whenever it had to compromise, and a real inline empty-state card (with "Different picks" / "Adjust answers" actions) in the true last-resort case instead of ever leaving the grid blank.

### Changed — architecture
- **Migrated from Cloudflare Pages to a genuine Cloudflare Worker.** `functions/api/recommend.ts` (a Pages Functions convention) is now `worker/index.ts`, a real `fetch` handler: it serves `dist/` via the `ASSETS` binding for everything except `/api/recommend`, and stamps `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` onto every response. Those two headers are what actually make `self.crossOriginIsolated` true, which is what unlocks the multi-threaded WASM fast path referenced above. `wrangler.jsonc` now declares `main` (previously assets-only) and keeps the same Worker name so redeploying doesn't orphan the existing project's Cloudflare variables. `wrangler` was also missing from `devDependencies` despite `wrangler.jsonc` existing — added, along with `worker:dev` and `deploy` scripts.
- `tsconfig.json` now typechecks `worker/` — the old `functions/` directory was never actually covered by `tsc --noEmit`, so a break there could ship silently.
- `package.json` version corrected to track this changelog (it had drifted to `3.2.0` against a `1.2.0` changelog top).

### Added
- Small, targeted motion in the two places users actually watch: the match% badge on each result card now pops in on render, and a star pops on fill — both via the existing `--dur-fast`/`--ease-spring` tokens, so `prefers-reduced-motion` still disables them for free.

## [1.2.0] — Adaptive quiz, genre-weighted calibration, resource-aware AI, perf pass

### Fixed
- **On-device AI still failed on some devices/networks.** A single hardcoded CDN and a single model repo meant any one of: that CDN being blocked by a network/proxy, a transient CDN outage, or that specific Hugging Face repo being briefly rate-limited, took the whole feature down. `ai-worker.ts` now tries a short list of CDNs for the library itself and a short list of model repos per resource tier, in order, until one combination actually finishes loading. WASM execution is now explicitly multi-threaded (sized to leave one core free for the UI) instead of single-threaded.
- **Posters appearing not to load.** Cards used to sit as blank/empty boxes with no feedback while a poster image was still in flight. `dom.ts`'s new `buildPosterImage()` keeps a visible skeleton shimmer until the image actually finishes decoding, then crossfades it in; a failed image falls back to a letter placeholder instead of staying blank. Off-screen posters use native lazy-loading so they don't compete with the first results batch for bandwidth.
- Recommendations no longer stall on a cold connection: TMDB requests now carry a 9s timeout + one retry (`tmdbFetch`), instead of an in-flight request hanging indefinitely on a flaky mobile network.

### Added
- **Resource-aware model selection.** `ai-worker.ts` picks a tier (model + quantization + device) from `navigator.deviceMemory`, `hardwareConcurrency`, WebGPU availability, and mobile detection — a 16-core desktop with a GPU and a budget phone no longer get the identical request.
- **Genre-weighted taste calibration** (`src/lib/rating-pool.ts`). Picking a mood in the quiz now pulls ~75% of the rating step's titles live from TMDB in that genre (diversified by vibe, capped by vote count), instead of always showing the same fixed 15 regardless of answer.
- **Adaptive quiz.** The vibe question filters out options that would directly contradict the mood just picked (e.g. "horror" removes "light & fun" / "feel-good"); previously-selected options are highlighted when navigating back.
- **Anime / cartoon / sitcom as their own dimension** — a new `contentType` quiz question, separate from mood/tone, mapped to TMDB's Animation genre (split into anime vs. cartoon by original language) and TV Comedy for sitcom (which also forces series-only, since "sitcom movie" isn't a meaningful TMDB query).
- **Precise / Grouped results toggle** — Grouped is the original wide, forgiving pool; Precise holds results to a 68%+ match floor and returns fewer, tighter picks.
- **Debounced in-place rating.** Rating a result card updates its stars immediately but waits ~1.6s (resetting on each new tap) before re-curating the grid, with a "Curating your picks…" indicator — avoids a full re-render on every single click during a quick rating streak.
- Boot-time loading spinner (inlined critical CSS in `index.html`, dismissed by `main.ts` once the first screen mounts) for the gap between first paint and the JS bundle finishing parse/exec on slower connections/devices.
- `preconnect` hints for the TMDB API and image CDN.

### Changed
- The landing page's fluid background sim now runs at a lower grid resolution on mobile or ≤4-core devices — it's CPU-bound Canvas2D, not GPU work, so full resolution was a real jank/battery cost on phones.
- Results toolbar restructured: the mode toggle is now a visually distinct segmented control instead of competing with action buttons in one row; buttons stack full-width on screens under 640px instead of squeezing.
- `engine.processRatings` signal source and `rating.ts`'s seed list are now read from the store (`ratingSeeds`/`ratingSignals`), populated by whichever pool (static or genre-weighted) actually got shown and rated.

## [1.1.0] — Reliability, refinement loop, and a design pass

### Fixed
- **On-device AI failed intermittently.** It loaded on the main thread with no explicit quantization or device selection, so it silently pulled the largest available build (often full `fp32`) regardless of connection speed or device memory — the most likely reason loads stalled out or ran out of memory on ordinary laptops and most phones. A WebGPU-only path also had no fallback, so it failed outright on browsers/systems without WebGPU. Rewritten as `src/lib/ai-worker.ts` + `src/lib/llm.ts`: runs off the main thread in a Web Worker, requests the smallest quantization each backend supports (`q4` WebGPU → `q8` WASM → `q4` WASM), points the WASM loader at a reliable CDN path, uses proper chat-formatted prompts instead of string-splitting a raw completion, and enforces load/generate timeouts so a stalled connection degrades to the rule-based reasons instead of hanging forever.

### Added
- **Keep rating after you get results.** Every result card has an inline star row; rating a title feeds its own genre/vibe signal straight back into the engine (`RecommendationEngine.processResultRating`) and the whole grid re-curates immediately — no restart needed.
- **"Show me different picks."** Pulls a genuinely new batch: first from the unseen remainder of the already-fetched pool, then by paging further into TMDB, falling back to allowing repeats only once a filter combination is truly exhausted.
- **Movie detail modal.** Click any poster or title to check a synopsis, genre/vibe tags, TMDB/RT/Metacritic/IMDb scores, and a link to the title's TMDB page before deciding to watch — with the same rating control built in.
- **Dark mode / light mode**, persisted in `localStorage`, defaulting to system preference, applied pre-paint to avoid a flash of the wrong theme (`src/lib/theme.ts`).
- **Persistent header** with the CineMatch logo, a GitHub link, and the theme toggle (`src/lib/header.ts`), present across all four screens.
- `tmdb.ts`'s `discoverCandidates` now accepts a page offset so callers can pull a later results window instead of only ever seeing pages 1-3.

### Changed
- Display font swapped from Bricolage Grotesque to **Sora** — a cleaner geometric grotesque that reads as product-grade rather than editorial.
- More motion throughout: staggered card entrance on the results grid, a subtle animated gradient on primary buttons, hover glow on quiz options, smoother cross-theme transitions.
- `engine.processRatings` now accumulates across repeated calls instead of overwriting, since the results screen re-runs it on every re-score.
- README and SECURITY.md rewritten.

## [0.1 - 0.9.] — Full rebuild

### Fixed
- **Recommendations no longer repeat regardless of quiz answers.** Root cause was two-fold: the AI recommendation call silently failed (Workers AI binding not active) and fell back to a client-side scorer running against a **hardcoded 30-title catalog**, whose flat quality bonus (`(rating - 7) * 5`, up to ±12.5) outweighed the actual quiz signal (max ±30 across 6 questions). Fixed by rewriting the scoring model and replacing the fixed catalog with a live TMDB pool.
- `package.json` had duplicate `svelte`/`typescript`/`vite` keys from a bad merge — removed entirely along with Svelte.

### Changed — architecture
- **Framework removed.** Svelte 5 + SvelteKit → vanilla TypeScript + Vite. Initial JS payload dropped to ~5 kB gzipped.
- **Catalog is now live, not static.** `src/lib/tmdb.ts` queries TMDB's `/discover/movie` and `/discover/tv` directly, filtered by genre/era/language — hundreds of candidates per query instead of 30 fixed ones.
- **Scoring rebalanced.** Quality bonus capped to ±3 (tiebreaker, not driver); rating-derived taste signal weighted above one-off quiz picks; match% now normalized against the actual score spread of each query instead of a fixed clamp, so results meaningfully separate instead of clustering near 99%.

### Added
- OMDb connector for Rotten Tomatoes / Metacritic / IMDb as a secondary signal (`src/lib/omdb.ts`)
- Letterboxd `ratings.csv` import for taste calibration (`src/lib/letterboxd.ts`)
- Optional on-device AI reason-writer, CDN-loaded and opt-in only (`src/lib/llm.ts`)
- New landing screen, quiz flow with progress bar and back navigation, taste-calibration screen with live poster resolution
- Custom logo (`public/logo.svg`, `public/favicon.svg`)
- This changelog

### Removed
- All `.svelte` components and `svelte.config.js`
- The hardcoded 30-item catalog (`src/lib/data.ts`)
- `src/stores/appState.svelte.ts` (replaced by `src/lib/store.ts`, framework-free)

### Security
- `npm audit`: 0 vulnerabilities. The on-device AI dependency (`@huggingface/transformers`) was deliberately kept out of `package.json` — its Node backend pulls in `onnxruntime-node` and `sharp` as hard dependencies (native postinstall, irrelevant for a browser-only feature) and previously carried transitive `protobufjs` vulnerabilities via the older `@xenova/transformers`. It's loaded from CDN at runtime only if a user opts in.
