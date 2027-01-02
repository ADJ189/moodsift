# Moodsift UI Audit Remediation Plan (Desktop + Mobile)

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve the verified Hallmark, Unslop, and mobile polish/proof gaps from the 2026-12-31 consolidated UI audit while locking anti-slop regressions behind existing automated tests and deferring product-direction choices for explicit maintainer sign-off.

**Architecture:** Fixes are split into three phases: **Phase 1** executes deterministic, high-signal UI/CSS/icon/test fixes that require zero product-direction changes; **Phase 2** isolates product/architecture decisions (variant matrix, preset positioning, PWA, token codemod, optional Hairline specimen) so no unapproved design direction is silently baked in; **Phase 3** runs the rendered/device checks the static audit could not prove. All automated gates build on existing Moodsift tooling (`tests/unit/hallmark.test.ts`, `tests/focus-hitboxes.spec.ts`, `bun test tests/unit`, `npm run test:unit`, `oxlint`, `typecheck`, `build`).

**Tech Stack:** Svelte 5 (runes), Strict TypeScript (`tsc` 7.1 + `svelte-check`), Vite 8, `oxlint`, Bun / Node 26 `node --test`, Playwright 1.66.1 (`workers: 3`).

**Spec:** User-supplied "Moodsift UI audit — main, 2026-12-31 (desktop + mobile, consolidated)", [design.md](../../../design.md), and [AGENTS.md](../../../AGENTS.md).

---

## Pre-flight: Local Tree Deltas vs. `7cdd73b` Static Audit

Before running any task, account for these verified discrepancies found in `c:\Users\user\Downloads\moodsift` (HEAD `d99adbd` with extensive uncommitted changes already present in the working tree — isolate edits cleanly and do not revert unrelated changes):

1. **Dynamic `theme-color` already exists post-mount:** `syncBrowserChrome()` in `src/lib/appearance.ts:487-498` already updates `<meta name="theme-color">` from `--bg-0`. Two real gaps remain: (a) pre-JS flash because `index.html`'s inline boot script updates `--boot-bg` without updating `meta[name="theme-color"]`, and (b) Cinema Graphite's `--bg-0` is `oklch(0.13 0.008 260)` — verify/normalize to hex for older mobile browser chrome compatibility (Task 5).
2. **`.lc-pause` hit box is already `44 × 44 px`:** `src/styles/landing-carousel.css:452-453` sets `width: 44px; height: 44px` on `.lc-pause`; only its `::before` visual circle (`:464-465`) is `30 × 30 px`. No fix needed — add an assertion in Task 3 to prove it.
3. **Two extra middle-dot (`·`) sites missed by the audit:**
   - `src/components/rating/RatingScreen.svelte:245` (`\u00b7`)
   - `src/lib/card-format.ts:25` (`\u00b7`)
4. **Hardcoded aurora-violet drop shadow on brand logo:** `src/styles/header.css:62` applies `filter: drop-shadow(0 0 6px rgba(167, 139, 250, 0.35))` even on the default Cinema Graphite palette (Task 4).
5. **9 distinct `max-width` breakpoints (not 10):** Current CSS grep finds `1020, 860, 720, 640, 560, 520, 480, 420, 360` (plus `min-width: 521px`; `600px` is not present).
6. **`design.md` internal conflict on italic accent:** `design.md` §3 bans eyebrow labels and decorative `·` clutter, while §4 explicitly permits `Instrument Serif` `400-italic` for "hero mood accents only". Task 4 explicitly reconciles the doc and the component instead of leaving them contradictory.
7. **Unverified `avatar-color` / quiz CSS lines:** `.quiz-option-icon` is at `src/styles/quiz.css:104-107` (not `:133`); `AVATAR_COLOR_CHOICES` in `src/components/shell/ProfilePopover.svelte:10` starts with `#a78bfa` and every swatch repeats `aria-label="Use this color"`.
8. **Skills scope note:** Astryx (React 19 + StyleX) and 21st Dev MCP (React/Tailwind/shadcn + OAuth) are excluded per zero-React gate in `tests/unit/hallmark.test.ts` and standing rules. Hallmark (Floor / Reflex / Finish), Unslop (direction, color, icons, motion/visuals), and optional Hairline (specimen-first empty-state accent) govern this plan.

