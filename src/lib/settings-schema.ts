// src/lib/settings-schema.ts
//
// Single-source-of-truth schema for the 8 user-model Settings sections.
// Every setting is declared ONCE with id, section, type, default, options,
// description, reset scope, and search keywords so SettingsSectionView can
// render controls declaratively without duplicate hardcoded lists.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

export type SettingsSectionId =
  | 'profile-taste'
  | 'appearance'
  | 'browsing'
  | 'discovery'
  | 'accessibility'
  | 'ai-performance'
  | 'privacy-data'
  | 'about-advanced';

export type ResetScope =
  | 'appearance'
  | 'browsing'
  | 'discovery'
  | 'accessibility'
  | 'ai'
  | 'privacy'
  | 'personal-data'
  | 'none';

export interface SettingSectionMeta {
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly description: string;
  readonly icon: 'user' | 'palette' | 'layout' | 'compass' | 'accessibility' | 'cpu' | 'shield' | 'info';
  readonly group: 'personalization' | 'look' | 'system';
}

export interface SettingOptionMeta {
  readonly value: string | number;
  readonly label: string;
  readonly desc?: string;
}

export interface SettingDescriptor {
  readonly id: string;
  readonly section: SettingsSectionId;
  readonly label: string;
  readonly description?: string;
  readonly type: 'select' | 'segmented' | 'toggle' | 'range' | 'action' | 'color';
  readonly storageKey: string;
  readonly prefKey?: string;
  readonly defaultValue: string | number | boolean | null;
  readonly resetScope: ResetScope;
  readonly options?: readonly SettingOptionMeta[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly keywords: readonly string[];
}

export const SETTINGS_SECTIONS: readonly SettingSectionMeta[] = [
  { id: 'profile-taste', label: 'Profile & Taste', description: 'Local identity, Taste Memory, ratings, and CSV imports.', icon: 'user', group: 'personalization' },
  { id: 'discovery', label: 'Discovery', description: 'Streaming region, content filters, and Taste Engine.', icon: 'compass', group: 'personalization' },
  { id: 'appearance', label: 'Appearance', description: 'Theme mode, palette, design style, cards, and adaptive tint.', icon: 'palette', group: 'look' },
  { id: 'browsing', label: 'Browsing', description: 'Navigation layout, Compact Mode, and density.', icon: 'layout', group: 'look' },
  { id: 'accessibility', label: 'Accessibility & Motion', description: 'Text size, contrast, transparency, and Motion: Off.', icon: 'accessibility', group: 'look' },
  { id: 'ai-performance', label: 'AI & Performance', description: 'On-device AI mode and browser engine profile.', icon: 'cpu', group: 'system' },
  { id: 'privacy-data', label: 'Privacy & Data', description: 'Crash diagnostics opt-out and local data controls.', icon: 'shield', group: 'system' },
  { id: 'about-advanced', label: 'About & Advanced', description: 'Version, attribution, appearance export, and resets.', icon: 'info', group: 'system' },
];

export const SETTINGS_SCHEMA: readonly SettingDescriptor[] = [
  { id: 'profile.name', section: 'profile-taste', label: 'Display name', description: 'Shown locally in your profile menu — never uploaded.', type: 'action', storageKey: 'cinematch.profile.v2', defaultValue: null, resetScope: 'personal-data', keywords: ['name', 'avatar', 'profile', 'identity'] },
  { id: 'profile.memoryPaused', section: 'profile-taste', label: 'Pause Taste Memory', description: 'Keep saved ratings without letting them nudge new picks.', type: 'toggle', storageKey: 'cinematch.taste-memory:v1', defaultValue: false, resetScope: 'personal-data', keywords: ['memory', 'pause', 'ratings', 'history'] },
  {
    id: 'appearance.mode', section: 'appearance', label: 'Theme mode', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'mode', defaultValue: 'system', resetScope: 'appearance',
    options: [{ value: 'system', label: 'System' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }],
    keywords: ['dark', 'light', 'system', 'theme'],
  },
  {
    id: 'appearance.palette', section: 'appearance', label: 'Colour palette', description: 'Contrast-checked light and dark themes.', type: 'color', storageKey: 'cinematch-appearance:v1', prefKey: 'palette', defaultValue: 'graphite', resetScope: 'appearance',
    keywords: ['color', 'colour', 'palette', 'graphite', 'aurora', 'noir', 'oceanic', 'ember', 'forest'],
  },
  {
    id: 'appearance.designStyle', section: 'appearance', label: 'Design style', description: 'Surface treatment, borders, and restrained glow.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'designStyle', defaultValue: 'cinematic', resetScope: 'appearance',
    options: [
      { value: 'cinematic', label: 'Cinematic' },
      { value: 'minimal', label: 'Minimal' },
      { value: 'film-journal', label: 'Journal' },
      { value: 'glass', label: 'Glass' },
      { value: 'neon-noir', label: 'Neon' },
    ],
    keywords: ['style', 'surface', 'glass', 'minimal', 'cinematic', 'journal', 'neon'],
  },
  {
    id: 'appearance.cardType', section: 'appearance', label: 'Card type', description: 'Structure inside each movie/show card.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'cardType', defaultValue: 'interactive', resetScope: 'appearance',
    options: [
      { value: 'interactive', label: 'Interactive' },
      { value: 'poster', label: 'Poster' },
      { value: 'editorial', label: 'Editorial' },
      { value: 'compact', label: 'Compact' },
    ],
    keywords: ['card', 'poster', 'editorial', 'interactive'],
  },
  {
    id: 'appearance.surfaceStyle', section: 'appearance', label: 'Surface material', description: 'Glass (refraction on Chromium desktop, vibrancy on Safari/Firefox), calmer Translucent, or opaque Solid.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'surfaceStyle', defaultValue: 'solid', resetScope: 'appearance',
    options: [
      { value: 'solid', label: 'Solid' },
      { value: 'translucent', label: 'Translucent' },
      { value: 'glass', label: 'Liquid Glass' },
    ],
    keywords: ['glass', 'liquid', 'translucent', 'frosted', 'solid', 'material', 'blur', 'refraction'],
  },
  { id: 'appearance.adaptiveTint', section: 'appearance', label: 'Adaptive artwork theme', description: 'Subtly tint surfaces using WCAG-checked poster tones.', type: 'toggle', storageKey: 'cinematch-appearance:v1', prefKey: 'adaptiveTint', defaultValue: true, resetScope: 'appearance', keywords: ['artwork', 'dynamic', 'tint', 'poster'] },
  {
    id: 'browsing.navLayout', section: 'browsing', label: 'Navigation layout', description: 'Choose how primary navigation appears on desktop.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'navLayout', defaultValue: 'topbar', resetScope: 'browsing',
    options: [
      { value: 'topbar', label: 'Top bar', desc: 'Clean centered bar (default)' },
      { value: 'sidebar', label: 'Sidebar', desc: 'Collapsible left rail' },
      { value: 'dock', label: 'Compact dock', desc: 'Floating pill dock' },
    ],
    keywords: ['topbar', 'sidebar', 'dock', 'zen', 'layout', 'vertical'],
  },
  { id: 'browsing.compactMode', section: 'browsing', label: 'Compact Mode', description: 'Trim header padding and secondary chrome.', type: 'toggle', storageKey: 'cinematch-appearance:v1', prefKey: 'compactMode', defaultValue: false, resetScope: 'browsing', keywords: ['compact', 'hide', 'chrome', 'fullscreen'] },
  {
    id: 'browsing.density', section: 'browsing', label: 'Layout density', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'density', defaultValue: 'comfortable', resetScope: 'appearance',
    options: [{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }],
    keywords: ['density', 'compact', 'comfortable', 'spacing'],
  },
  { id: 'discovery.region', section: 'discovery', label: 'Streaming region', description: 'Selects which country’s JustWatch provider list is shown.', type: 'select', storageKey: 'cinematch-region', defaultValue: 'US', resetScope: 'discovery', keywords: ['region', 'country', 'streaming', 'justwatch', 'providers'] },
  {
    id: 'discovery.engineVersion', section: 'discovery', label: 'Taste Engine', description: 'Auto runs Taste v2 only when holdout evidence supports it, with v1 fallback.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'engineVersion', defaultValue: 'auto', resetScope: 'none',
    options: [{ value: 'auto', label: 'Auto (v2)' }, { value: 'v2', label: 'Taste v2' }, { value: 'v1', label: 'v1 fallback' }],
    keywords: ['engine', 'scoring', 'v1', 'v2', 'ranking', 'taste'],
  },
  { id: 'discovery.familySafe', section: 'discovery', label: 'Family-safe filter', description: 'Filters out mature certifications and horror picks.', type: 'toggle', storageKey: 'cinematch-workspace:v1', defaultValue: false, resetScope: 'discovery', keywords: ['family', 'safe', 'sfw', 'kids', 'certification', 'rating'] },
  { id: 'discovery.exploration', section: 'discovery', label: 'Exploration picks (per 24)', type: 'range', storageKey: 'cinematch-workspace:v1', defaultValue: 2, min: 0, max: 6, step: 1, resetScope: 'discovery', keywords: ['explore', 'variety', 'stretch', 'discovery'] },
  {
    id: 'a11y.textScale', section: 'accessibility', label: 'Text size', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'textScale', defaultValue: 100, resetScope: 'accessibility',
    options: [{ value: 90, label: '90%' }, { value: 100, label: '100%' }, { value: 110, label: '110%' }, { value: 125, label: '125%' }],
    keywords: ['font', 'text', 'size', 'zoom', 'scale'],
  },
  {
    id: 'a11y.contrast', section: 'accessibility', label: 'Contrast', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'contrast', defaultValue: 'standard', resetScope: 'accessibility',
    options: [{ value: 'standard', label: 'Standard' }, { value: 'high', label: 'High' }],
    keywords: ['high contrast', 'wcag', 'readability'],
  },
  {
    id: 'a11y.transparency', section: 'accessibility', label: 'Transparency', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'transparency', defaultValue: 'standard', resetScope: 'accessibility',
    options: [{ value: 'standard', label: 'Standard' }, { value: 'reduced', label: 'Reduced (solid)' }],
    keywords: ['blur', 'glass', 'solid', 'transparency'],
  },
  {
    id: 'a11y.motion', section: 'accessibility', label: 'Motion', description: 'Off always wins over every style and card effect.', type: 'segmented', storageKey: 'cinematch-appearance:v1', prefKey: 'motion', defaultValue: 'system', resetScope: 'accessibility',
    options: [{ value: 'system', label: 'System' }, { value: 'full', label: 'Full' }, { value: 'subtle', label: 'Subtle' }, { value: 'off', label: 'Off' }],
    keywords: ['motion', 'reduced', 'animation', 'off'],
  },
  { id: 'ai.mode', section: 'ai-performance', label: 'On-device AI mode', description: 'Optional explanation rewording only; never ranks titles.', type: 'select', storageKey: 'cinematch-local-ai:v1', defaultValue: 'balanced', resetScope: 'ai', keywords: ['ai', 'wasm', 'webgpu', 'lightweight', 'local'] },
  {
    id: 'perf.browserEngine', section: 'ai-performance', label: 'Browser engine profile', description: 'Auto-tunes glass blur, scrollbars, and WASM SIMD.', type: 'select', storageKey: 'cinematch-appearance:v1', prefKey: 'browserEngine', defaultValue: 'auto', resetScope: 'browsing',
    options: [
      { value: 'auto', label: 'Auto-detect' },
      { value: 'blink-desktop', label: 'Blink Desktop (Chrome / Edge)' },
      { value: 'blink-mobile', label: 'Blink Mobile' },
      { value: 'gecko-desktop', label: 'Gecko Desktop (Firefox / Zen)' },
      { value: 'gecko-mobile', label: 'Gecko Mobile' },
      { value: 'webkit-desktop', label: 'WebKit Desktop (Safari)' },
      { value: 'webkit-mobile', label: 'WebKit Mobile (iOS)' },
    ],
    keywords: ['browser', 'engine', 'gecko', 'firefox', 'zen', 'webkit', 'safari', 'chromium', 'blink'],
  },
  { id: 'privacy.diagnostics', section: 'privacy-data', label: 'Anonymous crash diagnostics', description: 'Crash-only Sentry reporting (zero Replay, zero ratings/watchlist/IP payload). Turns off immediately.', type: 'toggle', storageKey: 'cinematch-telemetry:v1', defaultValue: true, resetScope: 'privacy', keywords: ['sentry', 'crash', 'telemetry', 'privacy', 'opt out'] },
  { id: 'privacy.resetPersonal', section: 'privacy-data', label: 'Reset personal data', type: 'action', storageKey: 'cinematch.profile.v2', defaultValue: null, resetScope: 'personal-data', keywords: ['delete', 'erase', 'reset', 'ratings', 'watchlist'] },
  { id: 'advanced.exportAppearance', section: 'about-advanced', label: 'Export appearance JSON', type: 'action', storageKey: 'cinematch-appearance:v1', defaultValue: null, resetScope: 'none', keywords: ['export', 'backup', 'json', 'share', 'look'] },
];

function fuzzyScore(needle: string, haystack: string): number {
  const idx = haystack.indexOf(needle);
  if (idx !== -1) return 1000 - idx;
  let ni = 0;
  let score = 0;
  let streak = 0;
  for (let hi = 0; hi < haystack.length; hi++) {
    if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
      streak += 1;
      score += 10 + streak * 4;
      ni += 1;
      if (ni === needle.length) return score;
    } else {
      streak = 0;
    }
  }
  return 0;
}

export function searchSettings(query: string): SettingDescriptor[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SETTINGS_SCHEMA];
  const scored: { s: SettingDescriptor; score: number }[] = [];
  for (const s of SETTINGS_SCHEMA) {
    const labelScore = fuzzyScore(q, s.label.toLowerCase()) * 3;
    const idScore = fuzzyScore(q, s.id.toLowerCase()) * 2;
    const descScore = s.description ? fuzzyScore(q, s.description.toLowerCase()) : 0;
    let kwScore = 0;
    for (const kw of s.keywords) {
      const sc = fuzzyScore(q, kw.toLowerCase()) * 2.5;
      if (sc > kwScore) kwScore = sc;
    }
    const best = Math.max(labelScore, idScore, descScore, kwScore);
    if (best > 0) scored.push({ s, score: best });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.s);
}

export function keysForResetScope(scope: ResetScope): string[] {
  return [...new Set(SETTINGS_SCHEMA.filter((s) => s.resetScope === scope).map((s) => s.storageKey))];
}
