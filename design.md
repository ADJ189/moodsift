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
| Landing | "Find something you’ll actually like" — real popular showcase (or honest sample fallback) + clear CTA |
| Quiz | One adaptive question at a time; zero competing chrome |
| Rating | Fast calibration: familiar titles, five stars, optional CSV import |
| Results | Match percentage, rule-based reason, optional AI reword, Taste v2 shadow/auto with v1 fallback |
| Search (`SearchStage`) | Unified IMDb-style facet stage: free text + `director:`, `cast:`, `genre:`, year range, rating, votes, runtime, language, sort |
| Settings (`SettingsShell`) | 8 user-model sections generated from `settings-schema.ts`; desktop preview rail + mobile drill-in pages |

## 2. Shell & Navigation Layouts

- **Top bar (default):** `TopNavBar.svelte` — centered pill navigation, profile popover, Settings, Theme toggle, Keyboard Shortcuts, GitHub.
- **Sidebar (optional):** `SpatialSidebar.svelte` — collapsible left rail (`Ctrl/Cmd + B`).
- **Compact dock (optional):** Floating pill dock (`navLayout: 'dock'`).
- **Mobile:** `MobileNavBar.svelte` below `860px`.
- **Browser Engine Profiles:** 6 profiles (`Blink`, `Gecko`, `WebKit` × `Desktop`/`Mobile`) auto-tune Liquid Glass blur, scrollbars, hover effects, and WASM SIMD (`src/lib/browser-profile.ts`).

## 3. Hard anti-slop rules

1. **No gradient headline text.** Headlines use solid `--text-primary`.
2. **No eyebrow label above the H1.** Trust copy sits beneath the CTA in sentence case.
3. **No two-blob radial glow.** One restrained top-light per screen plus film grain.
4. **No default Inter.** Body is **Manrope Variable**; display is **Sora Variable**. Inter survives only in optional font presets.
5. **No default particle storm.** Particles default to `subtle`.
6. **No monolith drawers.** Settings (`SettingsShell`) and Search (`SearchStage`) stay modular and responsive at `320px`.
7. **No intrusive telemetry banner.** First-run anonymous crash reporting notice uses a **small, non-blocking toast-style card** (`TelemetryNotice.svelte`) with **Keep on** / **Turn off**.
8. **No bounce.** Ease-out short transitions; **"Motion: Off always wins."**
9. **Honest UX copy.** Never overclaim: compression is storage optimisation (not encryption); model sizes are approximate weights; landing gallery is popular (not personalised).

## 4. Typography, Colour & Surfaces

- **Display:** Sora Variable (heading weight `600`, tracking `-0.01em`).
- **Body:** Manrope Variable (`max-width` ~60–70ch).
- **Mono:** IBM Plex Mono / system mono (metadata, tokens, diagnostics only).
- **Palettes:** 8 contrast-checked light & dark palettes in `palettes.css`, plus WCAG-checked `adaptiveTint` artwork accent support (stored in `cinematch-appearance:v1`).
- **Surfaces:** Low-contrast hairlines; glass surfaces turn opaque under Reduced Transparency.

## 5. Layout, Density & Motion

- **Content width:** `compact` / `comfortable` / `wide` (`920 / 1120 / 1320 px`).
- **Spacing scale:** `4 / 8 / 12 / 16 / 24 / 32 / 48 px`.
- **Radius:** `8 / 14 / 20 px` + pills (remapped by shape presets).
- **Touch targets:** Minimum `44 × 44 px` on primary/coarse-pointer controls.
- **Motion:** `--dur-fast` `160 ms`, `--dur-med` `320 ms`, `--dur-slow` `560 ms`; hover lift ≤ `4 px` + `1.5%` scale; never `transition: all`.