## Global Constraints

- **Svelte 5 runes, zero React, zero new heavy deps.** enforced by `tests/unit/hallmark.test.ts`.
- **Strict TypeScript, zero new `any`.** Keep explicit `.ts` extensions on relative runtime imports in pure modules under `src/lib/` (Node 26 strip-only compatibility).
- **Locked product decisions (`AGENTS.md`):** Settings stays on the persistent desktop left-rail + animated pill layout with `defaultValue: 'graphite'` and `ICON.settings`; TMDB attribution remains text-only inside **Settings → About & Advanced** (absent from Landing, zero logo SVG); `/library` and `/collections` stay absent from `src/lib/router.ts`; `APP_VERSION` stays `1.15.0` matching `package.json`.
- **Hallmark & Accessibility floor:** Minimum `44 × 44 px` touch targets on coarse pointers, `:focus-visible` outlines, no `transition: all`, WCAG 2.2 AA contrast (≥ 4.5:1 body), no purple-blue gradients, no card-in-card nesting, no uppercase eyebrows, **"Motion: Off always wins."**
- **Verification baseline (run after Phase 1):** `bun run typecheck`, `bun run lint` (0 warnings, 0 errors), `bun run build`, `bun test tests/unit` and `npm run test:unit` (identical pass counts, ≥ 122), `npm run test:logic`, and `npx playwright test tests/focus-hitboxes.spec.ts --project=chromium-mobile --project=chromium-small --project=chromium-desktop` (workers ≤ 3).
- **PowerShell 5.1 shell note:** Chain commands with `;` and check `$LASTEXITCODE`, never `&&` or `||`.

## Review Focus

1. **Coarse-pointer star row overflow at 320px:** Widening `.star` touch targets from `28px` toward `44px` inside a 2-column compact card on a `320px` phone (`~140px` card width) can push 5 stars past the card edge (`5 × 44 = 220px`). Test horizontal overflow (`scrollWidth <= clientWidth`) at `320×640` and keep `.star` hit width as generous as fits cleanly (or use negative-margin/pseudo-element padding / `gap` + single-column/modal rating guidance) without clipping. (Pinned in Task 1 & Task 3.)
2. **16px input font-size wrapping inside narrow facet/region rows:** Raising `.facet-input`, `.facet-select`, `.stg-search`, `.profile-name-input`, and `.region-select` to `1rem` can clip or overflow inside `grid-template-columns: 1fr 1fr` year ranges or inside the watch-providers header at `320px`. Test no text truncation overflow and `font-size >= 16px` at `390px` and `320px`. (Pinned in Task 2 & Task 3.)
3. **Quiz option SVG icon alignment & accessibility:** Replacing emoji strings with inline SVG icons from `ICON` must keep `aria-hidden="true"` on icons, preserve crisp `currentColor` contrast across dark/light palettes and selected state, and not break any test matching quiz option accessible names. (Pinned in Task 4.)
4. **Middle-dot replacement changing existing unit/E2E assertions:** Removing `·` in `card-format.ts`, `llm.ts`, `ai-diagnostics.ts`, `browser-profile.ts`, and `RatingScreen.svelte` may touch exact-string assertions in unit or Playwright tests. Search and update only affected test strings without weakening assertions. (Pinned in Task 4.)
5. **Pre-JS `theme-color` with OKLCH default palette:** `syncBrowserChrome()` currently writes raw `oklch(...)` from `--bg-0` into `<meta name="theme-color">`, which some mobile WebKit/Chromium builds ignore or fall back to `#111216`/black. Normalize or supply hex via the palette map used in `index.html` boot script. (Pinned in Task 5.)

---

## Phase 1 — Immediate Fixes (Hallmark Floor, Mobile Polish & Proof Depth)

### Task 1: Coarse-pointer touch target floor (M1 + Part 2 issue 4)

