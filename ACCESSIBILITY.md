# ACCESSIBILITY.md — Accessibility Standards & Features

Moodsift targets **WCAG 2.2 Level AA** across desktop, tablet, and mobile (`320px`).

## Automated Gates

- **Axe audits (`tests/a11y.spec.ts`)** across core screens, palettes, card types, design styles, Search, and Settings sections (uses `waitForAnimations(page)` so scans never catch mid-fade states).
- **Cross-engine matrix (`tests/matrix.spec.ts`)**: zero horizontal overflow, `200%` text zoom, forced-colors mode, `prefers-reduced-motion: reduce`, light/dark system scheme, blocked `localStorage`, and `24 × 24 px` minimum control targets.
- **Hallmark static gate (`tests/unit/hallmark.test.ts`)**: enforces `:focus-visible`, `prefers-reduced-motion: reduce`, and zero `transition: all`.
- **Lighthouse CI** (`lighthouserc.json`).

## User Controls (Settings → Accessibility & Motion)

| Control | DOM Attribute | Behavior |
| --- | --- | --- |
| Text size (`90%`–`125%`) | `--text-scale` | Scales typography proportionally without clipping |
| Contrast (`standard` / `high`) | `data-contrast` | Boosts borders, text, and selection indicators |
| Transparency (`standard` / `reduced`) | `data-transparency` | Replaces glass blur with solid surfaces |
| Motion (`system` / `full` / `subtle` / `off`) | `data-motion` | **Off always wins** over styles, tilt, particles, and Top Shelf autoplay |

## Keyboard & Focus Management

- Visible `:focus-visible` outlines on every interactive control.
- Focus trapping and Escape unwind/restore inside `SettingsShell` (clears search → backs out mobile drill-in → closes), `CommandPalette`, `ShortcutHelpModal`, and `TitleDetailModal`.
- `SettingsNav` supports vertical arrow roving tabindex (`Home`/`End`, `aria-label`, animated indicator pill disabled under Motion Off).
- `SearchFilterBar` supports keyboard toggle/close (`Escape` closes the Genre multiselect popover cleanly) and `aria-pressed` on genre chips & `All selected` / `Any selected` toggle.
- Inline `StarRating` inside Search cards, Top Shelf hero, and title detail stops click propagation so rating never accidentally opens the detail modal, and exposes title-specific `aria-label`s.
- Global shortcuts: `/` or `Ctrl/Cmd+K` (Command Palette), `?` (Shortcut Help), `Ctrl/Cmd+B` (toggle optional Sidebar).
- Minimum `44 × 44 px` touch targets on coarse-pointer / primary controls.
- Top Shelf hero applies a dark scrim over TMDB backdrops so overlaid typography maintains WCAG AA contrast.
- Screen-reader labels and `aria-live="polite"` status regions on toasts, search state, and `TelemetryNotice`.
