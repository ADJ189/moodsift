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

const sectionMeta = (
  id: SettingsSectionId,
  label: string,
  description: string,
  icon: SettingSectionMeta['icon']
): SettingSectionMeta => ({ id, label, description, icon });

const opts = (
  ...pairs: readonly (readonly [value: string | number, label: string, desc?: string])[]
): SettingOptionMeta[] =>
  pairs.map(([value, label, desc]) => (desc === undefined ? { value, label } : { value, label, desc }));

const appearanceChoice = (
  id: string,
  section: SettingsSectionId,
  label: string,
  prefKey: string,
  defaultValue: string | number,
  resetScope: ResetScope,
  options: SettingOptionMeta[],
  keywords: readonly string[],
  type: 'segmented' | 'select' = 'segmented',
  description?: string
): SettingDescriptor => ({
  id,
  section,
  label,
  ...(description === undefined ? {} : { description }),
  type,
  storageKey: 'cinematch-appearance:v1',
  prefKey,
  defaultValue,
  resetScope,
  options,
  keywords,
});

export const SETTINGS_SECTIONS: readonly SettingSectionMeta[] = [
  sectionMeta('profile-taste', 'Profile & Taste', 'Local identity, Taste Memory, ratings, and CSV imports.', 'user'),
  sectionMeta('appearance', 'Appearance', 'Theme mode, palette, design style, cards, and adaptive tint.', 'palette'),
  sectionMeta('browsing', 'Browsing', 'Navigation layout, Compact Mode, and density.', 'layout'),
  sectionMeta('discovery', 'Discovery', 'Streaming region, content filters, and Taste Engine.', 'compass'),
  sectionMeta('accessibility', 'Accessibility & Motion', 'Text size, contrast, transparency, and Motion: Off.', 'accessibility'),
  sectionMeta('ai-performance', 'AI & Performance', 'On-device AI mode and browser engine profile.', 'cpu'),
  sectionMeta('privacy-data', 'Privacy & Data', 'Crash diagnostics opt-out and local data controls.', 'shield'),
  sectionMeta('about-advanced', 'About & Advanced', 'Version, attribution, appearance export, and resets.', 'info'),
];

