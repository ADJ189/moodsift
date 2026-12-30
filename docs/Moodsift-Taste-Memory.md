# Moodsift Taste Memory — storage, Search ratings & controls

Ratings, `"Not for me"` dismissals, and the watchlist live **only in this
browser**. Nothing is uploaded, and no AI model (local or cloud) receives the
stored profile.

## Storage format

| Key | Contents |
|---|---|
| `cinematch.profile.v2` | `MOODPROFILE\|3\|json\|<plain JSON of the profile>` (v3-only as of v1.15.0) |
| `cinematch.profile.v2.unreadable` | Copy of an unreadable record kept aside (never overwritten or deleted) |
| `cinematch.taste-memory:v1` | `{ "version": 1, "paused": boolean }` |

The `MOODPROFILE|3|json|` marker is a **versioned format label, not encryption**
— same-origin script can read the profile directly. Legacy `lz-string` (`v2`)
and `cinematch.profile.v1` migration support were removed in v1.15.0.

## One write path

`writeProfile()` in `src/lib/profile.ts` serializes and stores through
`safeSet()` (`src/lib/storage.ts`), driving the honest status line: **Saved on
this device**, **Session only**, or **Not saved — storage unavailable**.

## Rating sources & Taste Engine recency

`HistoryEntry.source` accepts `'calibration' | 'result' | 'search' | 'import'`:

- **Search ratings & Watched tracking:** rating a title on Search's Top Shelf hero, title detail view, history shelf, result cards, or the **Log watched & rated titles** modal calls `profileState.rateItem(item, value, 'search')` with **0.5–5 half-star** precision, keyed by composite `media-key.ts` (`movie:123` / `tv:123`) with a real `ratedAt` timestamp and optional bounded TMDB metadata (`overview`, `keywords`, `genreIds`, `peopleIds`, `voteCount`). A separate `watched[]` list records titles you've seen without requiring a star rating. Search *discovery* stays on TMDB endpoints.
- **Taste v2 recency decay & profile catalog:** `ResultsScreen.svelte` builds a dedicated `profileCatalog` (`getProfileCatalogItems()` + session ratings) and passes `timestampMs: ratedAt` into `runShadowComparison()` (`src/lib/taste/shadow.ts`) and `runV3ShadowEvaluation()` (`src/lib/taste/v3-client.ts`), eliminating profile starvation across v1, v2, and v3 and activating 180-day recency decay.
- **Taste v3 runtime (WebGPU-first, selectable `Auto / v3 / v2 / v1`):** `src/lib/taste/embeddings.ts` (`Xenova/bge-small-en-v1.5`, 384-d), `embedding-cache.ts` (bounded IndexedDB keyed by `revision:textVersion:mediaKey`, cleared on Erase Taste Memory), `embedding-worker.ts` (WebGPU-first with WASM fallback), and `v3-client.ts` (Rust/WASM ABI v5 kernels: Rocchio pos/neg centroid, multi-interest soft max-sim, z-score/rank fusion, adaptive blend weight, MMR diversity) run automatically in Balanced/Best AI modes — never in Lightweight mode. See [Taste-Engine-Benchmark.md](./Taste-Engine-Benchmark.md).

## Controls (Settings → Profile & Taste)

- **Pause personalization** keeps ratings while stopping them from influencing new picks (already-rated titles remain excluded from unseen results; current-quiz ratings still apply).
- **"Not for me" dismissals** (`dismissedKeys`) store composite media keys so dismissed titles stay suppressed in Taste v2 & v3.
- **Log watched & rated titles** (`WatchedLoggerModal.svelte`) offers live TMDB search + trending starter grid with half-star `0.5–5` ratings, watched toggles, and automatic metadata enrichment.
- **Taste Diagnostics & JSON export** (`TasteDiagnosticsCard.svelte`) surfaces live v1/v2/v3 holdout metrics, runtime backend (`WebGPU` / `WASM`), profile coverage, **Clear embedding cache**, and privacy-safe JSON export (zero titles/overviews).
- **Export backup** → readable JSON (`{"format":"moodsift-taste-memory","formatVersion":1,"profile":{…}}`).
- **Import backup** validates and **previews** counts before modifying anything (*Merge* or *Replace*).
- **Erase** removes every key above and resets in-memory state.

## CSV imports

Letterboxd `ratings.csv` and IMDb "Your Ratings" CSV are auto-detected from the
header row via shared `parseCsv()` in `src/lib/imdb.ts` (10 MiB file-size guard
before decoding). IMDb rows match TMDB by exact IMDb id (`/find`), map 1–10 →
0.5–5 stars while preserving original rating/scale/provider, and skip/count
episodes, games, and invalid rows. Re-importing replaces only that provider's
earlier import; in-app ratings are never overwritten.
