# Contributing to Moodsift

Issues and PRs are welcome. This doc covers the workflow the short
"Contributing" section in the README doesn't have room for.

## Before you start

For anything more than a small fix, open an issue first describing what
you want to change and why — it's a much faster path than a PR that
turns out to conflict with a design decision already made for a reason
(there are several documented in the README's Architecture section;
skim it before assuming something is an oversight rather than
deliberate).

## Project constraints (read before writing UI code)

- **No framework.** This is deliberately vanilla TypeScript + Vite — see
  the README's Stack section for why. New UI goes through
  `src/lib/dom.ts`'s `el()` helper, not React/Svelte/a template compiler
  or a new UI dependency.
- **Strict TypeScript, zero `any`** outside the two isolated
  worker-boundary casts that already exist. New code should not add a
  third.
- **Shared UI goes in a shared module.** If a piece of markup is used by
  more than one screen (see `providers-ui.ts`, `credits-ui.ts`,
  `rating-ui.ts`), it belongs in its own `src/lib/*-ui.ts` module, not
  duplicated in each screen.
- **Nothing leaves the browser except TMDB/OMDb API calls** (plus the
  opt-in on-device AI's runtime and model downloads, documented in
  PRIVACY.md). No new analytics, telemetry, or third-party call that
  isn't one of the documented Connectors in the README. If your change needs one, say so
  explicitly in the PR description — see PRIVACY.md.
- **Node 26 is canonical.** GitHub Actions CI workflows and Cloudflare Worker
  deployments via Wrangler use Node.js. Locally, prefer Bun for faster
  script execution and unit tests (`bun run lint`, `bun test tests/unit`).

## Local setup

```bash
npm install
cp .env.example .env
# fill in VITE_TMDB_TOKEN at minimum — see README Setup section
npm run dev
```

## Before opening a PR

```bash
npm run typecheck   # must be clean — strict mode, covers src/, worker/, tests/ and configs
npm run lint        # oxlint — must be clean
npm run build       # must succeed (runs typecheck first)
npm test            # Playwright fast gate: Chromium desktop + mobile (TMDB is mocked)
bun test tests/unit  # fast local unit tests (or `npm run test:unit` on Node 26)
```

For a change that touches layout or a browser API, also run the wider
matrix — it is slower but catches engine-specific regressions:

```bash
npm run test:devices   # tablet, 320px, landscape, WebKit/Firefox mobile
npm run test:engines   # WebKit and Firefox, desktop + mobile
npm run test:matrix    # all nine projects (the release check)
```

Run `npm run test:install` once to download Chromium for Playwright;
the wider matrix needs `npx playwright install chromium firefox webkit`.
Every Playwright command is pinned to **three workers**. Don't raise it:
the tests drive real multi-screen flows against one shared preview server,
so more workers measure the host, not the app.

The browser suite and the Node/Bun unit suite are disjoint. Browser specs are
`tests/*.spec.ts`; unit tests are `tests/unit/*.test.ts` (using `node:test` +
`node:assert/strict`) and are excluded from `playwright.config.ts` (`testMatch`
is `**/*.spec.ts`, `testIgnore: [/unit/]`) while still type-checked by
`tsc --noEmit`. If you add a pure-logic test, put it under `tests/unit/` and
don't spin up a browser for code that needs no DOM. Keep relative runtime
imports using explicit `.ts` extensions and avoid non-erasable TS syntax in
pure modules so Node 26's strip-only loader runs them with zero flags.

CI runs `npm audit`, typecheck, oxlint, unit tests, and builds `dist/`,
`dist-e2e/`, and `dist-e2e-nokey/` once, then fans out to Lighthouse CI and
four parallel sharded Playwright runners on Node 26 (plus CodeQL). New UI or
behaviour should come with a test (and an axe scan for
new Settings sections, card types, design styles or search types). Visual
snapshots are opt-in (`npm run test:visual`) and not committed.

Tests don't cover real model downloads or real-device inference. If your
change touches the on-device AI or WebGPU/WASM paths, say in the PR
description what you tested by hand (which models/backends, which
devices and browsers) and what you couldn't.

## Commit / PR style

- Keep PRs scoped to one change. A refactor and a new feature in the
  same PR is harder to review and harder to revert if one half needs to
  be undone.
- Update `CHANGELOG.md` for anything user-visible — see existing entries
  for the format (Added / Changed / a short "why", not just "what").
- If you touched a file listed in the README's Architecture section and
  the one-line description there is now wrong, update it in the same
  PR.

## What's especially welcome

- Bug reports with reproduction steps, especially anything region- or
  locale-specific (streaming-provider data genuinely varies by country
  — see `region.ts` — so "doesn't match what I see locally" reports are
  useful even when they turn out to be JustWatch data gaps rather than
  app bugs).
- Accessibility fixes — axe scans run in CI, but automated checks don't
  replace real keyboard and screen-reader testing, so manual findings
  are very welcome.
- Performance regressions caught by bundle-size or load-time changes.

## What's out of scope (for now)

- A backend/server account system. The local-profile approach
  (`profile.ts`) is a deliberate design choice, not a placeholder — see
  its file header for the reasoning. Proposals to add server accounts
  should start as an issue, not a PR.
- New UI frameworks or state-management libraries.

## AI coding agents

If you use an AI coding tool, point it at [AGENTS.md](./AGENTS.md). It
summarises the constraints above, the commands, and the repo's
conventions. You are still responsible for what you submit.

## Code of conduct

This project follows the Contributor Covenant — see
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Reporting a security issue

Do not open a public issue for security vulnerabilities — see
[SECURITY.md](./SECURITY.md) for the reporting process.
