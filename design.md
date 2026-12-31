# Moodsift Design System (Svelte 5)

A portable record of the design decisions behind Moodsift's Svelte 5 interface.
The implementation lives in `src/styles/`, `src/components/`, and
`src/lib/appearance.ts`; this document explains *why*.

## 1. The idea

**Cinematic utility.** Moodsift is a tool for deciding what to watch — dark,
quiet, typographic, and honest about what it knows.

One idea per screen:

| Screen | The one idea |
| --- | --- |
| Landing | Headline + subhead + primary CTA + popular showcase (or honest sample fallback); no TMDB notice |
| Quiz | One adaptive question at a time; zero competing chrome |
| Rating | Fast calibration: familiar titles, five stars, optional CSV import |
| Results | Match percentage, rule-based reason, optional AI reword, Taste v2 (holdout-gated) with v1 fallback |
| Search (`SearchStage`) | Stacked Apple TV+ × Spotlight stage: underline input, `SentenceFilterBar`, icon `SearchFilterBar` (Genre multiselect w/ Any/All), Top Shelf hero + inline `StarRating`, collapsible Refine sheet |
| Settings (`SettingsShell`) | 8 user-model sections from `settings-schema.ts`; persistent desktop left rail with animated pill, preview rail, mobile drill-in |

## 2. Shell & Navigation Layouts

- **Top bar (default):** `TopNavBar.svelte` — centered pill navigation, profile popover, **Settings** (`ICON.settings` rounded gear, `aria-label="Appearance settings"`), Theme toggle, Keyboard Shortcuts, GitHub.
- **Sidebar (optional):** `SpatialSidebar.svelte` — collapsible left rail (`Ctrl/Cmd + B`).
- **Compact dock (optional):** Floating pill dock (`navLayout: 'dock'`).
- **Mobile:** `MobileNavBar.svelte` below `860px`.
- **Browser Engine Profiles:** 6 profiles (`Blink`, `Gecko`, `WebKit` × `Desktop`/`Mobile`) auto-tune Liquid Glass blur, scrollbars, hover effects, and WASM SIMD (`src/lib/browser-profile.ts`).

## 3. Hard anti-slop / Hallmark rules

1. **No gradient headline text or purple-blue gradients.** Headlines use solid `--text-primary`; flat semantic fills.
2. **No eyebrow labels or tracked uppercase eyebrows.** Trust copy sits beneath the CTA in sentence case.
3. **No decorative `·` middle-dot clutter.** Use `/` or crisp spacing in UI metadata.
4. **No two-blob radial glow.** One restrained top-light wash plus subtle film grain.
5. **No default Inter / Sora.** Default pairing is **Space Grotesk Variable** + **Geist Variable** + **Geist Mono Variable** + static **Instrument Serif** `400-italic` (hero mood accents only).
6. **No default particle storm.** Particles default to `subtle`.
7. **No card-in-card nesting or monolith drawers.** Settings (`SettingsShell`) and Search (`SearchStage`) remain modular and overflow-free at `320px`.
8. **No intrusive telemetry banner.** First-run anonymous crash reporting notice uses a small, non-blocking toast (`TelemetryNotice.svelte`) with **Keep on** / **Turn off**.
9. **No bounce.** Ease-out short transitions; **"Motion: Off always wins."**
10. **Honest UX copy.** Plain JSON v3 is not encryption; model sizes are approximate weights; landing gallery is popular (not personalised); TMDB non-endorsement notice sits text-only in **Settings → About & Advanced** only.

## 4. Typography, Colour & Surfaces

- **Display:** `Space Grotesk Variable` (weight `600`, tracking `-0.025em`).
- **Body / UI:** `Geist Variable` (tracking `-0.005em`, fluid `clamp()` modular scale).
- **Mono:** `Geist Mono Variable` (metadata, diagnostics, `tabular-nums`).
- **Accent:** `Instrument Serif` static `400-italic` (hero mood accents only).
- **Font presets:** 9 total, 100% self-hosted SIL OFL 1.1 Fontsource packages (zero runtime CDN).
- **Default palette:** **Cinema Graphite** (`graphite` in both `appearance.ts` and `settings-schema.ts`), OKLCH chromatic neutrals (`C ≈ 0.008`, stepped dark elevation — never pure `#000000`), warm bone-amber accent. **9 contrast-checked palettes** (dark & light) in `palettes.css`, plus WCAG-checked `adaptiveTint`.
- **Surfaces:** `solid` (default) / `translucent` / `glass`; low-contrast hairlines; glass stays strictly on chrome/overlays and turns solid under Reduced Transparency.

## 5. Layout, Density & Motion

- **Content width:** `compact` / `comfortable` / `wide` (`920 / 1120 / 1320 px`).
- **Spacing scale:** `4 / 8 / 12 / 16 / 24 / 32 / 48 px`.
- **Radius:** `8 / 14 / 20 px` + pills (remapped by shape presets).
- **Touch targets:** Minimum `44 × 44 px` on primary/coarse-pointer controls (`src/styles/touch.css`, imported last in `src/main.ts` so component rules cannot override it).
- **Canonical breakpoints:** `860px` (mobile shell switch + Settings drill-in), `640px` (modal bottom sheets), `480px` (2-column phone grid + icon header link), `360px` (narrow-phone padding). Legacy tweaks (`1020`, `720`, `560`, `520`, `420`) should fold into the canonical set when next touched.
- **Motion:** `--dur-fast` `150 ms`, `--dur-med` `260 ms`, `--dur-slow` `480 ms`; hover lift ≤ `4 px` + `1.5%` scale; never `transition: all`.
- **Settings note:** Concept 2 grouped desktop card-index drill-in was prototyped in `ae3ec09` and explicitly reverted in `2a13d6b` at maintainer request in favor of the persistent desktop left-rail + animated pill layout.
