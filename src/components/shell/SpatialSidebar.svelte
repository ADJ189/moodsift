<script lang="ts">
  import { ICON } from '../../lib/icons';
  import { appState } from '../../state/app.svelte';
  import { appearanceState } from '../../state/appearance.svelte';
  import { profileState } from '../../state/profile.svelte';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';
  import ProfilePopover from './ProfilePopover.svelte';

  const GITHUB_URL = 'https://github.com/ADJ189/moodsift';

  const HOME_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 9.2 10 3.5l7 5.7V16.5a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V9.2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const SEARCH_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8.6" cy="8.6" r="5.6" stroke="currentColor" stroke-width="1.6"/><path d="M17 17l-4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const QUIZ_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="m10 2.5 1.8 4.4 4.7.8-3.4 3.3.8 4.7L10 13.5l-3.9 2.2.8-4.7-3.4-3.3 4.7-.8L10 2.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  const RAIL_ICON = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2.5" y="3.5" width="15" height="13" rx="2.5" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 3.5v13" stroke="currentColor" stroke-width="1.5"/></svg>`;
  const GITHUB_SVG = `<svg viewBox="0 0 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>`;

  let profileOpen = $state(false);
  let profileBtnEl = $state<HTMLButtonElement | null>(null);
  let popoverEl = $state<HTMLElement | null>(null);

  const p = $derived(profileState.profile);
  const stats = $derived(profileState.stats);
  const screen = $derived(appState.screen);
  const collapsed = $derived(appState.sidebarCollapsed);
  const compact = $derived(appState.compactMode);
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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        const target = e.target as HTMLElement | null;
        if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
        e.preventDefault();
        appState.toggleSidebar();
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

<aside
  class={["spatial-sidebar", (collapsed) && "collapsed", (compact) && "compact"]}
  aria-label="Primary navigation"
>
  <div class="sidebar-top">
    <a class="app-brand" href="/" aria-label="Moodsift home" onclick={onBrandClick}>
      <img src="/logo-96.png" alt="" width="24" height="24" />
      <span>Moodsift</span>
    </a>
    <button
      type="button"
      class="sidebar-collapse-btn"
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      title={collapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
      aria-pressed={collapsed}
      onclick={() => appState.toggleSidebar()}
    >
      <Icon svg={RAIL_ICON} size={17} />
    </button>
  </div>

  <nav class="sidebar-nav" aria-label="Screens">
    <div class="sidebar-group">
      <span class="sidebar-group-label">Discover</span>
      <button
        type="button"
        class={["sidebar-item", (screen === 'landing') && "active"]}
        aria-current={screen === 'landing' ? 'page' : undefined}
        aria-label="Home"
        title="Home"
        onclick={() => appState.setScreen('landing')}
      >
        <Icon svg={HOME_ICON} size={18} />
        <span class="sidebar-item-label">Home</span>
      </button>
      <button
        type="button"
        class={["sidebar-item", (screen === 'quiz' || screen === 'rating' || screen === 'results') && "active"]}
        aria-current={screen === 'quiz' || screen === 'rating' || screen === 'results' ? 'page' : undefined}
        aria-label="Recommendations quiz"
        title="Quiz & Picks"
        onclick={() => appState.setScreen(appState.state.results.length > 0 ? 'results' : 'quiz')}
      >
        <Icon svg={QUIZ_ICON} size={18} />
        <span class="sidebar-item-label">{appState.state.results.length > 0 ? 'Your picks' : 'Quick quiz'}</span>
      </button>
      <button
        type="button"
        class={["sidebar-item", (screen === 'search') && "active"]}
        aria-current={screen === 'search' ? 'page' : undefined}
        aria-label="Search for a title"
        title="Search for a title (/)"
        onclick={() => appState.setScreen('search')}
      >
        <Icon svg={SEARCH_ICON} size={18} />
        <span class="sidebar-item-label">Search</span>
        <span class="sidebar-kbd" aria-hidden="true">/</span>
      </button>
    </div>

    <div class="sidebar-group">
      <span class="sidebar-group-label">Library</span>
      <div class="sidebar-profile-wrap">
        <button
          bind:this={profileBtnEl}
          type="button"
          class="sidebar-item"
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
          <span class="sidebar-item-label">Profile &amp; Watchlist</span>
          {#if stats.watchlistCount > 0}
            <span class="sidebar-badge">{stats.watchlistCount}</span>
          {/if}
        </button>
        <ProfilePopover open={profileOpen} bind:popoverRef={popoverEl} />
      </div>
    </div>
  </nav>

  <div class="sidebar-footer">
    <button
      type="button"
      class="sidebar-item appearance-btn"
      aria-label="Appearance settings"
      aria-haspopup="dialog"
      title="Appearance settings"
      onclick={() => uiState.openAppearancePanel()}
    >
      <Icon svg={ICON.sliders} size={18} />
      <span class="sidebar-item-label">Appearance</span>
    </button>
    <button
      type="button"
      class="sidebar-item"
      aria-label={themeLabel}
      title={themeLabel}
      onclick={() => appearanceState.toggleMode()}
    >
      <Icon svg={themeMode === 'light' ? ICON.moon : ICON.sun} size={18} />
      <span class="sidebar-item-label">{themeMode === 'dark' ? 'Light mode' : 'Dark mode'}</span>
    </button>
    <button
      type="button"
      class="sidebar-item"
      aria-label="Keyboard shortcuts"
      title="Keyboard shortcuts (?)"
      onclick={() => uiState.openShortcutHelp()}
    >
      <Icon svg={ICON.command} size={18} />
      <span class="sidebar-item-label">Shortcuts</span>
      <span class="sidebar-kbd" aria-hidden="true">?</span>
    </button>
    <a
      class="sidebar-item"
      href={GITHUB_URL}
      target="_blank"
      rel="noopener"
      aria-label="View source on GitHub"
      title="View source on GitHub"
    >
      <Icon svg={GITHUB_SVG} size={17} />
      <span class="sidebar-item-label">GitHub</span>
    </a>
  </div>
</aside>
