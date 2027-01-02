# Series Graph & Films Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a read-only Series Graph (TV) and Films Graph (movies) community ratings & spoiler-safe comments layer to Moodsift via a Cloudflare Worker proxy (`SERIES_GRAPH_KEY`, already configured in production), including a custom `/title/tv/{id}/episodes` page with a seasons-as-columns default heatmap, invert toggle, trend chart, peaks/dips, TMDB episode details, and inline movie feedback.

**Architecture:** Extend the existing same-origin Worker relay pattern (`worker/omdb-proxy.ts`) with `worker/series-graph-proxy.ts` (split cache headers: 6h ratings, `no-store` comments; strict route/param allowlists; per-route incremental byte caps) and add the missing TMDB `/tv/{id}/season/{n}` relay pattern. Keep all validation, trajectory math, heatmap layout, and comment parsing in three pure Node 26 strip-only TypeScript modules under `src/lib/`. Share one teaser/feedback component across `TitleDetailModal.svelte` and `SearchStage.svelte`, and lazy-load the new `EpisodeRatingsScreen.svelte` route chunk via `src/App.svelte`.

**Tech Stack:** Svelte 5 runes, Strict TypeScript 7.1, Vite 8.4, Cloudflare Workers (Static Assets, `run_worker_first: true`), Node 26 `node --test` + Bun `bun test`, `oxlint`, Playwright 1.66.1 (`workers: 3`).

**Spec:** Confirmed `/grill-me` decisions + artifact `series-graph-plan.md` (source: user-provided Series Graph API draft + official badge rule confirmed from `docs.seriesgraph.com`).

## Global Constraints

- **No React, Svelte 5 runes only;** pure domain modules in `src/lib/` have zero Svelte imports and keep explicit `.ts` extensions on relative runtime imports (Node 26 strip-only safe).
- **Zero `any`;** `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch` enabled.
- **Read-only secret hygiene:** `SERIES_GRAPH_KEY` only (already set in Cloudflare Worker secrets). **No** `VITE_SERIES_GRAPH_KEY` fallback, never logged, never returned in `/api/health`, never written into `dist/`.
- **Split cache policy:** Ratings routes (`shows/{id}`, `shows/{id}/episodes`, `films/{id}`) send `public, max-age=3600, s-maxage=21600` on `200 OK` (1–12h Series Graph rule) and `no-store` on errors; comment routes send `Cache-Control: no-store` always and are never written to Cache Storage or `localStorage`.
- **Attribution & local badges:** Ship Series Graph (and Films Graph) SVG/PNG badge assets locally under `public/badges/` (light & dark variants, never hotlinked, `>= 16px` high, un-recoloured, un-stretched, un-redrawn). Link `Series Graph` to `show.url` and `Films Graph` to `film.url` (validated via `safeHttpsUrl()`). This is a documented exception distinct from the locked TMDB text-only decision (`public/tmdb-logo.svg` stays absent).
- **Provenance honesty:** Always label scores as Series Graph / Films Graph **community** ratings with vote counts; never blend unlabelled into Moodsift / TMDB / OMDb scores.
- **No Taste scoring input, no batch prefetching on cards, no OAuth/write scopes, no share-chart export, no separate movie reviews page, no copying Series Graph branding or colour bands.**
- **Security & CSP:** Zero new external origins in `worker/index.ts` `CSP_DIRECTIVES`. Zero `{@html}` for comment bodies. All outbound URLs pass through `safeHttpsUrl()`.
- **Accessibility & Hallmark floor:** 44px minimum touch targets on coarse pointers (`src/styles/touch.css` stays last CSS import in `src/main.ts`), keyboard roving tabindex + Escape restore, true conditional DOM hiding for spoilers (no CSS blur), WCAG 2.2 AA contrast in dark & light palettes, zero `transition: all`, no uppercase eyebrows, no decorative `·` separators, no emoji UI icons.
- **Repo verification gates:** `bun run typecheck`, `bun run lint` (0 warnings/errors), `bun run build`, `bun test tests/unit`, `npm run test:unit`, `npm run test:logic`, `npm test` (plus `--project=webkit-desktop` for sticky table/scroll).
- **PowerShell 5.1:** Use `;` with `$LASTEXITCODE` checks (not `&&` / `||`).

## Review Focus

