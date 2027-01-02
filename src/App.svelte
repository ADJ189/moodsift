<script lang="ts">
  import { onMount } from 'svelte';
  import { navigateToRoute, parseRoute, type AppRoute } from './lib/router';
  import { safeGet, safeSet } from './lib/storage';
  import { showToast } from './lib/toast';
  import type { Screen } from './lib/types';
  import { appState } from './state/app.svelte';
  import { uiState, type SettingsSection } from './state/ui.svelte';
  import LandingScreen from './components/landing/LandingScreen.svelte';
  import MobileNavBar from './components/shell/MobileNavBar.svelte';
  import SpatialSidebar from './components/shell/SpatialSidebar.svelte';
  import TelemetryNotice from './components/shell/TelemetryNotice.svelte';
  import TopNavBar from './components/shell/TopNavBar.svelte';
  import ToastHost from './components/ui/ToastHost.svelte';
  import GlassFilterDefs from './components/ui/GlassFilterDefs.svelte';
  import { appearanceState } from './state/appearance.svelte';
  import { resolveSettingsSection } from './state/ui.svelte';

  type SvelteScreenComponent = typeof LandingScreen;

  const CHUNK_RELOAD_KEY = 'cinematch.chunk-reload';

  const svelteLoaders: Partial<Record<Screen, () => Promise<SvelteScreenComponent>>> = {
    quiz: () => import('./components/quiz/QuizScreen.svelte').then((m) => m.default),
    rating: () => import('./components/rating/RatingScreen.svelte').then((m) => m.default),
    results: () => import('./components/results/ResultsScreen.svelte').then((m) => m.default),
    search: () => import('./components/search/SearchStage.svelte').then((m) => m.default),
    episodes: () => import('./components/episodes/EpisodeRatingsScreen.svelte').then((m) => m.default),
  };

  let hostEl = $state<HTMLElement | null>(null);
  let screenLoading = $state(false);
  let loadFailed = $state(false);
  let retryCount = $state(0);
  let lastScreen: Screen | null = null;
  let firstScreen = true;
  let ActiveSvelteScreen = $state<SvelteScreenComponent | null>(null);
  let svelteLoadToken = 0;
  let SettingsShellComp = $state<typeof import('./components/settings/SettingsShell.svelte').default | null>(null);
  let CommandPaletteComp = $state<typeof import('./components/modals/CommandPalette.svelte').default | null>(null);
  let ShortcutHelpComp = $state<typeof import('./components/modals/ShortcutHelpModal.svelte').default | null>(null);
  let isMobile = $state(typeof window !== 'undefined' && (window.matchMedia?.('(max-width: 860px)').matches ?? false));

  let settingsLoading = false;
  let commandPaletteLoading = false;
  let shortcutHelpLoading = false;

  function onOverlayLoadError(label: string, close: () => void) {
    if (safeGet(CHUNK_RELOAD_KEY) !== '1' && safeSet(CHUNK_RELOAD_KEY, '1')) {
      window.location.reload();
      return;
    }
    close();
    showToast(`A new version is available — reload to open ${label}.`, {
      action: { label: 'Reload', run: () => window.location.reload() },
    });
  }

  $effect(() => {
    if (uiState.settingsOpen && !SettingsShellComp && !settingsLoading) {
      settingsLoading = true;
      void import('./components/settings/SettingsShell.svelte')
        .then((m) => {
          safeSet(CHUNK_RELOAD_KEY, '0');
          SettingsShellComp = m.default;
        })
        .catch(() => {
          onOverlayLoadError('Settings', () => uiState.closeAppearancePanel());
        })
        .finally(() => {
          settingsLoading = false;
        });
    }
  });
  $effect(() => {
    if (uiState.commandPaletteOpen && !CommandPaletteComp && !commandPaletteLoading) {
      commandPaletteLoading = true;
      void import('./components/modals/CommandPalette.svelte')
        .then((m) => {
          safeSet(CHUNK_RELOAD_KEY, '0');
          CommandPaletteComp = m.default;
        })
        .catch(() => {
          onOverlayLoadError('the command menu', () => uiState.closeCommandPalette());
        })
        .finally(() => {
          commandPaletteLoading = false;
        });
    }
  });
  $effect(() => {
    if (uiState.shortcutHelpOpen && !ShortcutHelpComp && !shortcutHelpLoading) {
      shortcutHelpLoading = true;
      void import('./components/modals/ShortcutHelpModal.svelte')
        .then((m) => {
          safeSet(CHUNK_RELOAD_KEY, '0');
          ShortcutHelpComp = m.default;
        })
        .catch(() => {
          onOverlayLoadError('keyboard shortcuts', () => uiState.closeShortcutHelp());
        })
        .finally(() => {
          shortcutHelpLoading = false;
        });
    }
  });

  const screen = $derived(appState.screen);
  const navLayout = $derived(appearanceState.prefs.navLayout);

  let syncingFromPopstate = false;
  let routerReady = false;
  let pushedSettingsRoute = false;

  function routeForCurrentState(): AppRoute {
    if (uiState.settingsOpen) {
      const section = uiState.settingsInitial;
      return section && section !== 'appearance' ? { name: 'settings', section } : { name: 'settings' };
    }
    if (screen === 'episodes') {
      return appState.activeEpisodesId
        ? { name: 'episodes', id: appState.activeEpisodesId }
        : { name: 'landing' };
    }
    if (screen === 'search') {
      const target = appState.activeSearchTarget;
      if (target?.kind === 'title') {
        return { name: 'title', mediaType: target.tmdbType, id: target.id };
      }
      if (target?.kind === 'person') {
        return { name: 'person', id: target.id };
      }
      if (target?.kind === 'query' && target.query.trim()) {
        return { name: 'search', query: target.query.trim() };
      }
    }
    return { name: screen };
  }

  function validateSettingsSection(raw: string | undefined): SettingsSection {
    return resolveSettingsSection(raw);
  }

  function readEpisodesReturnScreen(historyState: unknown): 'results' | 'search' | 'landing' | undefined {
    if (!historyState || typeof historyState !== 'object') return undefined;
    const raw = (historyState as { episodesReturnScreen?: unknown }).episodesReturnScreen;
    if (raw === 'results' || raw === 'search' || raw === 'landing') return raw;
    return undefined;
  }

  function applyRoute(route: AppRoute, historyState?: unknown) {
    syncingFromPopstate = true;
    try {
      if (route.name === 'settings') {
        uiState.openAppearancePanel(validateSettingsSection(route.section));
        return;
      }
      if (uiState.isAppearanceOpen()) {
        pushedSettingsRoute = false;
        uiState.closeAppearancePanel();
      }
      if (route.name === 'landing' || route.name === 'quiz' || route.name === 'rating') {
        appState.setActiveSearchTarget(null);
        appState.setScreen(route.name);
      } else if (route.name === 'results') {
        appState.setActiveSearchTarget(null);
        appState.setScreen(appState.state.results.length > 0 ? 'results' : 'landing');
      } else if (route.name === 'search') {
        if (route.query) {
          appState.openInSearch({ kind: 'query', query: route.query });
        } else {
          appState.setActiveSearchTarget(null);
          appState.setScreen('search');
        }
      } else if (route.name === 'title') {
        appState.openInSearch({ kind: 'title', tmdbType: route.mediaType, id: route.id });
      } else if (route.name === 'episodes') {
        appState.openEpisodes(route.id, readEpisodesReturnScreen(historyState) ?? 'search');
      } else if (route.name === 'person') {
        appState.openInSearch({ kind: 'person', id: route.id });
      } else {
        appState.setActiveSearchTarget(null);
        appState.setScreen('landing');
      }
    } finally {
      queueMicrotask(() => {
        syncingFromPopstate = false;
      });
    }
  }

  onMount(() => {
    const mqMobile = window.matchMedia?.('(max-width: 860px)');
    const mqLaptop = window.matchMedia?.('(min-width: 861px) and (max-width: 1180px)');
    const syncViewport = () => {
      isMobile = mqMobile?.matches ?? false;
      if (mqLaptop?.matches) appState.setSidebarCollapsed(true);
    };
    syncViewport();
    mqMobile?.addEventListener('change', syncViewport);
    mqLaptop?.addEventListener('change', syncViewport);

    const initialRoute = parseRoute(window.location.pathname, window.location.search);
    if (initialRoute.name !== 'landing') {
      applyRoute(initialRoute, window.history.state);
    }
    routerReady = true;

    const onPopState = (ev: PopStateEvent) => {
      applyRoute(parseRoute(window.location.pathname, window.location.search), ev.state);
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      mqMobile?.removeEventListener('change', syncViewport);
      mqLaptop?.removeEventListener('change', syncViewport);
      window.removeEventListener('popstate', onPopState);
    };
  });

  $effect(() => {
    const s = screen;
    const settingsOpen = uiState.settingsOpen;
    const settingsSection = uiState.settingsInitial;
    const activeTarget = appState.activeSearchTarget;
    const activeEpisodesId = appState.activeEpisodesId;
    void settingsSection;
    void activeTarget;
    void activeEpisodesId;
    if (!routerReady || syncingFromPopstate) return;
    if (settingsOpen) {
      const next = routeForCurrentState();
      if (!window.location.pathname.startsWith('/settings')) {
        pushedSettingsRoute = true;
        navigateToRoute(next, false);
      } else {
        navigateToRoute(next, true);
      }
      return;
    }
    if (pushedSettingsRoute && window.location.pathname.startsWith('/settings')) {
      pushedSettingsRoute = false;
      window.history.back();
      return;
    }
    const next = routeForCurrentState();
    const historyState =
      next.name === 'episodes' ? { episodesReturnScreen: appState.episodesReturnScreen } : null;
    const isInitialLanding = s === 'landing' && window.location.pathname === '/';
    navigateToRoute(next, isInitialLanding || window.location.pathname.startsWith('/settings'), historyState);
  });

  function arrive(initial: boolean) {
    window.scrollTo(0, 0);
    if (initial) return;
    queueMicrotask(() => {
      const heading = hostEl?.querySelector<HTMLElement>('h1, h2');
      if (heading) {
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    });
  }

  $effect(() => {
    const s = screen;
    void retryCount;
    if (s === lastScreen && !loadFailed) return;
    lastScreen = s;
    const initial = firstScreen;
    firstScreen = false;
    loadFailed = false;

    if (s === 'landing') {
      svelteLoadToken += 1;
      ActiveSvelteScreen = null;
      screenLoading = false;
      arrive(initial);
    } else if (svelteLoaders[s]) {
      const token = ++svelteLoadToken;
      ActiveSvelteScreen = null;
      screenLoading = true;
      svelteLoaders[s]!()
        .then((Comp) => {
          if (token !== svelteLoadToken) return;
          safeSet(CHUNK_RELOAD_KEY, '0');
          ActiveSvelteScreen = Comp;
          screenLoading = false;
          arrive(false);
        })
        .catch(() => {
          if (token !== svelteLoadToken) return;
          onLoadError();
        });
    }
  });

  function onLoadError() {
    if (safeGet(CHUNK_RELOAD_KEY) !== '1' && safeSet(CHUNK_RELOAD_KEY, '1')) {
      window.location.reload();
      return;
    }
    screenLoading = false;
    loadFailed = true;
  }
</script>

<div class={["app-shell", (navLayout !== 'sidebar') && "shell-topbar", (navLayout === 'dock') && "shell-dock"]}>
  {#if !isMobile && navLayout === 'sidebar'}
    <SpatialSidebar />
  {/if}

  <div class="app-shell-main">
    {#if isMobile}
      <MobileNavBar />
    {:else if navLayout !== 'sidebar'}
      <TopNavBar dock={navLayout === 'dock'} />
    {/if}

    <main bind:this={hostEl} class={["screen-host", (screenLoading) && "screen-loading"]}>
      {#if screen === 'landing'}
        <LandingScreen />
      {:else if loadFailed}
        <div class="screen">
          <div class="state-message" role="alert">
            <h2>This screen didn’t load</h2>
            <p>Your connection may have dropped, or a new version was just published. Your answers are safe.</p>
            <div class="state-message-actions">
              <button
                class="btn btn-primary"
                type="button"
                onclick={() => {
                  loadFailed = false;
                  screenLoading = true;
                  retryCount += 1;
                }}
              >
                Try again
              </button>
              <button class="btn btn-ghost" type="button" onclick={() => window.location.reload()}>
                Reload the app
              </button>
            </div>
          </div>
        </div>
      {:else if ActiveSvelteScreen}
        <ActiveSvelteScreen />
      {/if}
    </main>
  </div>
</div>

<GlassFilterDefs />
<ToastHost />
<TelemetryNotice />

{#if uiState.settingsOpen && SettingsShellComp}
  {#key uiState.settingsSession}
    <SettingsShellComp />
  {/key}
{/if}

{#if uiState.commandPaletteOpen && CommandPaletteComp}
  <CommandPaletteComp />
{/if}

{#if uiState.shortcutHelpOpen && ShortcutHelpComp}
  <ShortcutHelpComp />
{/if}