**Files:**
- Modify: `src/styles/header.css:199-211` (avatar picker), `src/styles/header.css:74-160` (header chrome audit)
- Modify: `src/styles/cards.css:425-449` (compact compare button)
- Modify: `src/styles/results.css:757-772` (coarse `.star` width + safe fit on narrow 2-column grids)
- Modify: `src/styles/landing-carousel.css:568-577` (`.lc-nav` width at `<= 360px`)
- Modify: `src/styles/primitives.css:223-248` (add `.app-header-link` / any uncovered header button on coarse pointers)
- Test: `tests/focus-hitboxes.spec.ts` (assertions added in Task 3, run together)

**Interfaces:**
- Consumes: existing `--hit: 44px` custom property from `src/styles/primitives.css:7`
- Produces: all coarse-pointer interactive controls in ProfilePopover, compact TitleCard, Results/Search StarRating (where container width permits), Landing carousel nav, and Header chrome meeting `min-width: var(--hit); min-height: var(--hit)` (with documented narrow-grid handling for 5-star row).

- [ ] **Step 1: Fix avatar picker coarse-pointer sizes in `src/styles/header.css:199-211`**

Change `.avatar-swatch` from `32px` to `var(--hit)` and `.avatar-emoji-choice` from `40px` to `var(--hit)` inside `@media (pointer: coarse)` (keep fine-pointer `24px`/`28px` compact so desktop popover stays tight). Confirm `.profile-popover` wraps cleanly with `flex-wrap: wrap; gap: 8px;` and `max-width: min(300px, calc(100vw - 24px))` so 44px swatches never clip on 320px screens.

- [ ] **Step 2: Fix compact card `.compare-btn` coarse-pointer height in `src/styles/cards.css:443-449`**

Inside the existing `@media (pointer: coarse)` block at `cards.css:443`, add `:root[data-card-type='compact'] .compare-btn { min-height: var(--hit); }`.

- [ ] **Step 3: Improve coarse-pointer `.star` target width & spacing in `src/styles/results.css:757-772`**

`5 × 44px = 220px` overflows a 2-column phone grid (~140–170px wide per card). Keep `.modal-card .star` at `min-width: var(--hit); min-height: var(--hit);` (modal has room). For card `.star` rows on coarse pointers:
- Set `min-width: 34px; min-height: var(--hit);` inside single-column / comfortable cards where container allows, and ensure `.star-row` gap is `>= 2px` (`gap: 4px` when card width permits) with zero horizontal overflow at `320px`.
- Verify visually/via bounding-box test in Task 3 that 5 stars never overflow `.result-body` at `320×640` or `390×844`. Document why card-inline stars use `34px` width while modal stars are full `44×44` (matching WCAG 2.2 SC 2.5.8 spacing exception + keeping 2-col grid intact) OR switch compact 2-col cards to open rating cleanly in detail modal if `34px` still causes mis-taps in Phase 3.

- [ ] **Step 4: Keep `.lc-nav` at `44px` width on `<= 360px` in `src/styles/landing-carousel.css:568-577`**

Remove `width: 40px;` override on `.lc-nav` at `@media (max-width: 360px)` (tighten `.lc-explore` padding slightly instead if horizontal room is tight).

- [ ] **Step 5: Close header button gap in `src/styles/primitives.css:223-230`**

Add `.app-header-link` to the coarse-pointer `min-width: var(--hit); min-height: var(--hit);` group so the icon-only header link on `<= 480px` phones (currently `36×36` at `src/styles/header.css:125-126`) hits `44×44`.

- [ ] **Step 6: Verify build/type/lint**

Run: `bun run typecheck; bun run lint`
Expected: 0 errors, 0 warnings.

---

### Task 2: Eliminate iOS focus-zoom input floor (M2)

**Files:**
- Modify: `src/styles/search.css:56-65` (`.region-select`)
- Modify: `src/styles/search.css:240-253` (`.facet-input`, `.facet-select`)
- Modify: `src/styles/settings/shell.css:70-80` (`.stg-search`)
- Modify: `src/styles/header.css:280-290` (`.profile-name-input`)

**Interfaces:**
- Consumes: root `--text-scale` (inherits cleanly when using `1rem`)
- Produces: every focusable `<input>` and `<select>` renders at computed `font-size >= 16px` (`1rem`) on default text scale (`100%`), preventing iOS Safari auto-zoom on focus while preserving height/visual balance via padding.