1. **Unconfigured / revoked / rate-limited API (`503`, `429`, timeout, `404`):** Both TV and movie detail surfaces must hide the Series Graph / Films Graph block silently with zero error toast, zero broken layout, and zero retry storm; `429` forwards sanitized integer `Retry-After` from the Worker. *(Pinned in Tasks 2, 3, 6, 8.)*
2. **Stale async responses during fast navigation / modal switching:** Switching from Show A to Show B (or closing modal before fetch completes) must abort in-flight requests and never flash Show A's ratings/comments on Show B. *(Pinned in Tasks 3, 6, 7.)*
3. **Hostile / malformed comment text & URLs:** `@[123:<b>Name</b>]`, `<script>`, `javascript:` in `show.url` / `author.profile_url`, deleted placeholders, and deeply nested replies (> 3 levels) must render safely as plain text with dangerous links stripped and depth capped. *(Pinned in Tasks 3, 5, 7.)*
4. **Long-running series & specials (`15+` seasons, `30+` episodes, Season `0`, sparse/unrated episodes):** Grid must stay usable on 390px viewports with sticky top season row + sticky left episode column, offer single-season picker, preserve 44px cells, exclude Season `0` and `thin` (`< 25` votes) episodes from trajectory math, and avoid misleading zero-vote averages. *(Pinned in Tasks 4, 7, 8.)*
5. **Direct deep link / refresh of `/title/tv/{id}/episodes`:** Loading the URL cold (empty `appState.state.results`) must fetch TMDB metadata cleanly, render the page, and provide a working Back action falling back to `/title/tv/{id}`. *(Pinned in Tasks 7, 8.)*

---

## File Map

| Action | File | Responsibility |
| --- | --- | --- |
| Create | `scripts/audit-series-graph.mjs` | Manual Phase 0 CLI auditing 30 TV series + ~12 movies (`<= 2 req/s`, stdout Markdown table, no bulk file saved). |
| Create | `worker/series-graph-proxy.ts` | Same-origin `/api/series-graph/*` relay (`shows/{id}`, `episodes`, `comments`, `films/{id}`, `films/{id}/comments`), `SERIES_GRAPH_KEY`, per-route byte caps, split cache headers, `429` passthrough. |
| Modify | `worker/omdb-proxy.ts` | Export existing `readBoundedText` so `series-graph-proxy.ts` reuses it directly (no duplication). |
| Modify | `worker/rate-limit.ts` | Add `seriesGraph` bucket (`capacity: 15, refillPerSec: 1.5`). |
| Modify | `worker/index.ts`, `worker/dev-proxy.ts`, `vite.config.ts`, `.env.example` | Wire `/api/series-graph/*`, `seriesGraphConfigured` in `/api/health`, `SERIES_GRAPH_KEY` only (no `VITE_` fallback). |
| Modify | `worker/tmdb-proxy.ts`, `src/lib/tmdb.ts` | Allowlist `/tv/{id}/season/{n}`; add `getTvSeriesMeta()` and `getTvSeasonEpisodes()`. |
| Modify | `src/lib/health.ts`, `src/lib/resource-guard.ts` | Add `seriesGraphConfigured` and `'series-graph'` `JobKind`. |
| Create | `public/badges/series-graph-light.svg`, `public/badges/series-graph-dark.svg` (+ Films Graph variants if provided) | Locally bundled official attribution badges (zero hotlinking). |
| Create | `src/lib/series-graph.ts` | Transport, runtime validation, confidence tiers, `inflight` dedup, ratings Cache Storage (6h TTL / 12h max), ephemeral comments session cache, `AbortSignal`, soft-fail `null`. |
| Create | `src/lib/series-trajectory.ts` | Pure stats, deterministic trajectory verdict templates, Season 0 separation, peaks/dips, heatmap matrix builder (columns default + inverted rows). |
| Create | `src/lib/series-comments.ts` | Pure comment sanitizer, `@[id:Name]` tokenizer, `safeHttpsUrl` check, deleted-placeholder handling, depth-3 cap, spoiler gating state helper. |
| Modify | `src/lib/types.ts`, `src/lib/router.ts`, `src/App.svelte` | Add `'episodes'` `Screen`, `{ name: 'episodes'; id: number }` `AppRoute` (`/title/tv/{id}/episodes`), lazy loader & cold-load Back fallback. |
| Create | `src/components/series/SeriesAttribution.svelte` | Local icon + text link (`Series Graph` / `Films Graph`), theme-aware light/dark badge variant. |
| Create | `src/components/series/CommentThread.svelte` | Plain-text spoiler-safe comment list (DOM-hidden until revealed), `@mention` spans, nested replies (<= 3), outbound report/profile link. |
| Create | `src/components/series/SeriesTrajectoryTeaser.svelte` | Shared detail-surface module: TV trajectory line + SVG sparkline + Episode ratings button; Movie Films Graph rating + collapsible spoiler-safe comments. |
| Modify | `src/components/modals/TitleDetailModal.svelte`, `src/components/search/SearchStage.svelte` | Mount `SeriesTrajectoryTeaser` for both `'tv'` and `'movie'`. |
| Create | `src/components/episodes/EpisodeRatingsScreen.svelte` | Lazy-loaded TV episode-ratings page shell, cold-load TMDB fetch, header, peaks/dips, show comments, collapsed Specials toggle. |
| Create | `src/components/episodes/EpisodeHeatmap.svelte` | Seasons-as-columns default matrix + Invert axis toggle + sticky headers + single-season picker + Table view toggle + roving keyboard nav. |
| Create | `src/components/episodes/SeasonTrendChart.svelte` | Inline SVG season-average line with labelled points and visible axis floor. |
| Create | `src/components/episodes/EpisodeDetailPanel.svelte` | Desktop side panel / mobile bottom sheet showing lazy TMDB episode info + episode comments. |
| Create | `src/styles/episodes.css` (import in `src/main.ts` before `touch.css`) | OKLCH lightness-driven heatmap scale, sticky matrix, spoiler card, panel/sheet styles; 44px coarse-pointer rules coordinated with `touch.css`. |
| Modify | `PRIVACY.md`, `CREDITS.md`, `README.md`, `AGENTS.md`, `LIMITATIONS.md`, `tests/unit/hallmark.test.ts` | Document integration, privacy, Films Graph, local badge exception, and tests. |
| Create | `tests/unit/series-graph.test.ts`, `tests/series-graph.spec.ts` | Pure-Node unit tests + mocked Playwright UI/a11y/responsive specs. |

