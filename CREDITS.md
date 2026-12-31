# CREDITS & Attributions

Moodsift is built on free external APIs, open-source libraries, self-hosted
fonts, and design inspiration from other local-first projects. None of these
projects or services endorse Moodsift.

Moodsift itself is licensed under the **Apache License 2.0** ([LICENSE](./LICENSE)).

---

## External APIs & Data Sources

| Service | What it does here | Tier / License | Link |
| --- | --- | --- | --- |
| **TMDB (The Movie Database)** | Core movie & TV catalog, genres, cast/crew, director credits, recommendations, similarity, and watch providers. Proxied server-side through `/api/tmdb/*` and `/api/img/*`. | Free non-commercial API key required (not endorsed or certified by TMDB; text-only notice in Settings → About) | https://www.themoviedb.org/ |
| **JustWatch** | Streaming/watch-provider availability supplied through TMDB's `/watch/providers` endpoint. | Provided via TMDB API | https://www.justwatch.com/ |
| **OMDb API** | Optional secondary rating signal (Rotten Tomatoes, Metacritic, IMDb scores). Proxied server-side through `/api/omdb`. | Free tier (1,000 req/day) with API key | https://www.omdbapi.com/ |
| **Series Graph & Films Graph** | Optional read-only TV episode community ratings/trajectories/comments (`/title/tv/:id/episodes`) and inline movie community ratings/comments. Proxied server-side through `/api/series-graph/*`; official light/dark attribution badge SVGs shipped locally under `public/badges/` (required exception distinct from TMDB's text-only rule). | Free/read-only API key (`SERIES_GRAPH_KEY`, no `VITE_` fallback), 5 req/s shared cap | https://seriesgraph.com/developers |
| **Letterboxd** | Parses user-exported `ratings.csv` locally in the browser (`src/lib/letterboxd.ts`). No API or server access. | Local user file only | https://letterboxd.com/ |
| **IMDb** | Parses user-exported "Your Ratings" CSV locally in the browser (`src/lib/imdb.ts`). No scraping or server access. | Local user file only | https://www.imdb.com/ |

---

## Self-Hosting: Creating Free API Keys

If you fork or self-host Moodsift on your own Cloudflare Worker, store API keys
as **Cloudflare Worker secrets** (never commit them to git and never prefix
them with `VITE_`):

### 1. TMDB (required for live catalog & search)
1. Create a free account at <https://www.themoviedb.org/signup>.
2. Open **Settings → API** (<https://www.themoviedb.org/settings/api>) and request a free Developer API key.
3. Copy your **API Read Access Token (v4 auth)** (preferred) or **API Key (v3 auth)**.
4. Add it to Cloudflare Workers (or `.env` for local `npm run dev`):
   ```bash
   wrangler secret put TMDB_TOKEN
   # or, if using the v3 key:
   wrangler secret put TMDB_KEY
   ```

### 2. OMDb (optional — adds IMDb / Rotten Tomatoes / Metacritic ratings)
1. Request a free key at <https://www.omdbapi.com/apikey.aspx> (free 1,000 daily requests plan).
2. Add it to Cloudflare Workers (or `.env` locally):
   ```bash
   wrangler secret put OMDB_KEY
   ```

### 3. Series Graph / Films Graph (optional — TV episode ratings & member comments)
1. Create a read-only API key at <https://seriesgraph.com/developers>.
2. Add it to Cloudflare Workers (or `.env` locally; never use `VITE_`):
   ```bash
   wrangler secret put SERIES_GRAPH_KEY
   ```

### 4. Sentry (optional — anonymous crash-only error reporting)
1. Create a free account at <https://sentry.io/> and create a **Svelte** project.
2. Pass the DSN as a **build-time** variable (`VITE_SENTRY_DSN`).
3. Leave `VITE_SENTRY_DSN` unset to disable Sentry completely.

---

## Frontend, Edge & Runtime

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Svelte 5** | Reactive UI shell (45 components), runes state bridges | MIT | https://github.com/sveltejs/svelte |
| **Vite 8 (Rolldown / Oxc)** | Dev server, proxy middleware host, and production bundler | MIT | https://vite.dev/ |
| **TypeScript 7** | Strict static type checking | Apache 2.0 | https://github.com/microsoft/TypeScript |
| **oxlint** | Fast Rust linter (96 rules) | MIT | https://github.com/oxc-project/oxc |
| **Cloudflare Workers & Wrangler** | Edge runtime serving static assets, Worker API/image/WASM/model relays, COOP/COEP, and enforced CSP | Apache 2.0 / MIT | https://developers.cloudflare.com/workers/ |
| **Node.js 26** | Canonical CI, build, and `node --test` runtime | MIT | https://nodejs.org/ |
| **Bun** | Fast local test runner (`bun test` + `scripts/bun-preload.ts`) and script runner | MIT | https://github.com/oven-sh/bun |

## On-Device AI, WASM & Diagnostics

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Rust (`moodsift-core`)** | Zero-dependency WASM crate (**ABI v5**) for scoring calibration, Bayesian quality, batch cosine similarity, z-score/rank norm, Rocchio pos/neg centroid, multi-interest max-sim, MMR diversity, DCG, and fuzzy search | Apache 2.0 | In-repo (`crates/moodsift-core/`) |
| **`@huggingface/transformers`** | Optional on-device explanation rewriter (`ort-web`, WebGPU/WASM) loaded lazily from public CDN | Apache 2.0 | https://github.com/huggingface/transformers.js |
| **Qwen3-0.6B-ONNX** | Optional commit-pinned **Best quality** explanation rewriter relayed via `/models/` (`79346d3`, `/no_think`) | Apache 2.0 | https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX |
| **LFM2.5-350M-ONNX** | Commit-pinned **Balanced / Fastest** default explanation rewriter relayed via `/models/` (`7dd4999`) | `other` (Liquid Open License — review before commercial use) | https://huggingface.co/onnx-community/LFM2.5-350M-ONNX |
| **bge-small-en-v1.5 (ONNX)** | Commit-pinned Taste v3 embedding model (`ea104da`, 384-d, 512 ctx, `q8` ~34 MB; WebGPU-first with WASM fallback) | MIT | https://huggingface.co/Xenova/bge-small-en-v1.5 |
| **`@sentry/svelte`** | Optional anonymous crash-only reporting (default ON outside localhost when DSN set; live opt-out) | MIT | https://github.com/getsentry/sentry-javascript |

## Fonts

All fonts are self-hosted via [Fontsource](https://fontsource.org) (zero Google Fonts / CDN network requests) under the [SIL Open Font License 1.1](https://openfontlicense.org/):

- **Default pairing (`Moodsift Cinema`):** **Space Grotesk Variable** (display), **Geist Variable** (body/UI), **Geist Mono Variable** (metadata/diagnostics), **Instrument Serif** static `400-italic` (hero mood accents only).
- **Optional presets (9 total):** Bricolage Grotesque, Inter, Manrope, DM Sans, Fraunces, Plus Jakarta Sans, IBM Plex Sans, IBM Plex Mono, and System.

## Testing & Quality

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Playwright** | Multi-engine UI matrix (Chromium, Firefox, WebKit) + browser-free `logic` project | Apache 2.0 | https://playwright.dev/ |
| **`@axe-core/playwright`** | Automated WCAG accessibility audits | MPL 2.0 | https://github.com/dequelabs/axe-core-npm |

## Design & Pattern Inspiration

- **CompressZ** — adapted `scripts/bun-preload.ts` placement, strict `bun.lock` ↔ `package-lock.json` parity checks, `.node-version`/`.nvmrc`, `STANDARDS.md`, `LIMITATIONS.md`, `ACCESSIBILITY.md`, `docs/TELEMETRY_POLICY.md`, and crash-only Sentry allowlist privacy model.
- **Hallmark / Anthropic `frontend-design` / `better-*` craft** — anti-slop rules, OKLCH chromatic neutrals, token purity, accessibility floors.
- **Apple TV+ / Spotlight / Hyprland** — Top Shelf hero, Spotlight underline input, sentence filter line, and icon chip bar patterns (no assets or branding copied).
- **SeriesGraph / Zen Browser / Limusic** — editorial profile popover, optional sidebar layout, Moods Spaces, and settings navigation patterns.
- **Jellyfin** — cast/crew navigation UX pattern (full library/collections/server-connect integration remains on hold).
