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

- **Search ratings:** rating a title on Search's Top Shelf hero, title detail view, history shelf, or result cards calls `profileState.rateItem(item, value, 'search')`, keyed by composite `media-key.ts` (`movie:123` / `tv:123`) with a real `ratedAt` timestamp. Search *discovery* stays on TMDB endpoints; only *ratings* flow into Taste Memory.
- **Taste v2 recency decay & holdout gate:** `ResultsScreen.svelte` passes `timestampMs: ratedAt` from `historyAsCatalogItems()` into `runShadowComparison()` (`src/lib/taste/shadow.ts`), activating Taste v2's 180-day recency decay. In `auto` mode, Taste v2 activates only when `evaluatedRatings >= 4 && ndcgAtK > v1 && precisionAtK >= v1`; otherwise Taste v1 remains active.
- **Taste v3 runtime (strict shadow-only):** `src/lib/taste/embeddings.ts` (`Xenova/bge-small-en-v1.5`, 384-d), `embedding-cache.ts` (bounded IndexedDB, cleared on Erase Taste Memory), `embedding-worker.ts`, and `v3-client.ts` evaluate v3 vs v2 lazily in the background when `aiMode !== 'lightweight'` and `>= 4` rated titles exist, without reordering active Results in v1.15.0.

## Controls (Settings → Profile & Taste)

- **Pause personalization** keeps ratings while stopping them from influencing new picks (already-rated titles remain excluded from unseen results; current-quiz ratings still apply).
- **"Not for me" dismissals** (`dismissedKeys`) store composite media keys so dismissed titles stay suppressed in Taste v2.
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