---

### Task 1: Phase 0 — Coverage Audit Gate (TV + Movies)

**Files:**
- Create: `scripts/audit-series-graph.mjs`
- Create (optional local output only, gitignored / stdout preferred): none committed with bulk data

**Interfaces:**
- Reads: `process.env.SERIES_GRAPH_KEY` (required), optional `process.env.TMDB_TOKEN` / `process.env.TMDB_KEY` (for TMDB aired episode counts comparison).
- Outputs: Markdown summary table to stdout + pass/fail exit code against gate (`>= 80%` popular+recent TV found, `>= 70%` aired episodes rated, median `>= 25` votes).

- [ ] **Step 1: Write `scripts/audit-series-graph.mjs`**
  - Hardcode curated sample of 30 TV TMDB IDs (8 popular, 6 anime incl. cour-split/long-running, 6 Indian/regional, 5 recent/airing, 5 obscure/older) + 12 Movie TMDB IDs (popular, regional, recent, obscure).
  - Throttle requests at `<= 2 req/s` (`500 ms` delay between calls), `X-API-Key` header only, `redirect: 'error'`, respect `Retry-After` on `429` once.
  - Record per title: found vs `not_found`, rating, votes, episode count vs TMDB aired count, median episode votes, `% >= 25` / `% >= 100` votes, comment count on show/film + top episode, raw byte size, latency.
  - Explicitly probe & log: `?season=0` behavior, whether episode comments include `is_spoiler`, deleted-comment payload shape, Films Graph canonical `url` & badge details, max byte size for long-running episode list vs `?season=n`.
  - Never print `SERIES_GRAPH_KEY`; never write raw API payloads to disk.

- [ ] **Step 2: Run Phase 0 locally (requires local `SERIES_GRAPH_KEY` env var)**
  - Run: `$env:SERIES_GRAPH_KEY='<local-key>'; node scripts/audit-series-graph.mjs`
  - Expected: Markdown table printed; note exact gate PASS/FAIL and API edge-case findings. **Stop here if the popular+recent TV gate fails.**

- [ ] **Step 3: Download official badge SVG assets locally**
  - Save official Series Graph light/dark badge SVGs (and Films Graph variants if documented) to `public/badges/`. Verify SVG contains no external `<image href=...>` / scripts / trackers.

---

### Task 2: Worker Proxy, Rate Limits, Health & TMDB Season Route

**Files:**
- Modify: `worker/omdb-proxy.ts:13` (export `readBoundedText`)
- Create: `worker/series-graph-proxy.ts`
- Modify: `worker/rate-limit.ts`
- Modify: `worker/tmdb-proxy.ts:39-48`
- Modify: `worker/index.ts`, `worker/dev-proxy.ts`, `vite.config.ts`, `.env.example`
- Modify: `src/lib/health.ts`, `src/lib/resource-guard.ts`
- Test: `tests/unit/worker-proxies.test.ts` (and/or `tests/unit/series-graph-proxy.test.ts`)

