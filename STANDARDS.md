# STANDARDS.md — Review & Deployment Standards for Moodsift

Adapted from CompressZ's `STANDARDS.md` for Moodsift's Svelte 5 + Cloudflare
Workers + Rust/WASM stack.

## 1. Toolchain Isolation & Manifest Purity

1. **Canonical Runtime:** Node `26` (`.node-version`, `.nvmrc`) + `npm` + `package-lock.json` are canonical for GitHub Actions CI, Wrangler builds, and production.
2. **Bun Local Layer:** `bun.lock` and `bunfig.toml` (`preload = ["./scripts/bun-preload.ts"]`) are committed for fast local unit testing (`bun test tests/unit`) and scripts. Full direct-dependency version parity between `bun.lock`, `package.json`, and `package-lock.json` is enforced by `tests/unit/hallmark.test.ts`.
3. **Zero Bun-only APIs** in `src/`, `tests/`, or `scripts/*.mjs`.
4. **Zero Deno remnants** (`deno.json`, `deno.lock`, `tests/deno/`, or `deno` script mentions).

## 2. Cloudflare Worker Security & Proxy Boundaries

1. `wrangler.jsonc` keeps `"run_worker_first": true` so every request passes through `worker/index.ts`.
2. **Zero API keys in client bundles.** `TMDB_TOKEN`/`TMDB_KEY` and `OMDB_KEY` live exclusively in Cloudflare Worker secrets (or local `.env` via `worker/dev-proxy.ts`).
3. Every proxy handler enforces strict route/parameter allowlists, CORS origin validation (`worker/cors.ts`), empty `HEAD` bodies, and null-body status guards (`101`, `204`, `205`, `304`).
4. `/wasm/*.wasm` responses always carry `Content-Type: application/wasm`, `Cross-Origin-Resource-Policy: same-origin`, and immutable caching; clients verify SHA-256 checksums before instantiating.

## 3. UI & Accessibility Floor

- Svelte 5 runes (`$state`, `$derived`, `$props`) — zero React, zero `transition: all`.
- High-contrast `:focus-visible` outlines, full `prefers-reduced-motion: reduce` support, "Motion: Off always wins".
- Modular components (target `< 400 lines` per file where practical; no monolith drawers).
- WCAG 2.2 AA contrast in every dark and light palette.

## 4. Pre-Release Checklist

- [ ] `npm run test:unit` and `bun test tests/unit` report **identical pass counts**.
- [ ] `npm run lint` (`oxlint`) reports **0 warnings, 0 errors**.
- [ ] `npm run typecheck` (`tsc` + `svelte-check`) reports **0 errors**.
- [ ] `npm run test:rust` passes `cargo test` + `clippy --target wasm32-unknown-unknown -- -D warnings`.
- [ ] `npm run build` succeeds and `dist/assets/*.js` contains zero TMDB/OMDb secrets or direct third-party catalog URLs.
- [ ] 5-project Playwright CI matrix passes (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`).
