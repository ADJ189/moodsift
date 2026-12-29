// src/lib/settings-summary.ts
//
// Concise, single-line Geist Mono state summaries for each Concept 2 Settings
// card (zero middle-dot clutter, zero emojis, pure TypeScript, Node 26 safe).

import type { SettingsSectionId } from './settings-schema.ts';

export interface SettingsSummaryInput {
  readonly mode: string;
  readonly palette: string;
  readonly surfaceStyle: string;
  readonly navLayout: string;
  readonly density: string;
  readonly textScale: number;
  readonly motion: string;
  readonly contrast: string;
  readonly engineVersion: string;
  readonly region: string | null;
  readonly familySafe: boolean;
  readonly explorationCount: number;
  readonly aiMode: string;
  readonly telemetryEnabled: boolean;
  readonly ratedCount: number;
  readonly memoryPaused: boolean;
  readonly appVersion: string;
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

export function formatSectionSummary(section: SettingsSectionId, s: SettingsSummaryInput): string {
  switch (section) {
    case 'profile-taste': {
      const state = s.memoryPaused ? 'paused' : 'active';
      return `${s.ratedCount} rated, ${state}`;
    }
    case 'appearance':
      return `${cap(s.mode)} / ${cap(s.palette)} / ${cap(s.surfaceStyle)}`;
    case 'browsing':
      return `${cap(s.navLayout)} / ${cap(s.density)}`;
    case 'discovery': {
      const reg = s.region ?? 'Auto';
      const safe = s.familySafe ? ', safe' : '';
      return `${reg} / ${cap(s.engineVersion)} / ${s.explorationCount} stretch${safe}`;
    }
    case 'accessibility':
      return `${s.textScale}% / Motion ${s.motion}${s.contrast === 'high' ? ' / High contrast' : ''}`;
    case 'ai-performance':
      return `AI: ${cap(s.aiMode)}`;
    case 'privacy-data':
      return s.telemetryEnabled ? 'Crash reports on' : 'Crash reports off';
    case 'about-advanced':
      return `v${s.appVersion} local-first`;
  }
}