**Interfaces:**
- Produces from `worker/series-graph-proxy.ts`:
  - `export const SERIES_GRAPH_PREFIX = '/api/series-graph/';`
  - `export interface SeriesGraphProxyEnv extends CorsEnv { SERIES_GRAPH_KEY?: string; }`
  - `export function resolveSeriesGraphKey(env: SeriesGraphProxyEnv): string`
  - `export function parseSeriesGraphRoute(pathname: string): { ok: true; kind: 'show' | 'episodes' | 'show-comments' | 'episode-comments' | 'film' | 'film-comments'; routePath: string; maxBytes: number; cacheable: boolean } | { ok: false; status: 400 | 404 }`
  - `export function handleSeriesGraphProxy(request: Request, url: URL, env: SeriesGraphProxyEnv, options?: { fetchImpl?: FetchLike }): Promise<Response>`
- Route table & caps:
  - `/shows/{id}` → `kind: 'show'`, `32 * 1024`, `cacheable: true`
  - `/shows/{id}/episodes` (`?season={n}`) → `kind: 'episodes'`, `512 * 1024`, `cacheable: true`
  - `/shows/{id}/comments` (`?sort=best|newest|oldest&limit=1..50`) → `kind: 'show-comments'`, `256 * 1024`, `cacheable: false`
  - `/shows/{id}/seasons/{s}/episodes/{e}/comments` (`?sort=...&limit=...`) → `kind: 'episode-comments'`, `256 * 1024`, `cacheable: false`
  - `/films/{id}` → `kind: 'film'`, `32 * 1024`, `cacheable: true`
  - `/films/{id}/comments` (`?sort=...&limit=...`) → `kind: 'film-comments'`, `256 * 1024`, `cacheable: false`
- Updates `RuntimeHealth` with `readonly seriesGraphConfigured: boolean;`
- Updates `JobKind` in `src/lib/resource-guard.ts` to include `'series-graph'`.

- [ ] **Step 1: Write failing tests in `tests/unit/worker-proxies.test.ts`**
  - Assert `parseSeriesGraphRoute` accepts all 6 routes and rejects traversal (`../`), `%`, `//`, non-numeric IDs, `shows?ids=` batch route, OAuth/write paths, negative season/episode.
  - Assert `handleSeriesGraphProxy` returns `503` when `SERIES_GRAPH_KEY` unset (and ignores `VITE_SERIES_GRAPH_KEY`!), injects `X-API-Key`, strips unknown query params, enforces `405` on `POST`, returns `429` + sanitized integer `Retry-After` on upstream `429`, caps body via `readBoundedText` returning `502` on oversize, sends `public, max-age=3600, s-maxage=21600` on cacheable `200`, sends `no-store` on comments `200` and all errors.
  - Assert `parseTmdbRoute('/api/tmdb/tv/1396/season/1').ok === true` and rejects non-numeric season.
  - Assert `worker/index.ts` `/api/health` includes boolean `seriesGraphConfigured` and never exposes the key string.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `bun test tests/unit/worker-proxies.test.ts`
  - Expected: FAIL (missing `worker/series-graph-proxy.ts` and TMDB season route).

- [ ] **Step 3: Implement proxy, TMDB route, health, rate limit, dev-proxy parity, `vite.config.ts`, `.env.example`, `resource-guard.ts`**
  - Note in `worker/rate-limit.ts`: `RELAY_LIMITS.seriesGraph = { name: 'series-graph', capacity: 15, refillPerSec: 1.5 }` is per-isolate; edge cache + client dedup guard the shared `5 req/s` upstream limit.
  - Keep `SERIES_GRAPH_KEY` strictly free of `VITE_` fallback.

- [ ] **Step 4: Run tests & checks**
  - Run: `bun test tests/unit/worker-proxies.test.ts; npm run test:unit; bun run typecheck`
  - Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**
  - `git add worker/ vite.config.ts .env.example src/lib/health.ts src/lib/resource-guard.ts tests/unit/worker-proxies.test.ts`
  - `git commit -m "feat(worker): add Series/Films Graph relay and TMDB season route"`

---

### Task 3: Pure Client, Validation & Comment Normalization Modules

**Files:**
- Modify: `src/lib/tmdb.ts` (add `TvSeriesMeta`, `TvEpisodeMeta`, `getTvSeriesMeta(id, signal?)`, `getTvSeasonEpisodes(id, seasonNumber, signal?)`)
- Create: `src/lib/series-graph.ts`
- Create: `src/lib/series-comments.ts`
- Test: `tests/unit/series-graph.test.ts`

