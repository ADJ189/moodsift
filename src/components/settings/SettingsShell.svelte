<script lang="ts">
  import { onMount } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { getAiMode, subscribeAiMode, type AiMode } from '../../lib/ai-settings';
  import { APP_VERSION } from '../../lib/app-version';
  import { canRedo, canUndo, DEFAULT_PREFERENCES, isAppearancePersisted, redo, undo, updatePreferences, type AppearancePreferences } from '../../lib/appearance';
  import { ICON } from '../../lib/icons';
  import { isPersonalizationPaused } from '../../lib/profile';
  import { getRegionOverride } from '../../lib/region';
  import { isTelemetryEnabled, subscribeTelemetry } from '../../lib/sentry';
  import { searchSettings, SETTINGS_SCHEMA, SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settings-schema';
  import { formatSectionSummary } from '../../lib/settings-summary';
  import { showToast } from '../../lib/toast';
  import { appearanceState } from '../../state/appearance.svelte';
  import { profileState } from '../../state/profile.svelte';
  import { uiState } from '../../state/ui.svelte';
  import { workspaceState } from '../../state/workspace.svelte';
  import Icon from '../ui/Icon.svelte';
  import SettingsNav from './SettingsNav.svelte';
  import SettingsPreviewStage from './SettingsPreviewStage.svelte';
  import SettingsSectionView from './SettingsSectionView.svelte';

  let activeSection = $state<SettingsSectionId>(uiState.settingsInitial);
  let searchQuery = $state('');
  let searchActiveIdx = $state(0);
  let recentlyChanged = $state('');
  let pulseId = $state('');
  let dialogEl = $state<HTMLElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let mainColEl = $state<HTMLElement | null>(null);
  let navDirection = $state<'forward' | 'back'>('forward');
  let skipSectionTransition = $state(false);
  let drillState = $state<'index' | 'open' | 'exiting'>(uiState.settingsInitial !== 'appearance' ? 'open' : 'index');
  let drillExitTimer: number | null = null;
  let pulseTimer: number | null = null;
  let showKbdHint = $state(
    typeof window !== 'undefined' &&
      !(window.matchMedia?.('(pointer: coarse)').matches ?? false) &&
      !(window.matchMedia?.('(max-width: 860px)').matches ?? false),
  );

  function motionDisabled(): boolean {
    if (typeof document === 'undefined') return true;
    if (document.documentElement.dataset.motion === 'off') return true;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function easeSmooth(t: number): number {
    return 1 - (1 - t) ** 3;
  }

  function stageIn(node: HTMLElement) {
    node.removeAttribute('aria-hidden');
    node.removeAttribute('data-exiting');
    node.removeAttribute('inert');
    if (motionDisabled() || skipSectionTransition) return { duration: 0 };
    const dir = navDirection === 'forward' ? 1 : -1;
    return {
      duration: 220,
      easing: easeSmooth,
      css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * 12 * dir}px);`,
    };
  }

  function stageOut(node: HTMLElement) {
    if (motionDisabled() || skipSectionTransition) return { duration: 0 };
    // Mark outgoing panel inert/hidden synchronously so screen readers, keyboard
    // tabbing, and role queries only see the incoming section during crossfade.
    node.setAttribute('aria-hidden', 'true');
    node.setAttribute('data-exiting', 'true');
    node.setAttribute('inert', '');
    const dir = navDirection === 'forward' ? -1 : 1;
    return {
      duration: 220,
      easing: easeSmooth,
      css: (t: number) =>
        `position: absolute; inset: 0 0 auto 0; width: 100%; pointer-events: none; opacity: ${t}; transform: translateY(${(1 - t) * 12 * dir}px);`,
    };
  }

  function openMobileDrill() {
    if (drillExitTimer !== null) {
      window.clearTimeout(drillExitTimer);
      drillExitTimer = null;
    }
    drillState = 'open';
  }

  function closeMobileDrill() {
    if (drillExitTimer !== null) {
      window.clearTimeout(drillExitTimer);
      drillExitTimer = null;
    }
    const narrow = typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches;
    if (!narrow || motionDisabled()) {
      drillState = 'index';
      return;
    }
    drillState = 'exiting';
    drillExitTimer = window.setTimeout(() => {
      drillState = 'index';
      drillExitTimer = null;
    }, 200);
  }

  let aiModeState = $state<AiMode>(getAiMode());
  let telemetryState = $state(isTelemetryEnabled());
  const p = $derived(appearanceState.prefs);
  const sectionSummaries = $derived.by(() => {
    const input = {
      mode: p.mode,
      palette: p.palette,
      surfaceStyle: p.surfaceStyle,
      navLayout: p.navLayout,
      density: p.density,
      textScale: p.textScale,
      motion: p.motion,
      contrast: p.contrast,
      engineVersion: p.engineVersion,
      region: getRegionOverride(),
      familySafe: workspaceState.familySafeOnly,
      explorationCount: workspaceState.explorationCount,
      aiMode: aiModeState,
      telemetryEnabled: telemetryState,
      ratedCount: profileState.stats.ratedCount,
      memoryPaused: isPersonalizationPaused(),
      appVersion: APP_VERSION,
    };
    return Object.fromEntries(
      SETTINGS_SECTIONS.map((s) => [s.id, formatSectionSummary(s.id, input)])
    ) as Record<SettingsSectionId, string>;
  });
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
  const hasPrefReset = $derived(SETTINGS_SCHEMA.some((s) => s.section === activeSection && s.prefKey));

  function close() {
    uiState.closeAppearancePanel();
  }

  function handleEscape() {
    if (searchQuery.trim()) {
      searchQuery = '';
      searchActiveIdx = 0;
      return;
    }
    if (drillState === 'open' && typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches) {
      closeMobileDrill();
      return;
    }
    close();
  }

  function selectSection(id: SettingsSectionId, fromKeyboard = false, opts?: { instant?: boolean }) {
    const oldIdx = SETTINGS_SECTIONS.findIndex((s) => s.id === activeSection);
    const newIdx = SETTINGS_SECTIONS.findIndex((s) => s.id === id);
    if (oldIdx !== -1 && newIdx !== -1 && oldIdx !== newIdx) {
      navDirection = newIdx > oldIdx ? 'forward' : 'back';
    }
    skipSectionTransition = Boolean(opts?.instant);
    activeSection = id;
    if (!fromKeyboard) openMobileDrill();
    searchQuery = '';
    searchActiveIdx = 0;
    if (skipSectionTransition) {
      queueMicrotask(() => {
        skipSectionTransition = false;
      });
    }
  }

  function jumpToSetting(section: SettingsSectionId, settingId: string) {
    selectSection(section, false, { instant: true });
    recentlyChanged = settingId;
    pulseId = settingId;
    if (pulseTimer !== null) window.clearTimeout(pulseTimer);
    queueMicrotask(() => {
      const target = mainColEl?.querySelector<HTMLElement>(`[data-setting-id="${CSS.escape(settingId)}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const focusable = target?.querySelector<HTMLElement>('button, input, select, [tabindex="0"]');
      focusable?.focus({ preventScroll: true });
    });
    pulseTimer = window.setTimeout(() => {
      if (pulseId === settingId) pulseId = '';
      pulseTimer = null;
    }, 1400);
  }

  function resetSectionHeader() {
    const descriptors = SETTINGS_SCHEMA.filter((s) => s.section === activeSection && s.prefKey);
    const patch: Partial<AppearancePreferences> = {};
    const before: Partial<AppearancePreferences> = {};
    for (const d of descriptors) {
      if (d.prefKey && d.prefKey in DEFAULT_PREFERENCES) {
        const key = d.prefKey as keyof AppearancePreferences;
        (before as Record<string, unknown>)[key] = p[key];
        (patch as Record<string, unknown>)[key] = DEFAULT_PREFERENCES[key];
      }
    }
    if (Object.keys(patch).length > 0) {
      updatePreferences(patch, { immediate: true });
      showToast(`${sectionMeta.label} reset to defaults — personal data untouched.`, {
        action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
      });
    }
  }

  function onDialogKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      e.stopPropagation();
      searchInputEl?.focus();
      searchInputEl?.select();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleEscape();
    }
  }

  function onSearchKeydown(e: KeyboardEvent) {
    if (searchHits.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      searchActiveIdx = (searchActiveIdx + 1) % searchHits.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      searchActiveIdx = (searchActiveIdx - 1 + searchHits.length) % searchHits.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit = searchHits[Math.min(searchActiveIdx, searchHits.length - 1)];
      if (hit) jumpToSetting(hit.section, hit.id);
    }
  }

  onMount(() => {
    const mqCoarse = window.matchMedia?.('(pointer: coarse)');
    const mqNarrow = window.matchMedia?.('(max-width: 860px)');
    const syncKbdHint = () => {
      showKbdHint = !(mqCoarse?.matches ?? false) && !(mqNarrow?.matches ?? false);
    };
    syncKbdHint();
    mqCoarse?.addEventListener('change', syncKbdHint);
    mqNarrow?.addEventListener('change', syncKbdHint);
    const unsubAi = subscribeAiMode((m) => { aiModeState = m; });
    const unsubTel = subscribeTelemetry((on) => { telemetryState = on; });
    const release = dialogEl
      ? trapFocus(dialogEl, {
          onEscape: handleEscape,
          also: () => [document.querySelector<HTMLElement>('.toast-host')],
        })
      : () => {};
    return () => {
      if (pulseTimer !== null) window.clearTimeout(pulseTimer);
      if (drillExitTimer !== null) window.clearTimeout(drillExitTimer);
      mqCoarse?.removeEventListener('change', syncKbdHint);
      mqNarrow?.removeEventListener('change', syncKbdHint);
      unsubAi();
      unsubTel();
      release();
    };
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="stg-backdrop"
  onclick={(e) => { if (e.target === e.currentTarget) close(); }}
  onkeydown={onDialogKeydown}
>
  <div
    bind:this={dialogEl}
    class={['stg-shell', drillState === 'open' && 'drill-in', drillState === 'exiting' && 'drill-exiting']}
    role="dialog"
    aria-modal="true"
    aria-labelledby="stg-title"
  >
    <header class="stg-header">
      <div class="stg-header-left">
        {#if drillState === 'open'}
          <button type="button" class="btn-text stg-back-btn" onclick={closeMobileDrill}>
            ← Sections
          </button>
        {/if}
        <h2 id="stg-title">Settings</h2>
      </div>
      <div class="stg-search-wrap">
        <span class="stg-search-icon" aria-hidden="true">
          <Icon svg={ICON.search} size={15} />
        </span>
        <input
          bind:this={searchInputEl}
          type="search"
          class="stg-search"
          aria-label="Search settings"
          placeholder={showKbdHint ? 'Search settings… (Ctrl+K)' : 'Search settings…'}
          bind:value={searchQuery}
          oninput={() => (searchActiveIdx = 0)}
          onkeydown={onSearchKeydown}
        />
        {#if searchHits.length > 0}
          <ul class="stg-search-results" role="listbox" aria-label="Matching settings">
            {#each searchHits as hit, idx (hit.id)}
              <li role="option" aria-selected={idx === searchActiveIdx ? 'true' : 'false'}>
                <button
                  type="button"
                  class={idx === searchActiveIdx ? 'active' : undefined}
                  onclick={() => jumpToSetting(hit.section, hit.id)}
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
        <SettingsNav {activeSection} summaries={sectionSummaries} onSelect={selectSection} />
      </div>

      <div bind:this={mainColEl} class="stg-main-col" role="tabpanel" aria-label={sectionMeta.label}>
        <div class="stg-stage-host">
          {#key activeSection}
            <div
              class="stg-section-stage"
              data-direction={navDirection}
              in:stageIn
              out:stageOut
              onintrostart={(e) => {
                e.currentTarget.removeAttribute('aria-hidden');
                e.currentTarget.removeAttribute('data-exiting');
                e.currentTarget.removeAttribute('inert');
              }}
              onoutrostart={(e) => {
                e.currentTarget.setAttribute('aria-hidden', 'true');
                e.currentTarget.setAttribute('data-exiting', 'true');
                e.currentTarget.setAttribute('inert', '');
              }}
            >
              <div class="stg-section-head">
                <div>
                  <h3>{sectionMeta.label}</h3>
                  <p>{sectionMeta.description}</p>
                </div>
                {#if hasPrefReset}
                  <button type="button" class="btn-text stg-head-reset" onclick={resetSectionHeader}>
                    Reset section defaults
                  </button>
                {/if}
              </div>
              <SettingsSectionView
                section={activeSection}
                {recentlyChanged}
                {pulseId}
                onMarkChanged={(id) => (recentlyChanged = id)}
              />
            </div>
          {/key}
        </div>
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