export const SETTINGS_SCHEMA: readonly SettingDescriptor[] = [
  { id: 'profile.name', section: 'profile-taste', label: 'Display name', description: 'Shown locally in your profile menu — never uploaded.', type: 'action', storageKey: 'cinematch.profile.v2', defaultValue: null, resetScope: 'personal-data', keywords: ['name', 'avatar', 'profile', 'identity'] },
  { id: 'profile.memoryPaused', section: 'profile-taste', label: 'Pause Taste Memory', description: 'Keep saved ratings without letting them nudge new picks.', type: 'toggle', storageKey: 'cinematch.taste-memory:v1', defaultValue: false, resetScope: 'personal-data', keywords: ['memory', 'pause', 'ratings', 'history'] },
  appearanceChoice('appearance.mode', 'appearance', 'Theme mode', 'mode', 'system', 'appearance', opts(['system', 'System'], ['dark', 'Dark'], ['light', 'Light']), ['dark', 'light', 'system', 'theme']),
  {
    id: 'appearance.palette', section: 'appearance', label: 'Colour palette', description: 'Contrast-checked light and dark themes.', type: 'color', storageKey: 'cinematch-appearance:v1', prefKey: 'palette', defaultValue: 'graphite', resetScope: 'appearance',
    keywords: ['color', 'colour', 'palette', 'graphite', 'aurora', 'noir', 'oceanic', 'ember', 'forest'],
  },
  appearanceChoice(
    'appearance.designStyle', 'appearance', 'Design style', 'designStyle', 'cinematic', 'appearance',
    opts(['cinematic', 'Cinematic'], ['minimal', 'Minimal'], ['film-journal', 'Journal'], ['glass', 'Glass'], ['neon-noir', 'Neon']),
    ['style', 'surface', 'glass', 'minimal', 'cinematic', 'journal', 'neon'], 'segmented',
    'Surface treatment, borders, and restrained glow.'
  ),
  appearanceChoice(
    'appearance.cardType', 'appearance', 'Card type', 'cardType', 'interactive', 'appearance',
    opts(['interactive', 'Interactive'], ['poster', 'Poster'], ['editorial', 'Editorial'], ['compact', 'Compact']),
    ['card', 'poster', 'editorial', 'interactive'], 'segmented',
    'Structure inside each movie/show card.'
  ),
  appearanceChoice(
    'appearance.surfaceStyle', 'appearance', 'Surface material', 'surfaceStyle', 'solid', 'appearance',
    opts(['solid', 'Solid'], ['translucent', 'Translucent'], ['glass', 'Liquid Glass']),
    ['glass', 'liquid', 'translucent', 'frosted', 'solid', 'material', 'blur', 'refraction'], 'segmented',
    'Glass (refraction on Chromium desktop, vibrancy on Safari/Firefox), calmer Translucent, or opaque Solid.'
  ),
  { id: 'appearance.adaptiveTint', section: 'appearance', label: 'Adaptive artwork theme', description: 'Subtly tint surfaces using WCAG-checked poster tones.', type: 'toggle', storageKey: 'cinematch-appearance:v1', prefKey: 'adaptiveTint', defaultValue: true, resetScope: 'appearance', keywords: ['artwork', 'dynamic', 'tint', 'poster'] },
  {
    id: 'appearance.episodeGraph',
    section: 'appearance',
    label: 'Episode season graph',
    description: 'Visual style for the season trend graph on episode-ratings pages. Stored independently of appearance resets.',
    type: 'segmented',
    storageKey: 'cinematch-episode-graph:v1',
    defaultValue: 'smooth',
    resetScope: 'none',
    options: opts(
      ['smooth', 'Smooth curve', 'Monotone curve with spread whiskers'],
      ['range', 'Season range', 'Weakest-to-strongest bar and average dot'],
      ['line', 'Straight line', 'Direct segments with spread whiskers'],
    ),
    keywords: ['graph', 'chart', 'trend', 'season', 'curve', 'range', 'line', 'episode', 'heatmap'],
  },
  appearanceChoice(
    'browsing.navLayout', 'browsing', 'Navigation layout', 'navLayout', 'topbar', 'browsing',
    opts(['topbar', 'Top bar', 'Clean centered bar (default)'], ['sidebar', 'Sidebar', 'Collapsible left rail'], ['dock', 'Compact dock', 'Floating pill dock']),
    ['topbar', 'sidebar', 'dock', 'zen', 'layout', 'vertical'], 'segmented',
    'Choose how primary navigation appears on desktop.'
  ),
  { id: 'browsing.compactMode', section: 'browsing', label: 'Compact Mode', description: 'Trim header padding and secondary chrome.', type: 'toggle', storageKey: 'cinematch-appearance:v1', prefKey: 'compactMode', defaultValue: false, resetScope: 'browsing', keywords: ['compact', 'hide', 'chrome', 'fullscreen'] },
  appearanceChoice('browsing.density', 'browsing', 'Layout density', 'density', 'comfortable', 'appearance', opts(['compact', 'Compact'], ['comfortable', 'Comfortable']), ['density', 'compact', 'comfortable', 'spacing']),
  { id: 'discovery.region', section: 'discovery', label: 'Streaming region', description: 'Selects which country’s JustWatch provider list is shown.', type: 'select', storageKey: 'cinematch-region', defaultValue: 'US', resetScope: 'discovery', keywords: ['region', 'country', 'streaming', 'justwatch', 'providers'] },
  { id: 'discovery.locale', section: 'discovery', label: 'Display language', description: 'Localizes TMDB titles, plots, and UI direction (RTL for Arabic). Embeddings stay English-locked.', type: 'select', storageKey: 'cinematch-locale:v1', defaultValue: 'en-US', resetScope: 'discovery', keywords: ['language', 'locale', 'translation', 'hindi', 'spanish', 'arabic', 'rtl', 'international'] },
  { id: 'discovery.streamingServices', section: 'discovery', label: 'My streaming services', description: 'Saved per region on this device to power “On my services” filtering.', type: 'action', storageKey: 'cinematch-streaming-services:v1', defaultValue: null, resetScope: 'discovery', keywords: ['netflix', 'prime', 'disney', 'streaming', 'services', 'subscriptions', 'providers'] },
  appearanceChoice(
    'discovery.engineVersion', 'discovery', 'Taste Engine', 'engineVersion', 'auto', 'none',
    opts(['auto', 'Auto (v1/v2)'], ['v2', 'Taste v2'], ['v1', 'v1 fallback'], ['v3', 'v3 shadow']),
    ['engine', 'scoring', 'v1', 'v2', 'v3', 'shadow', 'ranking', 'taste', 'webgpu'], 'segmented',
    'Auto picks Taste v2 when holdout evidence beats v1. Taste v3 runs in shadow evaluation only and does not reorder visible Results.'
  ),
  { id: 'discovery.familySafe', section: 'discovery', label: 'Family-safe filter', description: 'Filters out mature certifications and horror picks.', type: 'toggle', storageKey: 'cinematch-workspace:v1', defaultValue: false, resetScope: 'discovery', keywords: ['family', 'safe', 'sfw', 'kids', 'certification', 'rating'] },
  { id: 'discovery.exploration', section: 'discovery', label: 'Exploration picks (per 24)', type: 'range', storageKey: 'cinematch-workspace:v1', defaultValue: 2, min: 0, max: 6, step: 1, resetScope: 'discovery', keywords: ['explore', 'variety', 'stretch', 'discovery'] },
  appearanceChoice('a11y.textScale', 'accessibility', 'Text size', 'textScale', 100, 'accessibility', opts([90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']), ['font', 'text', 'size', 'zoom', 'scale']),
  appearanceChoice('a11y.contrast', 'accessibility', 'Contrast', 'contrast', 'standard', 'accessibility', opts(['standard', 'Standard'], ['high', 'High']), ['high contrast', 'wcag', 'readability']),
  appearanceChoice('a11y.transparency', 'accessibility', 'Transparency', 'transparency', 'standard', 'accessibility', opts(['standard', 'Standard'], ['reduced', 'Reduced (solid)']), ['blur', 'glass', 'solid', 'transparency']),
  appearanceChoice(
    'a11y.motion', 'accessibility', 'Motion', 'motion', 'system', 'accessibility',
    opts(['system', 'System'], ['full', 'Full'], ['subtle', 'Subtle'], ['off', 'Off']),
    ['motion', 'reduced', 'animation', 'off'], 'segmented',
    'Off always wins over every style and card effect.'
  ),
  { id: 'ai.mode', section: 'ai-performance', label: 'On-device AI mode', description: 'Optional explanation rewording only; never ranks titles.', type: 'select', storageKey: 'cinematch-local-ai:v1', defaultValue: 'balanced', resetScope: 'ai', keywords: ['ai', 'wasm', 'webgpu', 'lightweight', 'local'] },
  appearanceChoice(
    'perf.browserEngine', 'ai-performance', 'Browser engine profile', 'browserEngine', 'auto', 'browsing',
    opts(
      ['auto', 'Auto-detect'],
      ['blink-desktop', 'Blink Desktop (Chrome / Edge)'],
      ['blink-mobile', 'Blink Mobile'],
      ['gecko-desktop', 'Gecko Desktop (Firefox / Zen)'],
      ['gecko-mobile', 'Gecko Mobile'],
      ['webkit-desktop', 'WebKit Desktop (Safari)'],
      ['webkit-mobile', 'WebKit Mobile (iOS)'],
    ),
    ['browser', 'engine', 'gecko', 'firefox', 'zen', 'webkit', 'safari', 'chromium', 'blink'], 'select',
    'Auto-tunes glass blur, scrollbars, and WASM SIMD.'
  ),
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