**Interfaces:**
- Produces from `src/lib/series-graph.ts`:
  - `export const SG_VOTE_THRESHOLDS = { settled: 100, indicative: 25 } as const;`
  - `export type ConfidenceTier = 'settled' | 'indicative' | 'thin' | 'missing';`
  - `export function classifyConfidence(rating: number | null, votes: number): ConfidenceTier`
  - `export interface SeriesGraphShow { id: number; rating: number | null; votes: number; url: string | null; seasonCount: number | null; updatedAt: string | null; }`
  - `export interface SeriesGraphEpisode { season: number; episode: number; rating: number | null; votes: number; confidence: ConfidenceTier; }`
  - `export interface SeriesGraphFilm { id: number; rating: number | null; votes: number; url: string | null; updatedAt: string | null; }`
  - `export function fetchSeriesShow(tmdbId: number, signal?: AbortSignal): Promise<SeriesGraphShow | null>`
  - `export function fetchSeriesEpisodes(tmdbId: number, options?: { season?: number; signal?: AbortSignal }): Promise<SeriesGraphEpisode[] | null>`
  - `export function fetchSeriesComments(tmdbId: number, options?: { season?: number; episode?: number; sort?: 'best' | 'newest' | 'oldest'; limit?: number; signal?: AbortSignal }): Promise<NormalizedComment[] | null>`
  - `export function fetchFilmSummary(tmdbId: number, signal?: AbortSignal): Promise<SeriesGraphFilm | null>`
  - `export function fetchFilmComments(tmdbId: number, options?: { sort?: 'best' | 'newest' | 'oldest'; limit?: number; signal?: AbortSignal }): Promise<NormalizedComment[] | null>`
  - `export function __resetSeriesGraphCachesForTests(): void`
- Produces from `src/lib/series-comments.ts`:
  - `export type CommentToken = { kind: 'text'; value: string } | { kind: 'mention'; label: string };`
  - `export interface NormalizedComment { id: string; authorName: string; authorUrl: string | null; tokens: CommentToken[]; createdAt: string | null; likes: number; isReview: boolean; reviewRating: number | null; isSpoiler: boolean; deleted: boolean; replies: NormalizedComment[]; }`
  - `export function tokenizeCommentText(raw: string): CommentToken[]`
  - `export function normalizeCommentTree(rawList: unknown, maxDepth?: number): NormalizedComment[]`

- [ ] **Step 1: Write failing tests in `tests/unit/series-graph.test.ts`**
  - Confidence tiers at boundaries (`0`, `1`, `24`, `25`, `99`, `100`, `null` rating).
  - Runtime validation drops invalid ratings (`-1`, `11`, `NaN`), negative votes, and strips `javascript:` / `http:` from `show.url`, `film.url`, and `author.profile_url` via `safeHttpsUrl()`.
  - `inflight` dedup collapses two concurrent `fetchSeriesShow(1396)` calls into 1 fetch.
  - Ratings respect 6h TTL and 12h stale-on-error ceiling; comments **never** touch `caches.open`.
  - All `404`/`429`/`503`/timeout/abort errors resolve to `null` (never throw).
  - `tokenizeCommentText('Loved @[42:Alice] and <script>x</script>')` yields safe text/mention tokens (zero HTML execution).
  - `normalizeCommentTree` handles deleted placeholders, caps nesting at depth `3`, preserves `isSpoiler` on film comments, and defaults episode comments to `isSpoiler: true` when flag is absent.

- [ ] **Step 2: Run test to verify failure**
  - Run: `bun test tests/unit/series-graph.test.ts`
  - Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `src/lib/tmdb.ts` helpers, `src/lib/series-comments.ts`, and `src/lib/series-graph.ts`**
  - Route Series Graph client calls through `defaultResourceGuard.acquire('light', 'series-graph', signal)`.
  - Skip network when `getCachedRuntimeHealth()` reports `ok && !seriesGraphConfigured`.

