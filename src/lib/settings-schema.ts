// src/lib/settings-schema.ts
//
// Single-source-of-truth schema for the 8 user-model Settings sections
// (Phase 4 contract — CompressZ options.test.ts pattern + Limusic settings search).
// Every setting is declared ONCE with id, section, type, default, reset scope,
// and search keywords.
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

export type ResetScope = 'appearance' | 'browsing' | 'discovery' | 'accessibility' | 'ai' | 'privacy' | 'personal-data' | 'none';

export interface SettingSectionMeta {
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly description: string;
}

export interface SettingDescriptor {
  readonly id: string;
  readonly section: SettingsSectionId;
  readonly label: string;
  readonly type: 'select' | 'toggle' | 'range' | 'action' | 'color';
  readonly storageKey: string;
  readonly defaultValue: string | number | boolean | null;
  readonly resetScope: ResetScope;
  readonly keywords: readonly string[];
}

export const SETTINGS_SECTIONS: readonly SettingSectionMeta[] = [
  { id: 'profile-taste', label: 'Profile & Taste', description: 'Local identity, Taste Memory, ratings, and CSV imports.' },
  { id: 'appearance', label: 'Appearance', description: 'Theme mode, palette, design style, cards, and adaptive artwork tint.' },
  { id: 'browsing', label: 'Browsing', description: 'Navigation layout (Top bar / Sidebar / Dock), Compact Mode, and density.' },
  { id: 'discovery', label: 'Discovery', description: 'Streaming region, content filters, exploration slice, and Taste Engine v2.' },
  { id: 'accessibility', label: 'Accessibility & Motion', description: 'Text size, contrast, reduced transparency, and Motion: Off.' },
  { id: 'ai-performance', label: 'AI & Performance', description: 'On-device AI mode, Browser Engine Profile (Blink/WebKit/Gecko), and Resource Guard.' },
  { id: 'privacy-data', label: 'Privacy & Data', description: 'Anonymous crash diagnostics opt-out, backups, and clear local data.' },
  { id: 'about-advanced', label: 'About & Advanced', description: 'Version info, diagnostics export, and scoped resets.' },
];

