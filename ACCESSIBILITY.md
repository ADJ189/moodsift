# ACCESSIBILITY.md — Accessibility Standards & Features

Moodsift targets **WCAG 2.2 Level AA** across desktop, tablet, and mobile (`320px`).

## Automated Gates

- **Axe audits (`tests/a11y.spec.ts`)** across core screens and themes.
- **Cross-engine matrix (`tests/matrix.spec.ts`)**: zero horizontal overflow, `200%` text zoom, forced-colors mode, `prefers-reduced-motion: reduce`, light/dark system scheme, blocked `localStorage`.
- **Lighthouse CI** (`lighthouserc.json`).

## User Controls (Settings → Accessibility & Motion)

| Control | DOM Attribute | Behavior |
| --- | --- | --- |
| Text size (`90%`–`125%`) | `--text-scale` | Scales typography proportionally without clipping |
| Contrast (`standard` / `high`) | `data-contrast` | Boosts borders, text, and selection indicators |
| Transparency (`standard` / `reduced`) | `data-transparency` | Replaces glass blur with solid surfaces |
| Motion (`system` / `full` / `subtle` / `off`) | `data-motion` | **Off always wins** over styles, tilt, and particles |

## Keyboard & Focus Management

- Visible `:focus-visible` outlines on every interactive control.
- Focus trapping and Escape restore inside `SettingsShell`, `CommandPalette`, `ShortcutHelpModal`, and `TitleDetailModal`.
- Global shortcuts: `/` or `Ctrl/Cmd+K` (Command Palette), `?` (Shortcut Help), `Ctrl/Cmd+B` (toggle Sidebar when active).
- Minimum `44 × 44 px` touch targets on coarse-pointer / primary controls.
- Screen-reader labels and `aria-live="polite"` status regions on toasts, search state, and `TelemetryNotice`.
