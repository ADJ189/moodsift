# Privacy

Moodsift has no server-side account system and no analytics. This
document is a plain-language explanation of what data the app touches
and where it goes, since "trust me" isn't a privacy policy. It's not a
legal document — if you're deploying your own fork commercially and need
one, write one for your deployment; this describes the app's behavior,
not a contractual promise.

## The short version

Nothing about you is stored on any server this project runs. Everything
Moodsift "remembers" about you lives in your browser's `localStorage`,
on your device only, and the only things sent over the network are the
API calls needed to fetch and score titles — plus, only if you opt into
on-device AI, the runtime and model downloads described below.

## What's stored locally, on your device

`src/lib/profile.ts` creates a **local profile** automatically on first
visit — not a server account, just a private identity scoped to that one
browser:

- A randomly generated display name and avatar (you can change either)
- Your rating history (which titles you rated, and how), including ratings you import from a Letterboxd or IMDb CSV
- Your watchlist
- Your streaming-region preference, if you've picked one (`region.ts`)
- Your appearance preferences and saved looks (`appearance.ts`, `theme.ts`)
- Your on-device AI mode (`ai-settings.ts`)

The profile is saved in `localStorage` under `cinematch.profile.v2` as a
versioned plain-JSON record (`MOODPROFILE|3|json|…`, via `profile-codec.ts`).
This is **not encryption**: anyone with access to this browser profile can read
it. Existing compressed v2 records (`MOODPROFILE|2|lz-utf16|…`) are still read
seamlessly and migrated on next save, older plain-JSON data
(`cinematch.profile.v1`) is removed only after the new copy has been written and
read back identically, and unreadable data is set aside (never overwritten or
deleted).

None of this is sent anywhere. It's readable and deletable like any
other localStorage data for this site — clearing your browser's site
data for this domain removes it, or use **Reset my data** in the profile
popover (header → profile icon) for a one-click reset from inside the
app. **Settings → Taste memory** also lets you pause personalization,
export or import a backup file, and erase your saved taste memory.

If your browser blocks localStorage (private/incognito mode, storage
disabled), the app still works — ratings and the watchlist just won't
survive closing the tab, and the profile popover tells you this plainly
rather than pretending otherwise.

## What's sent over the network, and to whom

- **TMDB** (`api.themoviedb.org`), **OMDb** (`omdbapi.com`, optional), and
  **TMDB artwork** (`image.tmdb.org`) — every call is proxied through
  Moodsift's own Cloudflare Worker (`/api/tmdb/*`, `/api/omdb`, `/api/img/*`).
  API keys live strictly as Worker secrets (never in the client bundle).
  Cloudflare sees the normal request metadata including your IP address as
  the site host; upstream TMDB/OMDb/image.tmdb.org receive the Worker's
  request rather than a direct connection from your browser. Their own
  privacy policies govern what they do with API traffic.
- **JustWatch data via TMDB** — streaming/watch-provider availability
  is fetched through the same TMDB request path, not a separate call to
  JustWatch directly.
- **The optional on-device AI** (`src/lib/ai-worker.ts`) loads the
  Transformers.js library from a public CDN (esm.sh, jsDelivr or unpkg)
  the first time you opt in, then runs entirely in your browser via
  WebGPU or WASM. Model files are requested from the app's own
  `/models/` route. Cloudflare (the app's host) validates the pinned
  repository/commit and fetches the file from Hugging Face server-side,
  so your browser does not connect to Hugging Face directly for model
  files. Cloudflare still sees the normal request metadata for the
  download, including your IP address, as any website host does; Hugging
  Face sees the Worker's request rather than a direct connection from
  your browser. Both providers' own policies apply.
  No title data, rating, quiz answer or prompt is ever sent anywhere for
  this — "on-device" is literal, and no cloud AI is used as a fallback.
  In **Lightweight / data saver** mode (Settings → AI & Performance) nothing is
  downloaded. The chosen mode is stored in your browser under
  `cinematch-local-ai:v1`. Downloaded model files are verified against
  the committed manifest's sizes and SHA-256 checksums (`Qwen3-0.6B`,
  `LFM2.5-350M`, and optional Taste v3 `bge-small-en-v1.5` embeddings, all
  pinned by exact 40-char commit SHA).
  All fonts (`Space Grotesk`, `Geist`, `Geist Mono`, `Instrument Serif`) are
  self-hosted SIL OFL 1.1 Fontsource packages — zero runtime font CDN calls. **Test on this
  device** (same tab) checks that the runtime hosts are reachable
  (including `fastly.jsdelivr.net` and `unpkg.com` as fallbacks for the
  WASM runtime files); its copyable report contains device signals and
  error classifications only — no titles, ratings, quiz answers or
  profile data.
- **Anonymous crash diagnostics (Sentry)** (`src/lib/sentry.ts`,
  `src/lib/sentry-privacy.ts`, full disclosure in
  [docs/TELEMETRY_POLICY.md](./docs/TELEMETRY_POLICY.md)) — enabled by default
  when `VITE_SENTRY_DSN` is configured at build time (stays completely inactive
  when unset or on localhost preview), introduces a **small toast-style notice**
  once (`TelemetryNotice.svelte`, never a full-width banner), and can be
  **opted out live without a reload** in **Settings → Privacy & Data →
  Anonymous crash diagnostics** (`cinematch-telemetry:v1`). Crash-only: **no
  Session Replay**, **no DOM, fetch, XHR, or console breadcrumbs**, **no browser
  session tracking**, and a strict allowlist `beforeSend` sanitizer that drops
  `user`, `ip_address`, `headers`, `cookies`, `extra`, and `tags`, keeps only
  the root origin for request URLs, and redacts local paths, API keys, and
  quoted titles.
  **Payload vs. transport IP disclosure:** the JSON event payload contains no
  IP address; however, as with any HTTPS request, the TCP/IP socket reaching
  Sentry's ingest endpoint (`*.ingest.us.sentry.io`) carries transient client
  IP metadata to complete the connection. The Cloudflare Worker itself does
  not bundle a Sentry SDK; Worker-level errors stay in Cloudflare's native
  observability logs.
- **Hosting** — the app itself is served by Cloudflare Workers; loading
  any page necessarily exposes your IP address to Cloudflare's edge
  network, the same as any website. The former unused `/api/recommend` Workers
  AI route has been removed.

## What Moodsift never does

- No analytics or usage tracking of any kind.
- No cookies set by this app (Cloudflare's own infrastructure cookies,
  if any, are outside this project's control).
- No advertising, no ad-tech scripts, no Session Replay, no behavioral trackers.
- No account system, no email collection, no login.
- The Letterboxd and IMDb CSV importers (`letterboxd.ts`, `imdb.ts`) and
  the taste-memory backup import only read a file you choose from your
  own device and never upload it anywhere — parsing happens entirely
  client-side. (Matching imported IMDb titles to TMDB sends the same
  per-title lookups to TMDB as any other search; the file itself is not
  sent.)

## Third-party services

This project depends on external APIs it doesn't control the data
practices of — see [CREDITS.md](./CREDITS.md) for the full list (TMDB,
OMDb, JustWatch data, Hugging Face's model hosting and the public
JavaScript CDNs used by the optional AI runtime).
Review their own privacy policies if you have specific concerns.

## Questions

Open an issue, or use GitHub's private reporting if the question
concerns something you don't want public — see
[SECURITY.md](./SECURITY.md) for how.