- [ ] **Step 4: Run tests**
  - Run: `bun test tests/unit/series-graph.test.ts; npm run test:unit; bun run typecheck`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/lib/tmdb.ts src/lib/series-comments.ts src/lib/series-graph.ts tests/unit/series-graph.test.ts`
  - `git commit -m "feat(series-graph): add validated client, comments parser, and TMDB season helpers"`

---

### Task 4: Pure Trajectory Engine & Heatmap Matrix Model

**Files:**
- Create: `src/lib/series-trajectory.ts`
- Test: `tests/unit/series-graph.test.ts` (append trajectory & matrix suite)

**Interfaces:**
- Produces:
  - `export type RatingBand = 'weaker' | 'good' | 'great' | 'peak' | 'thin' | 'missing';`
  - `export interface SeasonStats { season: number; average: number | null; totalVotes: number; ratedCount: number; usableCount: number; episodes: SeriesGraphEpisode[]; }`
  - `export interface TrajectorySummary { verdict: string | null; seasons: SeasonStats[]; specials: SeriesGraphEpisode[]; bestEpisode: SeriesGraphEpisode | null; weakestEpisode: SeriesGraphEpisode | null; bestSeason: SeasonStats | null; dipSeason: SeasonStats | null; finaleDelta: number | null; maxEpisodeNumber: number; suggestSingleSeason: boolean; }`
  - `export function classifyBand(ep: SeriesGraphEpisode): RatingBand`
  - `export function analyzeSeriesTrajectory(episodes: readonly SeriesGraphEpisode[]): TrajectorySummary`
  - `export type HeatmapOrientation = 'seasons-columns' | 'seasons-rows';`
  - `export function buildHeatmapGrid(summary: TrajectorySummary, orientation: HeatmapOrientation, filterSeason?: number | null): { columnHeaders: string[]; rowHeaders: string[]; cells: (SeriesGraphEpisode | null)[][]; }`

- [ ] **Step 1: Write failing tests for trajectory & heatmap matrix**
  - Fixtures: improving series, declining series, dip-then-recovery (verifies "skip/weak middle season" only fires when next season recovers), flat/consistent series, single-season miniseries, all-thin/missing data (returns `verdict: null`), Season `0` separated into `specials[]` and excluded from averages/peaks/verdict.
  - `suggestSingleSeason` flips `true` when `seasons.length > 8 || maxEpisodeNumber > 25`.
  - `buildHeatmapGrid` default `'seasons-columns'` puts season numbers in `columnHeaders` and episode numbers in `rowHeaders`; `'seasons-rows'` transposes cleanly; `filterSeason` returns just that season.

- [ ] **Step 2: Run test to verify failure**
  - Run: `bun test tests/unit/series-graph.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/series-trajectory.ts`**
  - Plain-word bands & fixed deterministic verdict templates (zero LLM). Exclude `thin`/`missing` episodes from averages, peaks/dips, and verdict math.

- [ ] **Step 4: Run tests**
  - Run: `bun test tests/unit/series-graph.test.ts; npm run test:unit; bun run typecheck`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add src/lib/series-trajectory.ts tests/unit/series-graph.test.ts`
  - `git commit -m "feat(series-graph): add deterministic trajectory analyzer and heatmap model"`

---

### Task 5: Attribution & Spoiler-Safe Comment Components

**Files:**
- Create: `src/components/series/SeriesAttribution.svelte`
- Create: `src/components/series/CommentThread.svelte`
- Modify: `src/lib/types.ts`, `src/lib/router.ts` (add `'episodes'` screen & `/title/tv/{id}/episodes` route)
- Test: `tests/unit/series-graph.test.ts` (add router parse/format tests)

**Interfaces:**
- `SeriesAttribution.svelte` props: `{ kind: 'series' | 'film'; url: string | null; compact?: boolean }` — renders local `/badges/series-graph-*.svg` (light/dark matched to mode, `height >= 16px`, unaltered) + `"Series Graph"` / `"Films Graph"` linked to `safeHttpsUrl(url)`.
- `CommentThread.svelte` props: `{ comments: NormalizedComment[]; attributionUrl: string | null; kind: 'series' | 'film'; heading?: string; defaultCollapsedSpoilers?: boolean }` — renders plain-text tokens (zero `{@html}`), **truly omits** spoiler body from DOM until **Show comment** button (`aria-expanded`) is clicked, caps replies at depth 3, links author names to `authorUrl` and includes outbound `"Report or discuss on Series Graph / Films Graph"` link.
- `AppRoute`: adds `{ name: 'episodes'; id: number }` mapped to `/title/tv/{id}/episodes` (strict positive safe int ID validation).

- [ ] **Step 1: Write failing router tests**
  - `parseRoute('/title/tv/1396/episodes')` → `{ name: 'episodes', id: 1396 }`.
  - `formatRoute({ name: 'episodes', id: 1396 })` → `'/title/tv/1396/episodes'`.
  - Reject `/title/movie/550/episodes`, `/title/tv/0/episodes`, `/title/tv/abc/episodes` (fall back to `{ name: 'landing' }`).

