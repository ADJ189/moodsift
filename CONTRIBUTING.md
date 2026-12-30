# Contributing to Moodsift

Issues and PRs are welcome. This doc covers the workflow the short
"Contributing" section in the README doesn't have room for.

## Before you start

For anything more than a small fix, open an issue first describing what you
want to change and why so it aligns with Moodsift's locked decisions and
invariants (see [AGENTS.md](./AGENTS.md) and [STANDARDS.md](./STANDARDS.md)).

## Project constraints

- **Svelte 5 runes, zero React.** Build UI under `src/components/` with runes state bridges under `src/state/*.svelte.ts`. Keep pure domain modules in `src/lib/` free of Svelte imports and Node 26 strip-only safe (explicit `.ts` extensions on relative runtime imports).
- **Strict TypeScript, zero new `any`.** `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noFallthroughCasesInSwitch` are enabled.
- **Proxy-only external API transport.** All TMDB, OMDb, artwork, WASM, and model requests go through the Cloudflare Worker relays (`/api/tmdb/*`, `/api/omdb`, `/api/img/*`, `/models/*`) with server-side secrets. Flag any new outbound request or storage key and update `PRIVACY.md` and `CREDITS.md`.
- **Node 26 is canonical.** GitHub Actions CI and Wrangler deploys use Node 26. Locally, prefer Bun for fast script and unit-test execution (`bun run lint`, `bun test tests/unit`).
- **Hallmark & accessibility floor.** Use design tokens, `:focus-visible`, `prefers-reduced-motion` ("Motion: Off always wins"), WCAG 2.2 AA contrast, no `transition: all`, no uppercase eyebrows, and no decorative `·` separators.

## Local setup

```bash
npm install
cp .env.example .env
npm run dev
```

## Before opening a PR

```bash
npm run typecheck     # strict TS 7 + svelte-check across src/, worker/, tests/ and configs
npm run lint          # oxlint — 0 warnings, 0 errors
npm run build         # typecheck + production Vite build
bun test tests/unit   # 19 unit suites / 110 tests (or `npm run test:unit` on Node 26)
npm run test:logic    # 8 pure-Node Playwright specs (no browser launched)
npm test              # Playwright UI gate: Chromium desktop + mobile (mocked TMDB)
```

For layout or browser-API changes, also run:

```bash
npm run test:devices  # tablet, 320px, landscape, WebKit/Firefox mobile
npm run test:engines  # WebKit and Firefox, desktop + mobile
npm run test:matrix   # all 10 projects (logic + 9 browser projects)
```

Every Playwright command is pinned to **`workers: 3`**. Pure-Node specs without
a `page` fixture belong in `NON_BROWSER_SPECS` in `playwright.config.ts` so
they run once in `--project=logic` instead of repeating inside every browser
runner. Pure-logic unit tests belong in `tests/unit/*.test.ts` (`node:test` +
`node:assert/strict`) and pass identically on Node 26 and Bun.

CI runs:
- `ci.yml`: parallel `typecheck`, `oxlint`, Node 26 unit tests (`>= 105` floor), `dist/` build, path-filtered `rust-wasm` tests/clippy, and `npm audit --audit-level=high`.
- `e2e.yml`: shared `dist-e2e/` + `dist-e2e-nokey/` build (3-day artifact retention), `logic-specs` job (zero browser install), and 5 UI-only browser runners (`chromium-desktop`, `chromium-mobile`, `webkit-desktop`, `webkit-mobile`, `firefox-desktop`).
- `lighthouse.yml`: Lighthouse CI (`v13`).
- `codeql.yml`: `javascript-typescript`, `actions`, and `rust` (`security-extended`).

Tests do not cover real model downloads or real-device LLM inference. If your PR
touches on-device AI or WebGPU/WASM paths, state what you tested by hand and
what you could not run.

## Commit / PR style

- Keep PRs scoped to one change. Use Conventional Commits.
- Update `CHANGELOG.md` for user-visible changes (`Added` / `Changed` / `Fixed` + honest `Verification`).
- Keep `README.md`, `AGENTS.md`, `PRIVACY.md`, `CREDITS.md`, `SECURITY.md`, and `docs/` in sync when changing architecture or invariants.

## What's out of scope (for now)

- A server account system (local profile in `src/lib/profile.ts` is deliberate).
- Switching UI frameworks or re-introducing removed legacy/Jellyfin routes.

## Reporting a security issue

Do not open a public issue — see [SECURITY.md](./SECURITY.md).
