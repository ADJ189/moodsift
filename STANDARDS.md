# STANDARDS.md — Review & Deployment Standards for Moodsift

Adapted from CompressZ's `STANDARDS.md` for Moodsift's Svelte 5 + Cloudflare
Workers + Rust/WASM stack.

## 1. Toolchain Isolation & Manifest Purity

1. **Canonical Runtime:** Node `26` (`.node-version`, `.nvmrc`) + `npm` + `package-lock.json` are canonical for GitHub Actions CI, Wrangler builds, and production.
2. **Bun Local Layer:** `bun.lock` and `bunfig.toml` (`preload = ["./scripts/bun-preload.ts"]`) are committed for fast local unit testing (`bun test tests/unit`) and scripts. Full direct-dependency version parity between `bun.lock`, `package.json`, and `package-lock.json` is enforced by `tests/unit/hallmark.test.ts`.
3. **Zero Bun-only APIs** in `src/`, `tests/`, or `scripts/*.mjs`.
4. **Zero Deno remnants** (`deno.json`, `deno.lock`, `tests/deno/`, or `deno` script mentions).

## 2. Cloudflare Worker Security & Proxy Boundaries

1. `wrangler.jsonc` keeps `"run_worker_first": true`, `"compatibility_flags": ["fetch_redirect_error"]`, `"redact_query_string": true`, and `"traces": { "enabled": false }`.
2. **Zero API keys in client bundles.** `TMDB_TOKEN`/`TMDB_KEY` and `OMDB_KEY` live exclusively in Cloudflare Worker secrets (or local `.env` via `worker/dev-proxy.ts`).
3. Every proxy handler enforces strict route/parameter allowlists, per-relay rate limits (`worker/rate-limit.ts`), CORS origin validation (`worker/cors.ts`), empty `HEAD` bodies, and null-body status guards (`101`, `204`, `205`, `304`).
4. `worker/index.ts` enforces `Content-Security-Policy`, `COOP: same-origin`, `COEP: credentialless`, and blocks public `*.map` asset requests.
5. `/wasm/*.wasm` responses carry `Content-Type: application/wasm`, `Cross-Origin-Resource-Policy: same-origin`, and immutable caching; clients verify SHA-256 checksums before instantiating (ABI v5).

## 3. UI, Accessibility & Hallmark Floor

- Svelte 5 runes (`$state`, `$derived`, `$props`) — zero React, zero `transition: all`.
- High-contrast `:focus-visible` outlines, full `prefers-reduced-motion: reduce` support, **"Motion: Off always wins."**
- OKLCH token purity, no purple-blue gradients, no uppercase eyebrows, no decorative `·` separators, no card-in-card nesting.
- TMDB text-only non-endorsement notice in **Settings → About & Advanced** only (absent from Landing, zero logo SVG); deferred Jellyfin routes absent from `src/lib/router.ts`.
- WCAG 2.2 AA contrast in every dark and light palette.
- `tests/unit/hallmark.test.ts` guards `defaultValue: 'graphite'` in `settings-schema.ts`, absence of duplicate `tests/local-ai-matrix.spec.ts`, version parity, and `bun.lock` sync.

## 4. Pre-Release Checklist

- [ ] `npm run test:unit` and `bun test tests/unit` report **identical pass counts** (currently `122/122` across 21 files on Node 26; CI floor `>= 105`).
- [ ] `npm run lint` (`oxlint`) reports **0 warnings, 0 errors**.
- [ ] `npm run typecheck` (`tsc` + `svelte-check`) reports **0 errors**.
- [ ] `npm run test:logic` passes all 8 pure-Node Playwright specs.
- [ ] `npm run test:rust` passes `cargo test` + `clippy --target wasm32-unknown-unknown -- -D warnings`.
- [ ] `npm run build` succeeds and `dist/assets/*.js` contains zero TMDB/OMDb secrets or direct third-party catalog URLs.
- [ ] `npm run ai:manifest:check` passes (26 verified SHA-256 entries) when changing AI or embedding models.
- [ ] 5-project Playwright UI CI matrix passes (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`) + `logic-specs`.