- [ ] **Step 2: Run test to verify failure**
  - Run: `bun test tests/unit/series-graph.test.ts`
  - Expected: FAIL.

- [ ] **Step 3: Implement router update, `SeriesAttribution.svelte`, and `CommentThread.svelte`**

- [ ] **Step 4: Run tests & checks**
  - Run: `bun test tests/unit/series-graph.test.ts; npm run test:unit; bun run typecheck; bun run lint`
  - Expected: PASS, 0 warnings/errors.

- [ ] **Step 5: Commit**
  - `git add src/lib/types.ts src/lib/router.ts src/components/series/SeriesAttribution.svelte src/components/series/CommentThread.svelte public/badges/ tests/unit/series-graph.test.ts`
  - `git commit -m "feat(series-graph): add episodes route, local attribution badge, and spoiler-safe comments"`

---

### Task 6: Shared Detail Teaser (TV + Films Graph Inline)

**Files:**
- Create: `src/components/series/SeriesTrajectoryTeaser.svelte`
- Modify: `src/components/modals/TitleDetailModal.svelte`
- Modify: `src/components/search/SearchStage.svelte`

**Interfaces:**
- `SeriesTrajectoryTeaser.svelte` props: `{ tmdbId: number; tmdbType: 'tv' | 'movie'; title: string; onOpenEpisodes?: () => void }`.
  - TV mode: lazy-fetches `fetchSeriesShow` + `fetchSeriesEpisodes` with `AbortController`; renders community rating + votes + `SeriesAttribution`, one-line verdict, minimal inline SVG season sparkline (`aria-label` summary), and **"Episode ratings"** button opening `/title/tv/{id}/episodes`.
  - Movie mode: lazy-fetches `fetchFilmSummary` + `fetchFilmComments` (limit 20, `sort=best`) with `AbortController`; renders Films Graph community rating + votes + `SeriesAttribution` (`kind="film"`), and collapsible inline **"Member comments"** toggle rendering `CommentThread` (respecting `isSpoiler`).
  - Renders **nothing** on missing/thin/unconfigured/429/error states; cancels in-flight fetch on `tmdbId` change or unmount.

- [ ] **Step 1: Implement `SeriesTrajectoryTeaser.svelte` and mount in both `TitleDetailModal.svelte` and `SearchStage.svelte`**
  - In `TitleDetailModal.svelte`, pass `onOpenEpisodes={() => { close(); appState.openEpisodes(item.id); }}` (add `openEpisodes(id: number)` helper or `activeEpisodesId` in `src/state/app.svelte.ts`).
  - In `SearchStage.svelte`, mount inside `detailTitle` hero section for both `'tv'` and `'movie'`.

- [ ] **Step 2: Run typecheck, lint, build**
  - Run: `bun run typecheck; bun run lint; bun run build`
  - Expected: PASS, 0 warnings/errors.

- [ ] **Step 3: Commit**
  - `git add src/components/series/SeriesTrajectoryTeaser.svelte src/components/modals/TitleDetailModal.svelte src/components/search/SearchStage.svelte src/state/app.svelte.ts`
  - `git commit -m "feat(series-graph): mount shared TV trajectory teaser and inline Films Graph feedback"`

---

### Task 7: Custom Episode-Ratings Page (`/title/tv/{id}/episodes`)

**Files:**
- Create: `src/components/episodes/EpisodeRatingsScreen.svelte`
- Create: `src/components/episodes/EpisodeHeatmap.svelte`
- Create: `src/components/episodes/SeasonTrendChart.svelte`
- Create: `src/components/episodes/EpisodeDetailPanel.svelte`
- Create: `src/styles/episodes.css`
- Modify: `src/main.ts` (import `./styles/episodes.css` **before** `./styles/touch.css`)
- Modify: `src/App.svelte` (wire lazy `svelteLoaders.episodes`, route sync, cold-load & Back fallback to `/title/tv/{id}`)

