// src/state/appearance.svelte.ts — Svelte 5 runes bridge over src/lib/appearance.ts.

import {
  displayedPreferences,
  effectiveMode,
  effectiveMotion,
  subscribeAppearance,
  toggleQuickMode,
  type AppearancePreferences,
} from '../lib/appearance';

function createAppearanceBridge() {
  let prefs = $state<AppearancePreferences>(displayedPreferences());
  let mode = $state<'dark' | 'light'>(effectiveMode());
  let motion = $state<'full' | 'subtle' | 'off'>(effectiveMotion());

  function sync() {
    const shown = displayedPreferences();
    prefs = shown;
    mode = effectiveMode(shown);
    motion = effectiveMotion(shown);
  }

  subscribeAppearance(sync);

  return {
    get prefs(): AppearancePreferences {
      return prefs;
    },
    get mode(): 'dark' | 'light' {
      return mode;
    },
    get motion(): 'full' | 'subtle' | 'off' {
      return motion;
    },
    sync,
    toggleMode(): 'dark' | 'light' {
      const next = toggleQuickMode();
      mode = next;
      return next;
    },
  };
}

export const appearanceState = createAppearanceBridge();