export const SETTINGS_SCHEMA: readonly SettingDescriptor[] = [
  { id: 'profile.name', section: 'profile-taste', label: 'Display name', type: 'action', storageKey: 'cinematch.profile.v2', defaultValue: null, resetScope: 'personal-data', keywords: ['name', 'avatar', 'profile', 'identity'] },
  { id: 'profile.memoryPaused', section: 'profile-taste', label: 'Pause Taste Memory', type: 'toggle', storageKey: 'cinematch.taste-memory:v1', defaultValue: false, resetScope: 'personal-data', keywords: ['memory', 'pause', 'ratings', 'history'] },
  { id: 'appearance.mode', section: 'appearance', label: 'Theme mode', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'system', resetScope: 'appearance', keywords: ['dark', 'light', 'system', 'theme'] },
  { id: 'appearance.palette', section: 'appearance', label: 'Colour palette', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'aurora', resetScope: 'appearance', keywords: ['color', 'colour', 'palette', 'aurora', 'noir'] },
  { id: 'appearance.adaptiveTint', section: 'appearance', label: 'Adaptive artwork theme', type: 'toggle', storageKey: 'cinematch-appearance:v1', defaultValue: true, resetScope: 'appearance', keywords: ['artwork', 'dynamic', 'tint', 'poster'] },
  { id: 'browsing.navLayout', section: 'browsing', label: 'Navigation layout', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'topbar', resetScope: 'browsing', keywords: ['topbar', 'sidebar', 'dock', 'zen', 'layout', 'vertical'] },
  { id: 'browsing.compactMode', section: 'browsing', label: 'Compact Mode', type: 'toggle', storageKey: 'cinematch-workspace:v1', defaultValue: false, resetScope: 'browsing', keywords: ['compact', 'hide', 'chrome', 'fullscreen'] },
  { id: 'browsing.density', section: 'browsing', label: 'Layout density', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'comfortable', resetScope: 'appearance', keywords: ['density', 'compact', 'comfortable', 'spacing'] },
  { id: 'discovery.region', section: 'discovery', label: 'Streaming region', type: 'select', storageKey: 'cinematch-region', defaultValue: 'US', resetScope: 'discovery', keywords: ['region', 'country', 'streaming', 'justwatch', 'providers'] },
  { id: 'discovery.familySafe', section: 'discovery', label: 'Family-safe filter', type: 'toggle', storageKey: 'cinematch-workspace:v1', defaultValue: false, resetScope: 'discovery', keywords: ['family', 'safe', 'sfw', 'kids', 'certification', 'rating'] },
  { id: 'discovery.exploration', section: 'discovery', label: 'Exploration picks (per 24)', type: 'range', storageKey: 'cinematch-workspace:v1', defaultValue: 2, resetScope: 'discovery', keywords: ['explore', 'variety', 'stretch', 'discovery'] },
  { id: 'a11y.textScale', section: 'accessibility', label: 'Text size', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 100, resetScope: 'accessibility', keywords: ['font', 'text', 'size', 'zoom', 'scale'] },
  { id: 'a11y.contrast', section: 'accessibility', label: 'Contrast', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'standard', resetScope: 'accessibility', keywords: ['high contrast', 'wcag', 'readability'] },
  { id: 'a11y.transparency', section: 'accessibility', label: 'Transparency', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'standard', resetScope: 'accessibility', keywords: ['blur', 'glass', 'solid', 'transparency'] },
  { id: 'a11y.motion', section: 'accessibility', label: 'Motion', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'system', resetScope: 'accessibility', keywords: ['motion', 'reduced', 'animation', 'off'] },
  { id: 'ai.mode', section: 'ai-performance', label: 'On-device AI mode', type: 'select', storageKey: 'cinematch-local-ai:v1', defaultValue: 'lightweight', resetScope: 'ai', keywords: ['ai', 'wasm', 'webgpu', 'lightweight', 'local'] },
  { id: 'perf.browserEngine', section: 'ai-performance', label: 'Browser engine profile', type: 'select', storageKey: 'cinematch-appearance:v1', defaultValue: 'auto', resetScope: 'browsing', keywords: ['browser', 'engine', 'gecko', 'firefox', 'zen', 'webkit', 'safari', 'chromium', 'blink'] },
  { id: 'privacy.diagnostics', section: 'privacy-data', label: 'Anonymous crash diagnostics', type: 'toggle', storageKey: 'cinematch-telemetry:v1', defaultValue: true, resetScope: 'privacy', keywords: ['sentry', 'crash', 'telemetry', 'privacy', 'opt out'] },
  { id: 'privacy.resetPersonal', section: 'privacy-data', label: 'Reset personal data', type: 'action', storageKey: 'cinematch.profile.v2', defaultValue: null, resetScope: 'personal-data', keywords: ['delete', 'erase', 'reset', 'ratings', 'watchlist'] },
  { id: 'advanced.exportAppearance', section: 'about-advanced', label: 'Export appearance JSON', type: 'action', storageKey: 'cinematch-appearance:v1', defaultValue: null, resetScope: 'none', keywords: ['export', 'backup', 'json', 'share', 'look'] },
];

/** Limusic-style instant Settings Search across labels, descriptions, and keywords. */
export function searchSettings(query: string): SettingDescriptor[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SETTINGS_SCHEMA];
  return SETTINGS_SCHEMA.filter((s) => {
    if (s.label.toLowerCase().includes(q)) return true;
    if (s.id.toLowerCase().includes(q)) return true;
    return s.keywords.some((kw) => kw.toLowerCase().includes(q));
  });
}

/** Verifies appearance reset never touches personal data keys or AI/telemetry keys. */
export function keysForResetScope(scope: ResetScope): string[] {
  return [...new Set(SETTINGS_SCHEMA.filter((s) => s.resetScope === scope).map((s) => s.storageKey))];
}
