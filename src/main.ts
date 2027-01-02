import { initSentry, installEarlyErrorCapture } from './lib/sentry';

// Capture synchronous startup/mount errors before Sentry initializes.
installEarlyErrorCapture();

// Default font pairing is 100% SIL OFL 1.1 self-hosted via Fontsource
// (zero third-party font requests on first paint).
import '@fontsource-variable/space-grotesk/wght.css';
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/geist-mono/wght.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles/global.css';
import './styles/palettes.css';
import './styles/primitives.css';
import './styles/header.css';
import './styles/liquid-glass.css';
import './styles/landing.css';
import './styles/landing-carousel.css';
import './styles/quiz.css';
import './styles/rating.css';
import './styles/results.css';
import './styles/modal.css';
import './styles/search.css';
import './styles/credits.css';
import './styles/settings/shell.css';
import './styles/settings/nav.css';
import './styles/settings/controls.css';
import './styles/settings/cards.css';
import './styles/effects.css';
import './styles/cards.css';
import './styles/episodes/heatmap.css';
import './styles/episodes/shell.css';
import './styles/touch.css';

import { mount } from 'svelte';
import App from './App.svelte';
import { initAppearance } from './lib/appearance';
import { initPointerFx } from './lib/fx';
import { applyLocaleToDocument, getLocale } from './lib/i18n/locale';
import { registerPwaServiceWorker } from './lib/pwa';
import { appearanceState } from './state/appearance.svelte';
import { uiState } from './state/ui.svelte';

initAppearance();
applyLocaleToDocument(getLocale());
appearanceState.sync();
uiState.initShortcuts();
initPointerFx();

const appRoot = document.getElementById('app');
if (!appRoot) throw new Error('#app root element missing from index.html');

try {
  mount(App, { target: appRoot });
} catch (err) {
  initSentry();
  throw err;
}

// Initialize anonymous crash-only Sentry (no-op if VITE_SENTRY_DSN is unset,
// on localhost preview, or if opted out via Settings).
initSentry();
registerPwaServiceWorker();

dismissBootLoader();

function dismissBootLoader() {
  const loader = document.getElementById('boot-loader');
  if (!loader) return;
  // rAF so the first screen's own paint has actually happened before we
  // start fading the loader out — avoids a one-frame flash of bare page.
  requestAnimationFrame(() => {
    loader.classList.add('hidden');
    setTimeout(() => loader.remove(), 320);
  });
}
