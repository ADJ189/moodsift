# ACCESSIBILITY.md — Accessibility Standards & Features

Moodsift targets **WCAG 2.2 Level AA** across desktop, tablet, and mobile (`320px`).

## Automated Gates

- **Axe audits (`tests/a11y.spec.ts`)** across core screens, palettes, card types, design styles, Search, and Settings sections (uses `waitForAnimations(page)` so scans never catch mid-fade states).
- **Focus & hitbox gate (`tests/focus-hitboxes.spec.ts`)**: verifies native `<label>` icon-click focus on Search & Command Palette, single unified `--focus-ring` (no double cyan/violet outlines), and `>= 44px` coarse-pointer hit targets via `elementFromPoint`.
- **Cross-engine matrix (`tests/matrix.spec.ts`)**: zero horizontal overflow, `200%` text zoom, forced-colors mode, `prefers-reduced-motion: reduce`, light/dark system scheme, blocked `localStorage`, and `24 × 24 px` minimum control targets.
- **Hallmark static gate (`tests/unit/hallmark.test.ts`)**: enforces `:focus-visible`, `textarea:focus-visible`, `prefers-reduced-motion: reduce`, zero `transition: all`, and absence of deleted legacy search selectors.
- **Lighthouse CI** (`lighthouserc.json`).

## User Controls (Settings → Accessibility & Motion)

| Control | DOM Attribute | Behavior |
| --- | --- | --- |
| Text size (`90%`–`125%`) | `--text-scale` | Scales typography proportionally without clipping |
| Contrast (`standard` / `high`) | `data-contrast` | Boosts borders, text, and selection indicators |
| Transparency (`standard` / `reduced`) | `data-transparency` | Replaces glass blur with solid surfaces |
| Motion (`system` / `full` / `subtle` / `off`) | `data-motion` | **Off always wins** over styles, tilt, particles, and Top Shelf autoplay |

## Keyboard & Focus Management

- Single unified violet `--focus-ring` halo (`outline: 2px solid transparent; box-shadow: var(--focus-ring)`) on every interactive control including `textarea` and range sliders (`.result-card :focus-visible` remains accent-independent over poster artwork).
- Native `<label>` hit areas wrap icon + input in both Search (`.search-hitarea`, `56px` capsule pill) and Command Palette (`.cmd-bar`), with inner input rings suppressed cleanly so only the wrapper shows focus.
- Focus trapping and Escape unwind/restore inside `SettingsShell` (clears search → reverses mobile drill-in → closes), `CommandPalette`, `ShortcutHelpModal`, and `TitleDetailModal`.
- `SettingsNav` supports vertical arrow roving tabindex (`Home`/`End`, `aria-label`, `ResizeObserver`-synced indicator pill disabled under Motion Off) and directional `12px` / `220ms` section crossfades bypassed on `jumpToSetting` and Motion Off / `prefers-reduced-motion: reduce`.
- `SearchFilterBar` supports keyboard toggle/close (`Escape` closes the Genre multiselect popover cleanly) and `aria-pressed` on genre chips & `All selected` / `Any selected` toggle.
- Inline `StarRating` inside Search cards, Top Shelf hero, `WatchedLoggerModal`, and title detail stops click propagation so rating never accidentally opens the detail modal, supports **0.5–5 half-star** pointer & keyboard (`ArrowLeft`/`ArrowRight`/`Delete`) stepping with `onClear`, and exposes title-specific `aria-label`s.
- `WatchedButton` exposes `aria-pressed` and title-specific `aria-label`s (`Mark <title> as watched` / `Unmark <title> as watched`); `WatchedLoggerModal` traps focus, closes on `Escape`, restores opener focus, and uses `overscroll-behavior: contain`.
- Initial `#boot-loader img` pulse respects both `:root[data-motion='off']` and `prefers-reduced-motion: reduce` from first paint.
- Global shortcuts: `/` or `Ctrl/Cmd+K` (Command Palette), `?` (Shortcut Help), `Ctrl/Cmd+B` (toggle optional Sidebar).
- Minimum `44 × 44 px` touch targets on coarse-pointer / primary controls (safe non-overlapping `::after` expansion on `.star`, `.stg-switch`, `.modal-close`, and `.sidebar-collapse-btn`; `24px` desktop / `32px` coarse profile swatches and `28px` / `40px` emoji choices inside the `300px` popover).
- Top Shelf hero applies a dark scrim over TMDB backdrops so overlaid typography maintains WCAG AA contrast.
- Screen-reader labels and `aria-live="polite"` status regions on toasts, search state, and `TelemetryNotice`.
