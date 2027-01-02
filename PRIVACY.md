# Privacy

Moodsift has no server-side account system and no behavioral analytics. This
document is a plain-language explanation of what data the app touches and where
it goes. It's not a legal document — if you deploy your own fork commercially
and need one, write one for your deployment.

## The short version

Nothing about you is stored on any server this project runs. Everything
Moodsift "remembers" about you lives in your browser's `localStorage` (and
optional IndexedDB for Taste v3 embedding vectors),
on your device only. Network calls go through Moodsift's own Cloudflare Worker
relays — plus public CDN runtime fetches for on-device AI (optional for
rewording; the default Balanced mode can automatically download the shadow-only
Taste v3 embedding runtime, while Lightweight / data-saver mode downloads
nothing).

## What's stored locally, on your device

`src/lib/profile.ts` creates a **local profile** automatically on first visit —
not a server account, just a private identity scoped to one browser:

- A randomly generated display name and avatar (you can change either)
- Your rating history (0.5–5 half-star precision) from calibration, Results, **Search**, the **Log watched & rated titles** modal, and CSV imports (Letterboxd or IMDb), with `ratedAt` timestamps for 180-day recency decay, plus optional bounded semantic metadata (`overview`, `keywords`, `genreIds`, `peopleIds`, `voteCount`) saved on logged/rated entries for on-device Taste v2/v3 scoring
- Your optional `watched[]` list (exposure without requiring a rating), watchlist, and `"Not for me"` dismissals (`dismissedKeys`)
- Your streaming-region preference (`cinematch-region`, via `storage.ts`)
- Your display-language preference (`cinematch-locale:v1`, via `storage.ts`, RTL direction for Arabic; embeddings remain English-locked)
- Your appearance preferences (`cinematch-appearance:v1`), workspace preferences (`cinematch-workspace:v1`), saved looks (`cinematch-looks:v1`), and one-time landing vibe selector state (`cinematch-vibe:v1`)
- Your recent Search queries (`cinematch-recent-searches:v1`, up to 6 entries, via `storage.ts`)
- Your last completed quiz answers (`cinematch-last-quiz:v1`, via `storage.ts`) so you can repeat or tweak your last run
- Your selected streaming services per region (`cinematch-streaming-services:v1`, via `storage.ts`)
- App-shell static assets cached offline by the scoped Service Worker (`moodsift-shell-v1.15.0`, Cache Storage; never caches `/api/*`, `/models/*`, or `/wasm/*`)
- Your on-device AI mode (`cinematch-local-ai:v1`), crash-diagnostics opt-out (`cinematch-telemetry:v1`), and one-time telemetry notice dismissal (`cinematch-telemetry-notice:v1`)
- Your episode-ratings heatmap colour theme (`cinematch-heatmap-theme:v1`) and season trend graph style (`cinematch-episode-graph:v1`)
- A one-time chunk-reload guard flag (`cinematch.chunk-reload`, via `storage.ts`)
- Browser Cache Storage entries for public Series/Films Graph community ratings (`moodsift-series-graph:v1`; comments are never cached) and on-device AI file integrity receipts (`moodsift-ai-integrity-v1`)
- IndexedDB cache for Taste v3 embedding vectors (`moodsift-embeddings`)

The profile is saved in `localStorage` under `cinematch.profile.v2` as a
versioned plain-JSON record (`MOODPROFILE|3|json|…`, via `profile-codec.ts`).
This is **not encryption**: anyone with access to this browser profile can read
it. Legacy compressed (`MOODPROFILE|2|lz-utf16|…`) and v1 plain-JSON migration
support were removed in v1.15.0; unreadable data is set aside (never overwritten
or deleted during normal use, though explicit taste-memory erasure deletes the
legacy v1 key and unreadable v2 copies).

None of this is sent anywhere. Clear site data in your browser to wipe every key
and cache above. Using **Reset my data** in the profile popover or **Erase
taste memory** in **Settings → Profile & Taste** deletes only the local profile
records (`cinematch.profile.v2`, `cinematch.profile.v1`, `cinematch.profile.v2.unreadable` copies), the
personalization pause flag (`cinematch.taste-memory:v1`), and cached Taste v3
embeddings (`moodsift-embeddings`); it leaves recent searches, appearance,
heatmap/graph preferences, and the public Series Graph ratings cache untouched.
In **Settings → Profile & Taste** you can also pause personalization or export
and import a readable JSON backup.
When storage is blocked (private/incognito mode), the app still works in
session-only mode and says so plainly.

## What's sent over the network, and to whom

- **TMDB** (`api.themoviedb.org`), **OMDb** (`omdbapi.com`, optional), **Series Graph / Films Graph** (`api.seriesgraph.com`, optional), and
  **TMDB artwork** (`image.tmdb.org`) — every call is proxied through
  Moodsift's own Cloudflare Worker (`/api/tmdb/*`, `/api/omdb`, `/api/series-graph/*`, `/api/img/*`).
  API keys live strictly as Worker secrets (never in the client bundle).
  Cloudflare sees normal request metadata including your IP address as the
  site host; upstream APIs receive the Worker's request rather than a direct
  connection from your browser. When you open a TV series or movie detail view
  (or `/title/tv/{id}/episodes`), only that title's TMDB ID leaves Moodsift via
  the Worker — no profile, ratings, quiz answers, or watch history are sent.
  Attribution badges are shipped locally under `/badges/` (never hotlinked).
  Community ratings cache for up to 6h (12h stale-on-error ceiling); member
  comments are served `no-store` and stay strictly ephemeral in memory.