- [ ] **Step 1: Raise `.facet-input` and `.facet-select` to `font-size: 1rem` in `src/styles/search.css:240-253`**

Adjust horizontal padding slightly (e.g. `padding: 6px 8px`) if needed so 4-digit years (`2016`) never truncate inside the 2-column `.facet-row` grid at `320px`.

- [ ] **Step 2: Raise `.region-select` from `0.6875rem` (11px) to `1rem` in `src/styles/search.css:56-65`**

Adjust vertical/right padding (`padding: 8px 28px 8px 12px`) and confirm `max-width: 100%` so long country names truncate cleanly instead of widening the detail modal.

- [ ] **Step 3: Raise `.stg-search` to `font-size: 1rem` in `src/styles/settings/shell.css:70-80`**

Keep `min-height: 40px` (already bumped to `var(--hit)` on coarse pointers via `primitives.css:245`).

- [ ] **Step 4: Raise `.profile-name-input` to `font-size: 1rem` in `src/styles/header.css:280-290`**

Keep `min-width: 0; flex: 1;` so the name input stays bounded inside the popover header.

- [ ] **Step 5: Verify no style/type regressions**

Run: `bun run typecheck; bun run lint`
Expected: 0 errors, 0 warnings.

---

### Task 3: Strengthen `tests/focus-hitboxes.spec.ts` proof depth (M4)

