// src/lib/heatmap-theme.ts
//
// Local colour-theme registry and persistence for the /title/tv/:id/episodes
// heatmap, Top Rated chips, and episode detail score pill. Stored under its
// own versioned key independent of appearance undo/redo/looks/export/reset.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { safeGet, safeSet } from './storage.ts';

export type HeatmapThemeId =
  | 'classic'
  | 'cinema'
  | 'aurora'
  | 'ember'
  | 'ocean'
  | 'forest'
  | 'velvet'
  | 'mono';

export interface HeatmapThemeOption {
  readonly id: HeatmapThemeId;
  readonly label: string;
  /** Preview swatch dots: [peak, good, weak]. */
  readonly swatch: readonly [string, string, string];
}

export const HEATMAP_THEME_KEY = 'cinematch-heatmap-theme:v1';
export const DEFAULT_HEATMAP_THEME: HeatmapThemeId = 'classic';

export const HEATMAP_THEMES: readonly HeatmapThemeOption[] = [
  { id: 'classic', label: 'Classic', swatch: ['#1da1f2', '#f4d03f', '#633974'] },
  { id: 'cinema', label: 'Cinema', swatch: ['#e6b84c', '#c99738', '#6b2e5f'] },
  { id: 'aurora', label: 'Aurora', swatch: ['#5ecad8', '#c8a6ff', '#5e2c6b'] },
  { id: 'ember', label: 'Ember', swatch: ['#fbbf24', '#fb923c', '#591c2b'] },
  { id: 'ocean', label: 'Ocean', swatch: ['#38bdf8', '#5eead4', '#334155'] },
  { id: 'forest', label: 'Forest', swatch: ['#34d399', '#bef264', '#4c3228'] },
  { id: 'velvet', label: 'Velvet', swatch: ['#f472b6', '#f9a8d4', '#3b1d5e'] },
  { id: 'mono', label: 'Mono', swatch: ['#f5f5f5', '#9e9e9e', '#262626'] },
];

const THEME_SET = new Set<string>(HEATMAP_THEMES.map((t) => t.id));

export function isHeatmapThemeId(value: unknown): value is HeatmapThemeId {
  return typeof value === 'string' && THEME_SET.has(value);
}

export function getHeatmapTheme(): HeatmapThemeId {
  const raw = safeGet(HEATMAP_THEME_KEY);
  return isHeatmapThemeId(raw) ? raw : DEFAULT_HEATMAP_THEME;
}

export function setHeatmapTheme(theme: HeatmapThemeId): boolean {
  if (!isHeatmapThemeId(theme)) return false;
  return safeSet(HEATMAP_THEME_KEY, theme);
}
