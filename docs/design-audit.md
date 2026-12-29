# Design audit — `Quadro` (Hallmark pass, 2026-12-29)

Historical note: this updates the original `v1.14.0` targeted anti-slop audit
to reflect the current `Quadro @ 2a13d6b` design state.

## What changed in the 2026-12-29 pass

| Area | Change | Evidence |
|---|---|---|
| **Default palette** | Switched from Aurora to **Cinema Graphite** (OKLCH chromatic neutrals, stepped dark elevation — never `#000000`, warm bone-amber accent). `defaultValue: 'graphite'` enforced in `hallmark.test.ts`. | `src/styles/tokens.css`, `src/lib/appearance.ts`, `src/lib/settings-schema.ts` |
| **Typography** | Replaced Sora + Manrope default with 100% self-hosted SIL OFL 1.1 **Space Grotesk Variable** (display) + **Geist Variable** (body/UI) + **Geist Mono Variable** (metadata/diagnostics) + static **Instrument Serif** `400-italic` (hero mood accents only). 9 font presets total. | `src/lib/fonts.ts`, `src/styles/tokens.css`, `src/main.ts` |
| **Hallmark copy & CSS sweep** | Removed tracked-caps `text-transform: uppercase` eyebrows across stylesheets and replaced decorative `·` middle-dot separators across `.svelte` components with `/` or clean spacing. | `src/styles/*.css`, `src/components/**/*.svelte` |
| **Search redesign** | Replaced left-docked `FacetSidebar` layout with Spotlight underline input, editable `SentenceFilterBar`, icon `SearchFilterBar` (Genre multiselect with `All selected` / `Any selected` toggle, `+N more`, `Clear genres`), Top Shelf backdrop-scrim hero with inline `StarRating`, and collapsed-by-default Refine sheet. Deleted `FilterChips.svelte`. | `src/components/search/*.svelte`, `src/styles/search.css` |
| **Settings navigation icon** | Replaced `ICON.sliders` with Apple-style rounded gear `ICON.settings` in `TopNavBar`, `MobileNavBar`, and `SpatialSidebar`; visible label updated to `Settings` (`aria-label="Appearance settings"` preserved). | `src/lib/icons.ts`, `src/components/shell/*.svelte` |
| **Settings shell layout** | Concept 2 grouped card-index drill-in was prototyped in `ae3ec09` and **reverted in `2a13d6b`** at maintainer request back to the persistent desktop left-rail + animated active indicator pill layout (mobile drill-in preserved). | `src/components/settings/{SettingsNav,SettingsShell}.svelte` |
| **TMDB attribution** | Text-only non-endorsement notice moved exclusively into **Settings → About & Advanced** (`data-tmdb-attribution`), absent from Landing, zero logo SVG. Enforced by `hallmark.test.ts`. | `src/components/settings/SettingsSectionView.svelte`, `tests/unit/hallmark.test.ts` |

## Preserved foundations (from v1.14.0 & Svelte 5 migration)

- **9 contrast-checked palettes** (dark & light), **5 design styles**, **4 card types**, **9 font presets**, and WCAG-checked `adaptiveTint`.
- Solid headline text (no gradient-clipped headings), single restrained top-light wash (no two-blob aurora glow), `subtle` default particles, `--radius-lg: 20px`.
- Non-blocking toast-style `TelemetryNotice.svelte` (never a full-width banner).
- Reduced Motion (**"Motion: Off always wins."**), Reduced Transparency, High Contrast, text scale, density, width, poster size, and shape.
- Deterministic ranking (`engine.ts` / `reference-v2.ts`) and local-first privacy.
- Zero `transition: all`, visible `:focus-visible`, `prefers-reduced-motion: reduce` (enforced by `hallmark.test.ts`).

## Deferred

- Re-shooting `docs/screenshots/*.webp` to match the new Space Grotesk + Geist + Cinema Graphite default and redesigned Search stage.
- Revisit official TMDB logo in Settings → About before public launch.