**Files:**
- Modify: `tests/focus-hitboxes.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2 selectors (`.avatar-swatch`, `.avatar-emoji-choice`, `.compare-btn`, `.lc-nav`, `.lc-pause`, `.app-header-link`, `.facet-input`, `.facet-select`, `.region-select`, `.stg-search`, `.profile-name-input`)
- Produces: automated Playwright hitbox + `font-size >= 16px` + no-horizontal-overflow assertions across `390×844` and `320×640`.

- [ ] **Step 1: Expand the coarse-pointer test in `tests/focus-hitboxes.spec.ts:146-191` to assert M1 selectors**

In addition to existing `.search-hitarea`, `.sfb-chip`, `.sfb-sort`, `.star`:
- On `/`: assert `.lc-nav` (`w >= 44 && h >= 44`), `.lc-pause` (`w >= 44 && h >= 44`), and `.app-header-link` (when visible on coarse mobile) (`w >= 44 && h >= 44`).
- Open profile popover: assert `.avatar-swatch` (`w >= 44 && h >= 44`) and `.avatar-emoji-choice` (`w >= 44 && h >= 44`) on coarse pointers, and `.profile-name-input` computed `fontSize >= 16`.
- On results with `cardType: 'compact'`: assert `.compare-btn` (`h >= 44`) on coarse pointers and `.star-row` does not overflow `.result-body` (`row.scrollWidth <= body.clientWidth + 1`).
- On `/search` (filters open) and Settings: assert `.facet-input`, `.facet-select`, and `.stg-search` computed `fontSize >= 16`.
- On TitleDetailModal: assert `.region-select` computed `fontSize >= 16` (if providers region select is rendered) and `.modal-card .star` (`w >= 44 && h >= 44`).

- [ ] **Step 2: Add a `320×640` narrow-phone overflow & hitbox test**

Assert `document.documentElement.scrollWidth <= window.innerWidth` on `/`, `/search` (with filters open), and Settings drill-in at `320×640`, plus `.lc-nav` still `>= 44×44`.

- [ ] **Step 3: Add a landscape (`844×390`) smoke check**

Assert no clipped/unreachable dock or settings close button and `scrollWidth <= innerWidth`.

- [ ] **Step 4: Run targeted Playwright specs (before/after Tasks 1–2 as TDD red/green if desired)**

Run: `npm run build:e2e; $env:PLAYWRIGHT_SKIP_BUILD='1'; npx playwright test tests/focus-hitboxes.spec.ts --project=chromium-mobile --project=chromium-small --project=chromium-landscape --project=chromium-desktop`
Expected: PASS on all 4 projects.

---

### Task 4: Remove surviving Hallmark & Unslop tells (Part 2 issues 2 & 7)

**Files:**
- Modify: `src/styles/landing.css:70-85` (remove `.eyebrow` usage and decide `.landing-mood-accent`)
- Modify: `src/components/results/ResultsScreen.svelte:818,847` (remove eyebrow labels `"building your picks"` / `"your picks"`)
- Modify: `src/components/landing/TopShelfHero.svelte:545` + `src/styles/landing-carousel.css:54-59` (replace `.lc-eyebrow` with plain semantic heading or inline meta)
- Modify: `src/components/landing/LandingScreen.svelte:71-74` (remove or demote `.landing-mood-accent` — align with `design.md` §3 vs §4)
- Modify: `src/lib/icons.ts` (add crisp 20×20 `currentColor` SVG icons for quiz options)
- Modify: `src/data/quiz-questions.ts:28-97` + `src/components/quiz/QuizScreen.svelte:121` + `src/styles/quiz.css:104-111` (render SVG icons instead of OS-dependent emoji)
- Modify: `src/styles/header.css:62` (replace hardcoded violet `rgba(167, 139, 250, 0.35)` drop-shadow with subtle neutral or `--violet` token)
- Modify: `src/components/landing/SampleCard.svelte:6` (replace invented `"94% match"` with honest `"Sample"` / unnumbered meter)
- Modify middle-dot (`·` / `\u00b7`) separators to `/` or clean spacing in:
  - `src/lib/llm.ts:328,642`
  - `src/lib/ai-diagnostics.ts:237`
  - `src/lib/browser-profile.ts:67,78,89,100,111,122`
  - `src/lib/card-format.ts:25`
  - `src/components/rating/RatingScreen.svelte:245`
- Modify: `design.md` §3 & §4 (reconcile italic accent rule explicitly with the chosen Landing treatment)
- Modify: `tests/unit/hallmark.test.ts` (add regression gates)
- Test: update any unit/E2E assertions matching old `·` strings or `"94% match"`

**Interfaces:**
- Consumes: `ICON` map & `Icon.svelte` component (`src/lib/icons.ts`, `src/components/ui/Icon.svelte`)
- Produces: zero eyebrow classes, zero emoji icons in quiz options, zero decorative `·` separators in `src/`, zero invented `"94% match"` string, zero hardcoded violet drop-shadow in `header.css`.

- [ ] **Step 1: Add failing anti-slop checks to `tests/unit/hallmark.test.ts`**

Add assertions checking:
- No `.eyebrow` or `.lc-eyebrow` class remains in `src/components/` or `src/styles/`.
- No ` · ` or `\u00b7` metadata separator remains in `src/lib/` or `src/components/`.
- `src/data/quiz-questions.ts` uses `ICON` keys (e.g. `iconKey`) rather than raw emoji strings.
- `src/components/landing/SampleCard.svelte` does not contain a hardcoded `% match` number.
- `src/styles/header.css` does not hardcode `rgba(167, 139, 250`.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `bun test tests/unit/hallmark.test.ts`
Expected: FAIL on each new anti-slop assertion.

- [ ] **Step 3: Remove eyebrows & reconcile italic hero line**

- `ResultsScreen.svelte:818,847`: delete `<p class="eyebrow">building your picks</p>` and `<p class="eyebrow">your picks</p>` (the `<h2>` right below already states both cleanly).
- `TopShelfHero.svelte:545`: change `<p class="lc-eyebrow">Popular picks</p>` to a plain sentence-case `<h2>` (`class="lc-heading"`, `font-family: var(--font-body)` or `--font-display`, no mono tracked cyan eyebrow styling). Remove `.eyebrow` and rename `.lc-eyebrow` in CSS.
- `LandingScreen.svelte:71-74` + `design.md`: **recommended default** — remove the pre-H1 `.landing-mood-accent` line so the H1 stands as the sole hero focal point, and update `design.md` §4 to stop prescribing italic pre-H1 hero accents (note: if the maintainer wants to keep Instrument Serif italic as a signature brand touch, keep it inline inside the subhead or document it explicitly in `design.md` §3 as a scoped exception).

- [ ] **Step 4: Replace quiz emoji icons with `ICON` inline SVGs**

Add clean 20×20 stroke-`1.6` SVG icons (matching `src/lib/icons.ts` conventions) for any missing quiz concepts (bolt, smile, heart, spark/planet, ghost/flame, compass already exists, film, tv, shuffle/any, rewind, disc, sparkles, moon already exists, sun already exists, bulb, globe, speech, palette already exists, sofa, video, user already exists, users, home). Update `QuizOption.icon` in `src/lib/types.ts` (or use `icon: keyof typeof ICON`), render `<Icon svg={ICON[opt.icon]} size={20} />` in `QuizScreen.svelte:121`, and size `.quiz-option-icon` as a crisp `24×24` flex box in `src/styles/quiz.css:104-111`. Keep `aria-hidden="true"` so accessible button labels remain purely `opt.label`.

- [ ] **Step 5: Replace all 6 `·` / `\u00b7` separator sites with `/` or clean punctuation**

- `src/lib/card-format.ts:25` → `${type} / ${GENRE_LABEL[genre] ?? genre}`
- `src/lib/llm.ts:328` → ` / ` separator; `:642` → `item.reasons.join(' / ')` (or `; ` — check existing LLM tests first!)
- `src/lib/ai-diagnostics.ts:237` → ` / `
- `src/lib/browser-profile.ts:67,78,89,100,111,122` → `'Chromium (Blink, Desktop)'` etc.
- `src/components/rating/RatingScreen.svelte:245` → commas or ` / `

- [ ] **Step 6: Fix `header.css:62` hardcoded violet shadow & `SampleCard.svelte:6` fabricated metric**

- `src/styles/header.css:62`: remove the violet `drop-shadow` (or use `color-mix(in srgb, var(--violet) 22%, transparent)` only if a subtle halo is desired — flat is cleaner per Hallmark).
- `src/components/landing/SampleCard.svelte:6`: replace `94% match` with `Sample match` / remove the numeric percent badge so keyless first-run users never see a fabricated score.

- [ ] **Step 7: Search and update any affected unit/E2E assertions, then run verification**

Run: `bun test tests/unit; npm run test:unit; bun run typecheck; bun run lint`
Expected: identical pass counts on Bun and Node 26; 0 type/lint errors.

---

### Task 5: Focus-cue polish & pre-JS `theme-color` hex sync (Part 2 issue 5 + M3 partial)

**Files:**
- Modify: `src/styles/effects.css:477-479` (command-bar focus cue)
- Modify: `src/styles/landing.css:103-105` (programmatically focused `.landing-title`)
- Modify: `index.html:26-49` (update `<meta name="theme-color">` in inline boot script using hex `BG` map)
- Modify: `src/lib/appearance.ts:487-498` (`syncBrowserChrome()` hex fallback for `oklch(...)` values)

**Interfaces:**
- Consumes: `BG` palette lookup in `index.html` and computed `--bg-0` in `src/lib/appearance.ts`
- Produces: clearer command-bar focus state, non-destructive `:focus-visible` ring on `.landing-title` (still suppressed for mouse clicks via `:focus:not(:focus-visible)`), and matching hex `theme-color` before and after JS hydration across dark & light modes.

- [ ] **Step 1: Upgrade `.cmd-bar:focus-within` cue in `src/styles/effects.css:477-479`**

Replace the 2px inset-only bottom bar with `outline: 2px solid transparent; box-shadow: inset 0 -2px 0 var(--violet), 0 0 0 2px color-mix(in srgb, var(--violet) 28%, transparent);` (or unified `--focus-ring` if it fits cleanly inside the modal top edge without clipping). Confirm `.cmd-bar .cmd-input` keeps its duplicate ring suppressed (`tests/focus-hitboxes.spec.ts` asserts that).

- [ ] **Step 2: Preserve `:focus-visible` on `.landing-title` in `src/styles/landing.css:103-105`**

Replace `.landing-title:focus { outline: none; }` with `.landing-title:focus:not(:focus-visible) { outline: none; }` so programmatic focus after keyboard screen transition provides a subtle visible cue without showing a box on mouse clicks.

- [ ] **Step 3: Sync `<meta name="theme-color">` in `index.html` boot script & normalize OKLCH in `syncBrowserChrome()`**

- In `index.html`'s inline script (right after `root.style.setProperty('--boot-bg', hex)`), set `var tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.setAttribute('content', hex);`.
- In `src/lib/appearance.ts` `syncBrowserChrome()`, pass `--bg-0` through a tiny canvas/hex resolver (or palette hex map constant) so `<meta name="theme-color">` always receives `#rrggbb` even when Cinema Graphite uses `oklch(...)`. Keep existing test/behavior clean when `getComputedStyle` returns empty in non-DOM runners.

- [ ] **Step 4: Run verification**

Run: `bun run typecheck; bun run lint; bun test tests/unit; npm run test:logic`
Expected: PASS.

---

### Task 6: Naming cleanup & breakpoint documentation (Part 2 issue 6 + M1/breakpoints)

**Files:**
- Rename: `src/styles/settings/index-cards.css` → `src/styles/settings/nav.css`
- Modify: `src/styles/settings/nav.css:1-4` (accurate header comment describing live desktop left-rail + animated pill nav)
- Modify: `src/main.ts:26` (update import path)
- Modify: `design.md` §5 (document canonical breakpoints: `860px` shell switch & settings drill-in, `640px` modal bottom sheets, `480px` 2-col phone grid / header icon collapse, `360px` narrow-phone padding; mark `1020`, `720`, `560`, `520`, `420` as legacy component tweaks to fold when next touched)
- Modify: `AGENTS.md` / `README.md` if either references `index-cards.css`

**Interfaces:**
- Consumes: none
- Produces: accurate filename/header for Settings nav CSS and single documented breakpoint contract in `design.md`.

- [ ] **Step 1: Rename `index-cards.css` → `nav.css` and fix header comment + `src/main.ts:26` import**
- [ ] **Step 2: Document canonical breakpoints in `design.md` §5**
- [ ] **Step 3: Check no stray references remain and verify build**

Run: `Select-String -Path (Get-ChildItem -Path src,tests,docs -Recurse -File -Include *.ts,*.svelte,*.css,*.md) -Pattern 'index-cards\.css'` (expected: 0 hits); `bun run typecheck; bun run build`
Expected: 0 hits, clean build.

---

## Phase 2 — Product & Design Decisions (Do Not Edit Without Maintainer Sign-Off)

These audit findings alter product features, shipped user preferences, or repo-wide CSS contracts. Review each option below and confirm before creating implementation tasks:

| ID | Audit Finding | Options | Recommendation |
| --- | --- | --- | --- |
| **A** | **Variant matrix sprawl** (Part 2 issue 1: 9 palettes × 9 fonts × 5 design styles × 4 card types × 3 surfaces; 77 variant selectors in `cards.css`) | 1. Freeze new axes + demote rare combos behind curated Looks (`VIBES` / starter presets).<br>2. Remove rarely used axes (`designStyle`, extra font presets) with migration fallback.<br>3. Keep all axes as-is. | **Option 1** first: zero breaking migrations for existing saved preferences, stops sprawl immediately, shrinks future QA matrix. |
| **B** | **Aurora / Neon presets & default particles/ambience** (Part 2 issue 3: `aurora` violet palette used by 2 of 4 `VIBES`; `particles: 'subtle'`, `artworkAmbience: 'subtle'`, `hoverGlow: 'subtle'` by default) | 1. Switch `cinematic` Vibe from `aurora` to `graphite`; keep `aurora`/`neon` clearly labelled as optional themes; default `particles: 'off'` (opt-in `subtle`) or keep `subtle` after Phase 3 device check.<br>2. Remove `aurora` & `neon` completely.<br>3. Keep as-is. | **Option 1**: preserves user choice while keeping first-run & "Cinematic" true to Cinema Graphite + Unslop restraint. |
| **C** | **PWA manifest & offline shell** (M3: no `manifest.webmanifest`, no service worker; `theme-color` fixed by Task 5) | 1. Add minimal `public/manifest.webmanifest` + maskable icons (installable, no SW offline complexity yet).<br>2. Full PWA + service worker.<br>3. Explicitly stay web-only. | **Option 1** if "Add to Home Screen" matters; otherwise **Option 3** (document in `LIMITATIONS.md`). |
| **D** | **`--violet` / `--cyan` semantic token rename** (Part 2 issue 6: hold amber/teal values in default Cinema Graphite) | 1. Mechanical codemod `--violet` → `--accent`, `--violet-dim` → `--accent-dim`, `--cyan` → `--accent-2` across `src/styles/` & `src/components/` + `hallmark.test.ts` ban on `--violet`.<br>2. Leave with existing comment. | **Option 1** in a dedicated standalone commit/PR (zero visual change, easy to review and revert). |
| **E** | **Optional Hairline empty-state figure** (Hairline assessment: `riffle`/`query` in Search empty state or Settings About only; non-fit for hero/results/quiz) | 1. Build a throwaway specimen in scratch / preview branch and judge visually before touching `src/`.<br>2. Skip (keep UI poster-and-type only). | **Option 1** only after Phases 1 & 3 are green; never add decorative JS/SVG directly to `SearchEmptyState.svelte` without judging a specimen. |

---

## Phase 3 — Rendered & Device Verification Gate (Closes "Not Verified" Items)

Run after Phase 1 lands (and re-run any visual checks if Phase 2 options A/B/D change):

- [ ] **1. Full local verification suite**
  - `bun run typecheck` (0 errors)
  - `bun run lint` (0 warnings, 0 errors)
  - `bun run build` (clean `dist/`)
  - `bun test tests/unit` and `npm run test:unit` (identical counts, ≥ 122 + new Task 4 gates)
  - `npm run test:logic` (8/8 pass)
  - `npm test` (chromium-desktop + chromium-mobile) and `npm run test:devices` (includes `chromium-small` 320px, `chromium-landscape`, `webkit-mobile`, `firefox-mobile`; workers ≤ 3)
- [ ] **2. Default mobile visual gate (M4)**
  - Add one mobile viewport visual smoke case (`390×844` landing + results + settings drill-in) — keep baselines out of git unless the repo changes `tests/visual.spec.ts` policy; at minimum run `$env:VISUAL='1'; npm run test:visual` locally to inspect screenshots.
- [ ] **3. Real-device / DevTools mobile performance checks (M5)**
  - Record FPS / long frames while scrolling Results posters under the sticky mobile top bar + bottom dock (`backdrop-filter` across 21 rules in `liquid-glass.css`). If mid-range Android/iOS drops below 50 fps, lower mobile `--profile-blur-px` in `src/lib/browser-profile.ts` or switch mobile dock to solid/translucent fallback.
  - Inspect network panel on `390×844` DPR 2/3 to confirm actual TMDB poster variants downloaded per slot (`w185`/`w342`/`w500` in `src/lib/tmdb.ts:17`). Only add `srcset` / `sizes` to `PosterImage.svelte` if measurements show clear over-fetching or blurriness.
- [ ] **4. Accessibility & Hallmark rendered audit (M6 + Part 2)**
  - Toggle Text Scale to `125%` (`--text-scale: 1.25`) and verify 11–12px metadata labels (`.sfb-count`, `.profile-note`, `.providers-label`, `.region-select`) scale cleanly without clipping.
  - Inspect default first-run render (fresh `localStorage`) to verify whether `particles: 'subtle'`, `artworkAmbience: 'subtle'`, and `hoverGlow: 'subtle'` are noticeable or distracting — feed findings into Decision B.
  - Spot-check text-over-poster contrast (match badge, quick action icons, carousel meta) in both dark & light modes (Cinema Graphite + worst-case `forest` light).
  - Run a dead-selector sweep on `src/styles/search.css` against `src/components/search/*.svelte` and `tests/` before removing any unreferenced CSS rules.

---

## Execution Order Summary

1. **Now (no decisions blocked):** Tasks 1 → 2 → 3 → 4 → 5 → 6 (with full unit + Playwright verification after Task 6).
2. **Maintainer decision checkpoint:** Resolve Decisions A, B, C, D, E (table above).
3. **Rendered & device audit:** Execute Phase 3 checklist and update the audit status with measured evidence.
