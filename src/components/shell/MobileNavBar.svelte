<script lang="ts">
  import { ICON } from '../../lib/icons';
  import { appState } from '../../state/app.svelte';
  import { appearanceState } from '../../state/appearance.svelte';
  import { profileState } from '../../state/profile.svelte';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';
  import ProfilePopover from './ProfilePopover.svelte';

  const GITHUB_URL = 'https://github.com/ADJ189/Cinematch';
  const HOME_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 9.2 10 3.5l7 5.7V16.5a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V9.2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const SEARCH_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8.6" cy="8.6" r="5.6" stroke="currentColor" stroke-width="1.6"/><path d="M17 17l-4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const QUIZ_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="m10 2.5 1.8 4.4 4.7.8-3.4 3.3.8 4.7L10 13.5l-3.9 2.2.8-4.7-3.4-3.3 4.7-.8L10 2.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  const GITHUB_SVG = `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>`;

  let profileOpen = $state(false);
  let profileBtnEl = $state<HTMLButtonElement | null>(null);
  let popoverEl = $state<HTMLElement | null>(null);

  const p = $derived(profileState.profile);
  const screen = $derived(appState.screen);
  const themeMode = $derived(appearanceState.mode);
  const themeLabel = $derived(themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');

  function setProfileOpen(next: boolean, restoreFocus = false) {
    profileOpen = next;
    if (next) {
      queueMicrotask(() => popoverEl?.focus({ preventScroll: true }));
    } else if (restoreFocus) {
      profileBtnEl?.focus({ preventScroll: true });
    }
  }

  function onBrandClick(e: MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    appState.setScreen('landing');
  }

  $effect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (profileOpen && target && !popoverEl?.contains(target) && !profileBtnEl?.contains(target)) {
        setProfileOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && profileOpen && !uiState.isAppearanceOpen()) {
        setProfileOpen(false, true);
      }
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  });
</script>

<header class="mobile-top-bar">
  <a class="app-brand" href="/" aria-label="Moodsift home" onclick={onBrandClick}>
    <img src="/logo-96.png" alt="" width="24" height="24" />
    <span>Moodsift</span>
  </a>
  <div class="mobile-top-actions">
    <button
      type="button"
      class="theme-toggle appearance-btn"
      aria-label="Appearance settings"
      aria-haspopup="dialog"
      title="Appearance settings"
      onclick={() => uiState.openAppearancePanel()}
    >
      <Icon svg={ICON.sliders} size={18} />
    </button>
    <button
      type="button"
      class="theme-toggle"
      aria-label={themeLabel}
      title={themeLabel}
      onclick={() => appearanceState.toggleMode()}
    >
      <Icon svg={themeMode === 'light' ? ICON.moon : ICON.sun} size={18} />
    </button>
    <a
      class="app-header-link"
      href={GITHUB_URL}
      target="_blank"
      rel="noopener"
      aria-label="View source on GitHub"
    >
      <Icon svg={GITHUB_SVG} size={17} />
    </a>
  </div>
</header>

<nav class="mobile-glass-dock" aria-label="Mobile navigation">
  <button
    type="button"
    class="mobile-dock-btn"
    class:active={screen === 'landing'}
    aria-label="Home"
    onclick={() => appState.setScreen('landing')}
  >
    <Icon svg={HOME_ICON} size={18} />
    <span class="mobile-dock-label">Home</span>
  </button>
  <button
    type="button"
    class="mobile-dock-btn"
    class:active={screen === 'quiz' || screen === 'rating' || screen === 'results'}
    aria-label="Quick quiz"
    onclick={() => appState.setScreen(appState.state.results.length > 0 ? 'results' : 'quiz')}
  >
    <Icon svg={QUIZ_ICON} size={18} />
    <span class="mobile-dock-label">Picks</span>
  </button>
  <button
    type="button"
    class="mobile-dock-btn"
    class:active={screen === 'search'}
    aria-label="Search for a title"
    onclick={() => appState.setScreen('search')}
  >
    <Icon svg={SEARCH_ICON} size={18} />
    <span class="mobile-dock-label">Search</span>
  </button>
  <div class="profile-wrap">
    <button
      bind:this={profileBtnEl}
      type="button"
      class="profile-btn"
      aria-label="Your profile & watchlist"
      aria-haspopup="true"
      aria-expanded={profileOpen ? 'true' : 'false'}
      onclick={(e) => {
        e.stopPropagation();
        setProfileOpen(!profileOpen);
      }}
    >
      <span class="avatar-circle" style={`background:${p.avatarColor}`}>
        {p.avatarEmoji ?? p.displayName.charAt(0).toUpperCase()}
      </span>
    </button>
    <ProfilePopover open={profileOpen} bind:popoverRef={popoverEl} />
  </div>
</nav>

<style>
  .mobile-glass-dock :global(.profile-popover) {
    top: auto;
    bottom: calc(100% + 14px);
    right: -6px;
  }
</style>