**Design & interaction invariants:**
- Default heatmap orientation: `'seasons-columns'` (top row = seasons, episodes down each column). Includes **Invert axis** toggle (`'seasons-rows'`).
- Sticky top header + sticky left label column inside scroll container (zero page-level horizontal overflow at 320px/390px).
- Single-season picker chip row shown automatically when `summary.suggestSingleSeason` (`> 8` seasons or `> 25` eps), plus a **Table view** toggle rendering semantic `<table>` with Season, Episode, Rating, Votes, Confidence.
- Plain-word legend (`Weaker`, `Good`, `Great`, `Peak`); lightness carries signal (colourblind-safe); numbers always shown inside cells; `thin` cells muted with dot indicator; `missing` cells blank.
- Roving tabindex keyboard grid (Arrow keys, `Home`/`End`, `Enter`/`Space` opens `EpisodeDetailPanel`, `Escape` closes and restores focus to triggering cell).
- `EpisodeDetailPanel` lazy-fetches `getTvSeasonEpisodes(id, season)` for TMDB title/air date/overview + `fetchSeriesComments(id, { season, episode, sort: 'best', limit: 20 })`. Desktop side panel, mobile bottom sheet.
- `SeasonTrendChart` renders inline SVG with every point labelled and visible axis floor.
- `Specials` (Season `0`): collapsed disclosure button shown only when `summary.specials.length > 0`.
- Show-level `What members said` section (`CommentThread`, `sort: 'best'`, limit 20) hidden if empty.
- Cold load / refresh of `/title/tv/{id}/episodes` fetches `getTitleDetails(id, 'tv')` + `getTvSeriesMeta(id)` so header renders cleanly without prior Results state.
- Motion: respects `prefers-reduced-motion: reduce`; zero staggered cell cascade; zero `transition: all`.

- [ ] **Step 1: Implement `src/styles/episodes.css` and register import before `touch.css` in `src/main.ts`**
- [ ] **Step 2: Implement `SeasonTrendChart.svelte`, `EpisodeDetailPanel.svelte`, `EpisodeHeatmap.svelte`, `EpisodeRatingsScreen.svelte`**
- [ ] **Step 3: Wire lazy `episodes` screen & `AppRoute` handling in `src/App.svelte`**
- [ ] **Step 4: Run `bun run typecheck; bun run lint; bun run build`**
  - Expected: PASS, 0 warnings/errors.
- [ ] **Step 5: Commit**
  - `git add src/components/episodes/ src/styles/episodes.css src/main.ts src/App.svelte`
  - `git commit -m "feat(episodes): add custom TV episode-ratings page with column heatmap and invert toggle"`

---

### Task 8: Playwright Specs, Docs, Hallmark Gate & Full Verification

**Files:**
- Create: `tests/series-graph.spec.ts`
- Modify: `tests/unit/hallmark.test.ts` (assert local badge exists, no hotlink URL in `src/`, `touch.css` still last, `public/tmdb-logo.svg` still absent)
- Modify: `PRIVACY.md`, `CREDITS.md`, `README.md`, `AGENTS.md`, `LIMITATIONS.md`

- [ ] **Step 1: Write `tests/series-graph.spec.ts` (mocked `/api/series-graph/*` & `/api/tmdb/tv/*/season/*`)**
  - Teaser appears on TV modal & Search `/title/tv/:id`; hidden silently on `404`/`429`/timeout/`seriesGraphConfigured: false`.
  - Inline Films Graph rating + spoiler-safe comments appear on movie modal & Search `/title/movie/:id`; spoiler body absent from DOM until **Show comment** clicked.
  - `/title/tv/:id/episodes`: column default renders seasons across top row; **Invert axis** transposes; single-season picker works on long-show fixture; **Table view** toggles semantic table; Arrow/Enter/Escape restores focus; Specials collapsed when present; cold-load refresh works & Back returns cleanly.
  - Viewports `320px`, `390px`, `768px`, `1440px`: zero horizontal page overflow, `44px` minimum cell height on coarse pointer / mobile.
  - Attribution badge (local `/badges/`, no external hotlink) + link to `show.url` / `film.url` present wherever ratings/comments appear.

- [ ] **Step 2: Update `tests/unit/hallmark.test.ts` and docs (`PRIVACY.md`, `CREDITS.md`, `README.md`, `AGENTS.md`, `LIMITATIONS.md`)**

- [ ] **Step 3: Run full verification suite**
  - Run: `bun run typecheck; bun run lint; bun run build; bun test tests/unit; npm run test:unit; npm run test:logic`
  - Run: `npm test` (plus `npx playwright test tests/series-graph.spec.ts --project=webkit-desktop` for sticky table/scroll verification).
  - Expected: All pass, 0 warnings, 0 errors.

- [ ] **Step 4: Commit**
  - `git add tests/series-graph.spec.ts tests/unit/hallmark.test.ts PRIVACY.md CREDITS.md README.md AGENTS.md LIMITATIONS.md`
  - `git commit -m "test(series-graph): add E2E specs, Hallmark badge checks, and docs"`
