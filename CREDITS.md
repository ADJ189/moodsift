# CREDITS & Attributions

Moodsift is built on free external APIs, open-source libraries, self-hosted
fonts, and design inspiration from other local-first projects. None of these
projects or services endorse Moodsift.

Moodsift itself is licensed under the **Apache License 2.0** ([LICENSE](./LICENSE)).

---

## External APIs & Data Sources

| Service | What it does here | Tier / License | Link |
| --- | --- | --- | --- |
| **TMDB (The Movie Database)** | Core movie & TV catalog, genres, cast/crew, director credits, recommendations, similarity, and watch providers. Proxied server-side through `/api/tmdb/*` and `/api/img/*`. | Free non-commercial API key required (not endorsed or certified by TMDB) | https://www.themoviedb.org/ |
| **JustWatch** | Streaming/watch-provider availability supplied through TMDB’s `/watch/providers` endpoint. | Provided via TMDB API | https://www.justwatch.com/ |
| **OMDb API** | Optional secondary rating signal (Rotten Tomatoes, Metacritic, IMDb scores). Proxied server-side through `/api/omdb`. | Free tier (1,000 req/day) with API key | https://www.omdbapi.com/ |
| **Letterboxd** | Parses user-exported `ratings.csv` locally in the browser (`src/lib/letterboxd.ts`). No API or server access. | Local user file only | https://letterboxd.com/ |
| **IMDb** | Parses user-exported "Your Ratings" CSV locally in the browser (`src/lib/imdb.ts`). No scraping or server access. | Local user file only | https://www.imdb.com/ |

---

## Self-Hosting: Creating Free API Keys

If you fork or self-host Moodsift on your own Cloudflare Worker, create your
own free API keys from the respective services. Store them as **Cloudflare
Worker secrets** (never commit them to git and never prefix them with `VITE_`):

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
1. Request a free key at <https://www.omdbapi.com/apikey.aspx> (select the free 1,000 daily requests plan and verify your email).
2. Add it to Cloudflare Workers (or `.env` locally):
   ```bash
   wrangler secret put OMDB_KEY
   ```

### 3. Sentry (optional — anonymous crash-only error reporting)
1. Create a free account at <https://sentry.io/> and create a **Svelte** project.
2. Copy the project DSN and pass it as a **build-time** variable (`VITE_SENTRY_DSN`).
3. Leave `VITE_SENTRY_DSN` unset to disable Sentry completely.

---

## Frontend, Edge & Runtime

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Svelte 5** | Reactive UI shell, runes state bridges, and screens | MIT | https://github.com/sveltejs/svelte |
| **Vite 8 (Rolldown / Oxc)** | Dev server, proxy middleware host, and production bundler | MIT | https://vite.dev/ |
| **TypeScript 7** | Strict static type checking | Apache 2.0 | https://github.com/microsoft/TypeScript |
| **oxlint** | Fast Rust linter (96 rules) | MIT | https://github.com/oxc-project/oxc |
| **Cloudflare Workers & Wrangler** | Edge runtime serving static assets, Worker API/image/WASM/model relays, COOP/COEP, and CSP headers | Apache 2.0 / MIT | https://developers.cloudflare.com/workers/ |
| **Node.js 26** | Canonical CI, build, and `node --test` runtime | MIT | https://nodejs.org/ |
| **Bun** | Fast local test runner (`bun test` + `scripts/bun-preload.ts`) and script runner | MIT | https://github.com/oven-sh/bun |

## On-Device AI, WASM & Diagnostics

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Rust (`moodsift-core`)** | Zero-dependency WASM kernels for scoring calibration, Bayesian quality, batch similarity, DCG, and fuzzy search | Apache 2.0 | In-repo (`crates/moodsift-core/`) |
| **`@huggingface/transformers`** | Optional on-device explanation rewriter loaded lazily from public CDN | Apache 2.0 | https://github.com/huggingface/transformers.js |
| **Qwen2.5-0.5B / SmolLM2-360M / SmolLM2-135M (ONNX)** | Commit-pinned, SHA-256-verified models relayed via `/models/` | Apache 2.0 (see model cards) | https://huggingface.co/onnx-community |
| **`lz-string`** | Storage-optimisation compression for `cinematch.profile.v2` (not encryption) | WTFPL / MIT | https://github.com/pieroxy/lz-string |
| **`@sentry/svelte`** | Optional anonymous crash-only reporting (default ON outside localhost when DSN set; live opt-out) | MIT | https://github.com/getsentry/sentry-javascript |

## Fonts

All fonts are self-hosted via [Fontsource](https://fontsource.org) (zero Google Fonts network requests) under the [SIL Open Font License 1.1](https://openfontlicense.org/):
**Sora, Manrope, Inter, Space Grotesk, DM Sans, Bricolage Grotesque, Fraunces, Plus Jakarta Sans, IBM Plex Sans, IBM Plex Mono.**

## Testing & Quality

| Project | Purpose | License | Link |
| --- | --- | --- | --- |
| **Playwright** | Multi-engine E2E & matrix testing (Chromium, Firefox, WebKit) | Apache 2.0 | https://playwright.dev/ |
| **`@axe-core/playwright`** | Automated WCAG accessibility audits | MPL 2.0 | https://github.com/dequelabs/axe-core-npm |

## Design & Pattern Inspiration

- **CompressZ** — adapted `scripts/bun-preload.ts` placement, strict `bun.lock` ↔ `package-lock.json` parity checks, `.node-version`/`.nvmrc`, `STANDARDS.md`, `LIMITATIONS.md`, `ACCESSIBILITY.md`, `docs/TELEMETRY_POLICY.md`, and crash-only Sentry allowlist privacy model.
- **SeriesGraph** — editorial profile popover and avatar system inspiration (no code or assets copied).
- **Zen Browser / Limusic** — optional sidebar layout, Moods Spaces, and settings search inspiration (patterns only).
- **Jellyfin** — cast/crew navigation UX pattern (full library/collections/server-connect integration is currently on hold).