- **JustWatch data via TMDB** — streaming/watch-provider availability is
  fetched through the same TMDB proxy path, not directly from JustWatch.
- **On-device AI** (`src/lib/ai-worker.ts`, `src/lib/taste/embedding-worker.ts`)
  downloads the pinned Transformers.js runtime bundle and ONNX Runtime Web
  WASM/loader assets from a public CDN mirror (`cdn.jsdelivr.net`,
  `fastly.jsdelivr.net`, or `unpkg.com`), verifies every byte against
  committed SHA-256 hashes and sizes (`src/data/ai-runtime-manifest.json`),
  and only then executes them inside the dedicated worker via `blob:` URLs —
  for explanation rewording only when opted in, and automatically without an
  explicit opt-in in the default **Balanced** mode (as well as Fastest/Best)
  for shadow-only Taste v3 embeddings — then runs entirely in your browser via
  WebGPU or WASM. Model files are requested from Moodsift's own `/models/` relay
  (`worker/model-proxy.ts`), which validates exact allowlisted repos and 40-char
  commit SHAs and fetches from Hugging Face server-side:
  - Rewording: **Qwen3-0.6B-ONNX** and **LFM2.5-350M-ONNX** (`Qwen2.5`,
    `SmolLM2`, and `Gemma-3-270M` were removed).
  - Taste v3 embeddings (shadow-only evaluation with no visible reordering; auto-downloads in Balanced/Fastest/Best AI modes without an explicit opt-in, never in Lightweight/data-saver; WebGPU-first with WASM fallback; IndexedDB cache keyed by `revision:textVersion:mediaKey` and validated against a fingerprint of the effective embedding text):
    **Xenova/bge-small-en-v1.5** (`q8` ~34 MB, MIT), cached locally via
    bounded IndexedDB (`src/lib/taste/embedding-cache.ts`, cleared on Erase
    Taste Memory). Zero downloads or cache access in **Lightweight / data saver**
    mode.
  No title data, rating, quiz answer, or prompt is ever sent to any cloud AI
  service. In **Lightweight / data saver** mode (**Settings → AI &
  Performance**) nothing is downloaded. Downloaded model files are verified
  against the 26-entry committed SHA-256 manifest (`src/data/ai-manifest.json`).
  All fonts (`Space Grotesk Variable`, `Geist Variable`, `Geist Mono Variable`,
  `Instrument Serif`, plus optional presets) are self-hosted SIL OFL 1.1
  Fontsource packages — zero runtime font CDN calls. **Test on this device**
  produces a privacy-safe report containing device signals and error
  classifications only (no titles, ratings, quiz answers, or profile data).
- **Anonymous crash diagnostics (Sentry)** (`src/lib/sentry.ts`,
  `src/lib/sentry-privacy.ts`, full policy in
  [docs/TELEMETRY_POLICY.md](./docs/TELEMETRY_POLICY.md)) — enabled by default
  when `VITE_SENTRY_DSN` is configured at build time (inactive when unset or on
  localhost/loopback/private previews via structural IPv4/IPv6 parsing). Shows
  a **small toast-style notice** once (`TelemetryNotice.svelte`) and can be
  **opted out live without reload** in **Settings → Privacy & Data**. Crash-only:
  no Session Replay, no DOM/fetch/XHR/console breadcrumbs, strict allowlist
  `beforeSend` scrubber dropping `user`, `ip_address`, headers, cookies,
  `extra`, and `tags`.
  **Payload vs. transport IP disclosure:** the JSON event payload contains no
  IP address; however, as with any HTTPS request, the TCP/IP socket reaching
  Sentry's ingest endpoint (`*.ingest.us.sentry.io`) carries transient client
  IP metadata. Worker-level errors stay in Cloudflare's native observability
  logs with `redact_query_string: true` and `traces.enabled: false`.
- **Hosting** — served by Cloudflare Workers; loading any page exposes your
  IP address to Cloudflare's edge network, like any website. The former unused
  `/api/recommend` Workers AI route was removed.

## What Moodsift never does

- No behavioral analytics or usage tracking.
- No cookies set by this app (Cloudflare infrastructure cookies, if any, are outside our control).
- No advertising, no ad-tech scripts, no Session Replay.
- No account system, no email collection, no login.
- CSV importers (`letterboxd.ts`, `imdb.ts`) and taste-memory backup imports parse locally in your browser and never upload the file. (Matching imported IMDb titles to TMDB sends per-title lookups through `/api/tmdb/*`.)

## Third-party services

See [CREDITS.md](./CREDITS.md) for the full list of external APIs, models,
libraries, and CDNs.

## Questions

Open an issue, or use GitHub's private vulnerability reporting — see
[SECURITY.md](./SECURITY.md).
