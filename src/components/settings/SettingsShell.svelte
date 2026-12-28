<script lang="ts">
  import { onMount } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { canRedo, canUndo, isAppearancePersisted, redo, undo } from '../../lib/appearance';
  import { ICON } from '../../lib/icons';
  import { searchSettings, SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settings-schema';
  import { appearanceState } from '../../state/appearance.svelte';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';
  import SettingsNav from './SettingsNav.svelte';
  import SettingsPreviewStage from './SettingsPreviewStage.svelte';
  import SettingsSectionView from './SettingsSectionView.svelte';

  let activeSection = $state<SettingsSectionId>(uiState.settingsInitial);
  let searchQuery = $state('');
  let recentlyChanged = $state('');
  let dialogEl = $state<HTMLElement | null>(null);
  let mobileDrillIn = $state(uiState.settingsInitial !== 'appearance');

  const p = $derived(appearanceState.prefs);
  const persisted = $derived.by(() => {
    void p;
    return isAppearancePersisted();
  });
  const undoDisabled = $derived.by(() => {
    void p;
    return !canUndo();
  });
  const redoDisabled = $derived.by(() => {
    void p;
    return !canRedo();
  });
  const searchHits = $derived(searchQuery.trim() ? searchSettings(searchQuery).slice(0, 8) : []);
  const sectionMeta = $derived(SETTINGS_SECTIONS.find((s) => s.id === activeSection) ?? SETTINGS_SECTIONS[1]!);

  function close() {
    uiState.closeAppearancePanel();
  }

  function selectSection(id: SettingsSectionId, fromKeyboard = false) {
    activeSection = id;
    if (!fromKeyboard) mobileDrillIn = true;
    searchQuery = '';
  }

  onMount(() => {
    const release = dialogEl
      ? trapFocus(dialogEl, {
          onEscape: close,
          also: () => [document.querySelector<HTMLElement>('.toast-host')],
        })
      : () => {};
    return () => {
      release();
    };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="stg-backdrop"
  onclick={(e) => { if (e.target === e.currentTarget) close(); }}
  onkeydown={(e) => { if (e.key === 'Escape') close(); }}
>
  <div
    bind:this={dialogEl}
    class={['stg-shell', mobileDrillIn && 'drill-in']}
    role="dialog"
    aria-modal="true"
    aria-labelledby="stg-title"
  >
    <header class="stg-header">
      <div class="stg-header-left">
        {#if mobileDrillIn}
          <button type="button" class="btn-text stg-back-btn" onclick={() => (mobileDrillIn = false)}>
            ← Sections
          </button>
        {/if}
        <h2 id="stg-title">Settings</h2>
      </div>
      <div class="stg-search-wrap">
        <input
          type="search"
          class="stg-search"
          aria-label="Search settings"
          placeholder="Search settings…"
          bind:value={searchQuery}
        />
        {#if searchHits.length > 0}
          <ul class="stg-search-results" role="listbox" aria-label="Matching settings">
            {#each searchHits as hit (hit.id)}
              <li>
                <button
                  type="button"
                  onclick={() => {
                    selectSection(hit.section);
                    recentlyChanged = hit.id;
                  }}
                >
                  <strong>{hit.label}</strong>
                  <span>{SETTINGS_SECTIONS.find((s) => s.id === hit.section)?.label}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
      <button type="button" class="stg-close-btn" aria-label="Close settings" onclick={close}>
        <Icon svg={ICON.close} size={18} />
      </button>
    </header>

    <div class="stg-grid">
      <div class="stg-nav-col">
        <SettingsNav {activeSection} onSelect={selectSection} />
      </div>

      <div class="stg-main-col" role="tabpanel" aria-label={sectionMeta.label}>
        <div class="stg-section-head">
          <h3>{sectionMeta.label}</h3>
          <p>{sectionMeta.description}</p>
        </div>
        <SettingsSectionView
          section={activeSection}
          {recentlyChanged}
          onMarkChanged={(id) => (recentlyChanged = id)}
        />
      </div>

      <div class="stg-preview-col">
        <SettingsPreviewStage />
      </div>
    </div>

    <footer class="stg-footer">
      <div class="stg-footer-actions">
        <button type="button" class="btn-text" disabled={undoDisabled} onclick={undo}>
          <Icon svg={ICON.undo} size={14} /> Undo
        </button>
        <button type="button" class="btn-text" disabled={redoDisabled} onclick={redo}>
          <Icon svg={ICON.redo} size={14} /> Redo
        </button>
      </div>
      <span class={['ap-status', !persisted && 'warn']} role="status" aria-live="polite">
        {persisted ? 'Saved on this device' : 'Session only — browser storage blocked'}
      </span>
    </footer>
  </div>
</div>
