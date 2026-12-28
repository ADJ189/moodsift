<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { AI_MODE_OPTIONS, getAiMode, isAiModePersisted, setAiMode, subscribeAiMode } from '../../lib/ai-settings';
  import { MODELS } from '../../lib/ai-policy';
  import {
    accentForeground,
    applyLook,
    applyStarterPreset,
    applyVibe,
    canRedo,
    canUndo,
    contrastRatio,
    DEFAULT_PREFERENCES,
    deleteLook,
    exportAppearance,
    getPreferences,
    hasBaselineDifference,
    importAppearance,
    isAppearancePersisted,
    isCoarsePointer,
    isPeeking,
    isValidHex,
    listLooks,
    markAppearanceBaseline,
    matchingStarterPreset,
    MAX_LOOKS,
    PALETTES,
    peekBaseline,
    randomizePalette,
    redo,
    resetAllAppearance,
    resetSection,
    restoreBaseline,
    saveLook,
    STARTER_PRESETS,
    systemRequestsReducedMotion,
    undo,
    updatePreferences,
    VIBES,
    type AppearancePreferences,
  } from '../../lib/appearance';
  import {
    BROWSER_PROFILE_IDS,
    BROWSER_PROFILES,
    detectBrowserProfileId,
    type BrowserProfileSetting,
  } from '../../lib/browser-profile';
  import { ensureFontLoaded, FONT_PRESETS } from '../../lib/fonts';
  import { ICON } from '../../lib/icons';
  import { disableTelemetry, enableTelemetry, isSentryConfigured, isTelemetryEnabled } from '../../lib/sentry';
  import { searchSettings } from '../../lib/settings-schema';
  import { showToast } from '../../lib/toast';
  import { appearanceState } from '../../state/appearance.svelte';
  import { uiState, type SettingsSection } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';
  import AiDiagnosticsCard from './AiDiagnosticsCard.svelte';
  import SettingsPreviews from './SettingsPreviews.svelte';
  import TasteMemoryCard from './TasteMemoryCard.svelte';

  const SECTIONS: { id: SettingsSection; label: string; num: string; group: string; title: string; lede: string }[] = [
    { id: 'overview', label: 'Overview', num: '01', group: 'Studio', title: 'Your viewing experience', lede: 'These choices change how Moodsift looks and feels. They never change what it recommends, and they stay on this device.' },
    { id: 'cards', label: 'Cards & layout', num: '02', group: 'Appearance', title: 'Composition desk', lede: 'Compose how each title is presented and how results are arranged. Card type and layout are chosen separately.' },
    { id: 'search', label: 'Search', num: '03', group: '', title: 'Discovery instrument', lede: 'Choose how suggestions appear as you type. Every option searches the same way \u2014 only the presentation changes.' },
    { id: 'theme', label: 'Theme', num: '04', group: '', title: 'Colour grading', lede: 'Grade the whole look: light or dark, palette, surface treatment and accent.' },
    { id: 'readability', label: 'Readability', num: '05', group: '', title: 'Viewing comfort', lede: 'Tune text, contrast and surfaces for comfortable reading. These are comfort and accessibility controls, not styles.' },
    { id: 'motion', label: 'Motion & performance', num: '06', group: '', title: 'Effects console', lede: 'From overall movement to optional decorative effects. Reduced motion and Off always win.' },
    { id: 'ai', label: 'AI engine', num: '07', group: 'Engine', title: 'Signal lab', lede: 'On-device AI only rewords the reasons behind each pick. This is a technical section: what you see here comes from real tests on this device.' },
    { id: 'memory', label: 'Taste memory', num: '08', group: 'Your data', title: 'Personal data', lede: 'Your ratings and watchlist, stored in this browser. This is personal data, separate from appearance \u2014 appearance Undo and Reset never touch it.' },
    { id: 'advanced', label: 'Advanced', num: '09', group: 'Details', title: 'Deliberate details', lede: 'Back up, share or reset appearance. Each action says exactly what it covers.' },
  ];

  const ACCENT_CHOICES = ['#a78bfa', '#38bdf8', '#34d399', '#fbbf24', '#fb7185', '#f472b6', '#e08a5c'];

  const CARD_OPTIONS: { value: AppearancePreferences['cardType']; label: string; desc: string }[] = [
    { value: 'interactive', label: 'Interactive', desc: 'Poster-first. Actions and a quick look appear on hover or focus.' },
    { value: 'poster', label: 'Poster gallery', desc: 'Artwork leads, with a title and year underneath. Great for browsing.' },
    { value: 'editorial', label: 'Editorial', desc: 'Roomier cards with a short synopsis and the main action.' },
    { value: 'compact', label: 'Compact', desc: 'Small poster, key facts only. Quick to scan.' },
  ];

  const STYLE_OPTIONS: { value: AppearancePreferences['designStyle']; label: string; desc: string }[] = [
    { value: 'cinematic', label: 'Cinematic', desc: 'Atmospheric surfaces and a gentle accent glow.' },
    { value: 'minimal', label: 'Minimal', desc: 'Flat, solid surfaces with very little decoration.' },
    { value: 'film-journal', label: 'Film journal', desc: 'Thin rules, a mat around each poster, magazine-like details.' },
    { value: 'glass', label: 'Glass', desc: 'Translucent layers. Becomes solid when transparency is reduced.' },
    { value: 'neon-noir', label: 'Neon noir', desc: 'Accent edge light on the card you hover or focus.' },
  ];

  const SEARCH_OPTIONS: { value: AppearancePreferences['searchType']; label: string; desc: string }[] = [
    { value: 'grouped', label: 'Grouped', desc: 'Movies & TV Shows and People in separate sections.' },
    { value: 'compact', label: 'Compact', desc: 'A narrow list with one line per result.' },
    { value: 'expanded', label: 'Expanded', desc: 'A wide panel with a preview of the highlighted result.' },
    { value: 'full-page', label: 'Full page', desc: 'Results open as a page, with filters.' },
  ];

  const LAYOUT_OPTIONS: { value: AppearancePreferences['resultLayout']; label: string; desc: string }[] = [
    { value: 'grid', label: 'Poster grid', desc: 'Rows of cards.' },
    { value: 'list', label: 'Compact list', desc: 'One row per title.' },
    { value: 'spotlight', label: 'Spotlight', desc: 'Larger cards with more room.' },
  ];

  const MOTION_TILES: { value: AppearancePreferences['motion']; label: string; desc: string }[] = [
    { value: 'system', label: 'System', desc: 'Follows your device. Large movement stops if it asks for less.' },
    { value: 'full', label: 'Full', desc: 'Dynamic: tilt, lift and longer transitions.' },
    { value: 'subtle', label: 'Subtle', desc: 'Shorter, gentler movement.' },
    { value: 'off', label: 'Off', desc: 'No movement. Focus and state changes stay instant.' },
  ];

  markAppearanceBaseline();

  let currentSection = $state<SettingsSection>(uiState.settingsInitial);
  let closing = $state(false);
  let fontsPrimed = false;
  let aiTick = $state(0);

  let lookName = $state('');
  let lookMsg = $state('');
  let lookError = $state(false);

  let hexDraft = $state('');
  let settingsQuery = $state('');
  let telemetryOn = $state(isTelemetryEnabled());

  const SETTING_TO_TAB: Record<string, SettingsSection> = {
    'profile.name': 'memory',
    'profile.memoryPaused': 'memory',
    'appearance.mode': 'theme',
    'appearance.palette': 'theme',
    'browsing.navLayout': 'advanced',
    'browsing.density': 'cards',
    'a11y.textScale': 'readability',
    'a11y.contrast': 'readability',
    'a11y.transparency': 'readability',
    'a11y.motion': 'motion',
    'ai.mode': 'ai',
    'perf.browserEngine': 'advanced',
    'privacy.diagnostics': 'advanced',
    'privacy.resetPersonal': 'memory',
    'advanced.exportAppearance': 'advanced',
  };

  const settingsMatches = $derived(
    settingsQuery.trim()
      ? searchSettings(settingsQuery)
          .filter((m) => m.id in SETTING_TO_TAB)
          .slice(0, 6)
      : []
  );
  const sentryConfigured = isSentryConfigured();
  const detectedProfileLabel = BROWSER_PROFILES[detectBrowserProfileId()].shortLabel;
  let exportJson = $state('');
  let exportVisible = $state(false);
  let importJson = $state('');
  let importOpen = $state(false);
  let ioMsg = $state('');
  let ioError = $state(false);

  let panelEl = $state<HTMLElement | null>(null);
  let bodyEl = $state<HTMLElement | null>(null);
  let tablistEl = $state<HTMLElement | null>(null);
  let looksListEl = $state<HTMLElement | null>(null);
  let lookInputEl = $state<HTMLInputElement | null>(null);
  let importBoxEl = $state<HTMLTextAreaElement | null>(null);
  let exportBoxEl = $state<HTMLTextAreaElement | null>(null);

  const p = $derived(appearanceState.prefs);
  const livePrefs = $derived.by(() => {
    void p;
    return getPreferences();
  });
  const modeLabel = $derived(appearanceState.mode);
  const sectionMeta = $derived(SECTIONS.find((x) => x.id === currentSection)!);

  const undoDisabled = $derived.by(() => {
    void p;
    return !canUndo();
  });
  const redoDisabled = $derived.by(() => {
    void p;
    return !canRedo();
  });
  const differsFromBaseline = $derived.by(() => {
    void p;
    return hasBaselineDifference();
  });
  const peeking = $derived.by(() => {
    void p;
    return isPeeking();
  });
  const persisted = $derived.by(() => {
    void p;
    return isAppearancePersisted();
  });
  const looks = $derived.by(() => {
    void p;
    return listLooks();
  });
  const matchedPreset = $derived.by(() => {
    void p;
    return matchingStarterPreset(livePrefs);
  });

  const aiMode = $derived.by(() => {
    void aiTick;
    return getAiMode();
  });
  const aiPersisted = $derived.by(() => {
    void aiTick;
    return isAiModePersisted();
  });

  const accentFeedback = $derived.by(() => {
    const acc = livePrefs.customAccent;
    if (!acc) {
      return 'Using the palette\u2019s own accent. Pick a swatch or enter a hex colour to override it.';
    }
    const fg = accentForeground(acc);
    const pageBg =
      typeof document !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--bg-0').trim()
        : '';
    const onPage = /^#[0-9a-f]{6}$/i.test(pageBg) ? contrastRatio(acc, pageBg) : 21;
    if (!fg.ok) {
      return `Heads up: this accent only reaches ${fg.ratio.toFixed(1)}:1 contrast with button text \u2014 it may be hard to read. A different shade is safer.`;
    }
    if (onPage < 3) {
      return `Heads up: this accent is very close to the page background (${onPage.toFixed(1)}:1), so selections and outlines may be hard to see. Try a stronger shade.`;
    }
    return 'Accent applied to buttons, selections and particles. Success and error colours are unchanged.';
  });

  const motionNote = $derived(
    livePrefs.motion === 'system' && systemRequestsReducedMotion()
      ? 'Your device asks for reduced motion, so large and continuous movement is off while this is System.'
      : isCoarsePointer()
        ? 'This device uses touch, so pointer effects such as tilt and glow are off automatically.'
        : ''
  );

  $effect(() => {
    hexDraft = livePrefs.customAccent ?? '';
  });

  function undoSnapshot() {
    const cur = getPreferences();
    return { ...cur, customAccent: cur.customAccent };
  }

  function updateStageScrollPadding() {
    if (!bodyEl) return;
    const stage = bodyEl.querySelector<HTMLElement>('.ap-stage-wrap');
    const padding = stage
      ? stage.getBoundingClientRect().height + parseFloat(getComputedStyle(bodyEl).paddingTop)
      : 0;
    bodyEl.style.setProperty('--ap-stage-scroll-padding', `${padding}px`);
  }

  let stageObserver: ResizeObserver | null = null;

  async function syncStageObserver() {
    await tick();
    stageObserver?.disconnect();
    updateStageScrollPadding();
    const stage = bodyEl?.querySelector<HTMLElement>('.ap-stage-wrap');
    if (stage && stageObserver) stageObserver.observe(stage, { box: 'border-box' });
  }

  function showSection(id: SettingsSection, focusTab = false) {
    currentSection = id;
    if (id === 'readability' && !fontsPrimed) {
      fontsPrimed = true;
      for (const f of FONT_PRESETS) void ensureFontLoaded(f.id);
    }
    if (bodyEl) bodyEl.scrollTop = 0;
    void syncStageObserver();
    queueMicrotask(() => {
      const tab = document.getElementById(`ap-tab-${id}`);
      tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      if (focusTab) tab?.focus({ preventScroll: true });
    });
  }

  function onTablistKeydown(e: KeyboardEvent) {
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key) || !tablistEl) return;
    e.preventDefault();
    const tabs = Array.from(tablistEl.querySelectorAll<HTMLElement>('.ap-tab'));
    const i = Math.max(0, tabs.findIndex((b) => b === document.activeElement));
    const last = SECTIONS.length - 1;
    const j =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? last
          : (i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + SECTIONS.length) %
            SECTIONS.length;
    const next = SECTIONS[j]!;
    showSection(next.id, true);
  }

  function onRadiogroupKeydown(e: KeyboardEvent) {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const group = e.currentTarget as HTMLElement;
    const items = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
    const i = items.findIndex((b) => b === document.activeElement);
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = items[(i + dir + items.length) % items.length];
    if (next) {
      next.focus();
      next.click();
    }
  }

  function applyAccent(hex: string) {
    if (!isValidHex(hex)) {
      lookMsg = '';
      return;
    }
    updatePreferences({ customAccent: hex.toLowerCase() });
  }

  function handleSaveLook() {
    const r = saveLook(lookName || 'My look');
    lookError = !r.ok;
    lookMsg = r.ok ? `Saved \u201c${r.look.name}\u201d.` : r.error;
    if (r.ok) lookName = '';
  }

  async function handleDeleteLook(id: string) {
    const prevLooks = listLooks();
    const idx = prevLooks.findIndex((l) => l.id === id);
    deleteLook(id);
    await tick();
    const nextLooks = listLooks();
    const neighbour = nextLooks[Math.min(idx, nextLooks.length - 1)];
    const target = neighbour
      ? looksListEl?.querySelector<HTMLElement>(`[data-look-id="${neighbour.id}"][data-look-action="apply"]`)
      : null;
    (target ?? lookInputEl)?.focus({ preventScroll: true });
  }

  function runSectionReset(run: () => void) {
    const before = undoSnapshot();
    run();
    showToast('Section reset to defaults', {
      action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
    });
  }

  const session = uiState.settingsSession;
  let closed = false;
  let closeTimer: number | null = null;
  let releaseFocus: () => void = () => {};

  function close() {
    if (closed) return;
    closed = true;
    peekBaseline(false);
    closing = true;
    uiState.markAppearanceClosing();
    const finish = () => {
      closeTimer = null;
      document.body.style.overflow = '';
      releaseFocus();
      releaseFocus = () => {};
      uiState.closeAppearancePanel(session);
    };
    if (
      !panelEl ||
      getComputedStyle(panelEl).animationName === 'none' ||
      document.documentElement.getAttribute('data-motion') === 'off'
    ) {
      finish();
    } else {
      closeTimer = window.setTimeout(finish, 180);
    }
  }

  let unsubAiMode: () => void = () => {};

  onMount(() => {
    stageObserver = new ResizeObserver(updateStageScrollPadding);
    if (currentSection === 'readability') {
      fontsPrimed = true;
      for (const f of FONT_PRESETS) void ensureFontLoaded(f.id);
    }
    void syncStageObserver();
    document.body.style.overflow = 'hidden';
    unsubAiMode = subscribeAiMode(() => {
      aiTick += 1;
    });

    if (panelEl) {
      const initialTab = document.getElementById(`ap-tab-${currentSection}`) ?? undefined;
      releaseFocus = trapFocus(panelEl, {
        initialFocus: initialTab,
        onEscape: close,
        also: () => [document.querySelector<HTMLElement>('.toast-host')],
      });
    }
  });

  onDestroy(() => {
    if (closeTimer !== null) window.clearTimeout(closeTimer);
    stageObserver?.disconnect();
    unsubAiMode();
    document.body.style.overflow = '';
    releaseFocus();
    releaseFocus = () => {};
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class={["ap-scrim", (closing) && "closing"]}
  onmousedown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div
    bind:this={panelEl}
    class="appearance-panel"
    role="dialog"
    aria-modal="true"
    aria-labelledby="ap-title"
  >
    <div class="ap-head">
      <div class="ap-head-text">
        <p class="ap-eyebrow">Moodsift Studio</p>
        <h2 id="ap-title">Settings</h2>
        <p class="ap-tagline">Shape the way you discover films.</p>
        <p class="ap-sub">Currently {modeLabel} · changes apply instantly</p>
      </div>
      <button
        class="modal-close ap-close"
        type="button"
        aria-label="Close settings"
        onclick={close}
      >
        <Icon svg={ICON.close} size={18} />
      </button>
    </div>

    <div class="ap-layout">
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div
        bind:this={tablistEl}
        class="ap-tabs"
        role="tablist"
        aria-label="Settings sections"
        onkeydown={onTablistKeydown}
      >
        {#each SECTIONS as t (t.id)}
          {#if t.group}
            <span class="ap-tab-group" aria-hidden="true">{t.group}</span>
          {/if}
          <button
            class={["ap-tab", (currentSection === t.id) && "active"]}
            type="button"
            role="tab"
            id={`ap-tab-${t.id}`}
            aria-controls="ap-body"
            aria-selected={currentSection === t.id ? 'true' : 'false'}
            aria-current={currentSection === t.id ? 'page' : undefined}
            tabindex={currentSection === t.id ? 0 : -1}
            onclick={() => showSection(t.id)}
          >
            <span class="ap-tab-num" aria-hidden="true">{t.num}</span>
            <span class="ap-tab-label">{t.label}</span>
          </button>
        {/each}
      </div>

      <div class="ap-main">
        <div
          class="ap-studio"
          style={currentSection === 'ai' || currentSection === 'memory' ? 'display:none' : 'display:flex'}
        >
          <button
            class="btn btn-ghost toolbar-btn"
            type="button"
            aria-pressed={peeking ? 'true' : 'false'}
            disabled={!differsFromBaseline && !peeking}
            onclick={() => peekBaseline(!isPeeking())}
          >
            {peeking ? 'Showing before \u2014 tap to return' : 'Compare with before'}
          </button>
          <button
            class="btn-text"
            type="button"
            disabled={!differsFromBaseline}
            onclick={() => restoreBaseline()}
          >
            Restore previous
          </button>
          <span class="ap-msg" data-peek-note="" role="status">
            {peeking ? 'Preview only \u2014 your changes are kept.' : ''}
          </span>
          <input
            class="ap-search-input"
            type="search"
            bind:value={settingsQuery}
            placeholder="Search settings…"
            aria-label="Search settings"
            autocomplete="off"
            spellcheck={false}
          />
        </div>

        {#if settingsQuery.trim()}
          <div class="ap-search-results" role="region" aria-label="Matching settings">
            {#if settingsMatches.length > 0}
              {#each settingsMatches as match (match.id)}
                <button
                  type="button"
                  class="chip chip-btn"
                  onclick={() => {
                    const target = SETTING_TO_TAB[match.id];
                    if (target) showSection(target, true);
                    settingsQuery = '';
                  }}
                >
                  {match.label} →
                </button>
              {/each}
            {:else}
              <p class="setting-hint" role="status">No settings found.</p>
            {/if}
          </div>
        {/if}

        <div
          bind:this={bodyEl}
          class="ap-body"
          id="ap-body"
          role="tabpanel"
          aria-labelledby={`ap-tab-${currentSection}`}
        >
          <div class="ap-pane" data-pane={currentSection}>
            <header class="ap-pane-head">
              <span class="ap-pane-num" aria-hidden="true">{sectionMeta.num}</span>
              <div class="ap-pane-text">
                <p class="ap-pane-kicker">{sectionMeta.label}</p>
                <h3 class="ap-pane-title">{sectionMeta.title}</h3>
                <p class="ap-pane-lede">{sectionMeta.lede}</p>
              </div>
            </header>

            {#if currentSection === 'overview'}
              <div class="ap-section">
                <div class="ap-stage-row">
                  <SettingsPreviews kind="stage-cards" />
                  <SettingsPreviews kind="stage-search" />
                </div>

                <section class="ap-block">
                  <h4 class="ap-block-title">Your current setup</h4>
                  <p class="setting-hint">
                    Every change saves automatically and can be undone. Use Undo and Redo below, Compare with before, or Restore previous.
                  </p>
                  <div class="ap-summaries">
                    <button class="ap-summary" type="button" onclick={() => showSection('cards', true)}>
                      <span class="ap-summary-name">Card type</span>
                      <span class="ap-summary-value">
                        {CARD_OPTIONS.find((o) => o.value === livePrefs.cardType)?.label ?? livePrefs.cardType}
                      </span>
                      <span class="ap-summary-go" aria-hidden="true">Change →</span>
                    </button>
                    <button class="ap-summary" type="button" onclick={() => showSection('theme', true)}>
                      <span class="ap-summary-name">Design style</span>
                      <span class="ap-summary-value">
                        {STYLE_OPTIONS.find((o) => o.value === livePrefs.designStyle)?.label ?? livePrefs.designStyle}
                      </span>
                      <span class="ap-summary-go" aria-hidden="true">Change →</span>
                    </button>
                    <button class="ap-summary" type="button" onclick={() => showSection('search', true)}>
                      <span class="ap-summary-name">Search type</span>
                      <span class="ap-summary-value">
                        {SEARCH_OPTIONS.find((o) => o.value === livePrefs.searchType)?.label ?? livePrefs.searchType}
                      </span>
                      <span class="ap-summary-go" aria-hidden="true">Change →</span>
                    </button>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Starter presets</h4>
                  <p class="setting-hint">
                    A shortcut that sets ordinary options — you can change any of them afterwards. Text size, contrast and your motion setting are never lowered.
                  </p>
                  <div class="ap-tiles" style="--cols:2">
                    {#each STARTER_PRESETS as preset (preset.id)}
                      {const active = $derived(preset.id === matchedPreset)}
                      <button
                        class={["ap-tile ap-preset", (active) && "active"]}
                        type="button"
                        aria-current={active ? 'true' : undefined}
                        onclick={() => {
                          const before = undoSnapshot();
                          applyStarterPreset(preset.id);
                          showToast(`${preset.label} preset applied`, {
                            action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
                          });
                        }}
                      >
                        <span class="ap-tile-preview" aria-hidden="true">
                          <SettingsPreviews kind="preset" presetPatch={preset.patch} />
                        </span>
                        <span class="ap-tile-name">
                          {preset.id === 'cinematic' ? 'Cinematic (recommended)' : preset.label}
                        </span>
                        <span class="ap-tile-desc">{preset.blurb}</span>
                      </button>
                    {/each}
                  </div>
                </section>
              </div>
            {:else if currentSection === 'cards'}
              <div class="ap-section">
                <div class="ap-stage-wrap">
                  <SettingsPreviews kind="stage-cards" />
                </div>

                <section class="ap-block">
                  <h4 class="ap-block-title">Card and arrangement</h4>
                  <div class="setting">
                    <div class="setting-label">Card type</div>
                    <p class="setting-hint">
                      What is inside each title card. This is separate from how the cards are arranged, below.
                    </p>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="ap-tiles"
                      role="radiogroup"
                      aria-label="Card type"
                      style="--cols:2"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each CARD_OPTIONS as opt (opt.value)}
                        {const on = $derived(livePrefs.cardType === opt.value)}
                        <button
                          class={["ap-tile", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          onclick={() => updatePreferences({ cardType: opt.value })}
                        >
                          <span class="ap-tile-preview" aria-hidden="true">
                            <SettingsPreviews kind="card" cardType={opt.value} />
                          </span>
                          <span class="ap-tile-name">{opt.label}</span>
                          <span class="ap-tile-desc">{opt.desc}</span>
                        </button>
                      {/each}
                    </div>
                  </div>

                  <div class="setting">
                    <div class="setting-label">Results layout</div>
                    <p class="setting-hint">
                      How the cards are arranged. Every layout keeps details, watchlist, compare and rating within reach. The top pick always gets its featured card.
                    </p>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="ap-tiles"
                      role="radiogroup"
                      aria-label="Results layout"
                      style="--cols:3"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each LAYOUT_OPTIONS as opt (opt.value)}
                        {const on = $derived(livePrefs.resultLayout === opt.value)}
                        <button
                          class={["ap-tile", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          onclick={() => updatePreferences({ resultLayout: opt.value })}
                        >
                          <span class="ap-tile-preview" aria-hidden="true">
                            <SettingsPreviews kind="layout" layout={opt.value} />
                          </span>
                          <span class="ap-tile-name">{opt.label}</span>
                          <span class="ap-tile-desc">{opt.desc}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Proportions</h4>
                  <div class="setting setting-row">
                    <div class="setting-label">Poster size</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Poster size" onkeydown={onRadiogroupKeydown}>
                      {#each [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.posterSize === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ posterSize: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>

                  <div class="setting setting-row">
                    <div class="setting-label">Density</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Density" onkeydown={onRadiogroupKeydown}>
                      {#each [['comfortable', 'Comfortable'], ['compact', 'Compact']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.density === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ density: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Density changes spacing only — touch targets keep their minimum size.</p>
                  </div>

                  <div class="setting setting-row">
                    <div class="setting-label">Poster labels</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Poster labels" onkeydown={onRadiogroupKeydown}>
                      {#each [['detailed', 'Detailed'], ['essential', 'Essential']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.posterLabels === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ posterLabels: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Essential shows title, year and match on cards; the reason chips move to the detail sheet.</p>
                  </div>
                </section>

                <details class="ap-advanced">
                  <summary>More layout details</summary>
                  <div class="setting setting-row">
                    <div class="setting-label">Card corners</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Card corners" onkeydown={onRadiogroupKeydown}>
                      {#each [['sharp', 'Sharp'], ['standard', 'Standard'], ['rounded', 'Rounded']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.cardShape === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ cardShape: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Surface</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Surface" onkeydown={onRadiogroupKeydown}>
                      {#each [['solid', 'Solid'], ['glass', 'Soft glass']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.surfaceStyle === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ surfaceStyle: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Soft glass adds a gentle blur to floating surfaces; it is turned off by Reduced transparency.</p>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Content width</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Content width" onkeydown={onRadiogroupKeydown}>
                      {#each [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['wide', 'Wide']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.contentWidth === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ contentWidth: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Shadows</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Shadows" onkeydown={onRadiogroupKeydown}>
                      {#each [['minimal', 'Minimal'], ['standard', 'Standard'], ['expressive', 'Expressive']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.shadows === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ shadows: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Decorative grain</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Decorative grain" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['subtle', 'Subtle']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.grain === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ grain: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">A static texture on the landing page only — never an animated filter.</p>
                  </div>
                </details>

                <button class="btn-text" type="button" onclick={() => runSectionReset(() => resetSection('layout'))}>
                  Reset this section
                </button>
              </div>
            {:else if currentSection === 'search'}
              <div class="ap-section">
                <div class="ap-stage-wrap">
                  <SettingsPreviews kind="stage-search" />
                </div>
                <div class="setting">
                  <div class="setting-label">Search type</div>
                  <p class="setting-hint">
                    Every option searches the same titles and people the same way. This only changes how the results are presented — never the search scope or ranking.
                  </p>
                  <!-- svelte-ignore a11y_interactive_supports_focus -->
                  <div
                    class="ap-tiles"
                    role="radiogroup"
                    aria-label="Search type"
                    style="--cols:2"
                    onkeydown={onRadiogroupKeydown}
                  >
                    {#each SEARCH_OPTIONS as opt (opt.value)}
                      {const on = $derived(livePrefs.searchType === opt.value)}
                      <button
                        class={["ap-tile", (on) && "active"]}
                        type="button"
                        role="radio"
                        aria-checked={on ? 'true' : 'false'}
                        tabindex={on ? 0 : -1}
                        onclick={() => updatePreferences({ searchType: opt.value })}
                      >
                        <span class="ap-tile-preview" aria-hidden="true">
                          <SettingsPreviews kind="search" searchType={opt.value} />
                        </span>
                        <span class="ap-tile-name">{opt.label}</span>
                        <span class="ap-tile-desc">{opt.desc}</span>
                      </button>
                    {/each}
                  </div>
                </div>
                <button class="btn-text" type="button" onclick={() => runSectionReset(() => resetSection('search'))}>
                  Reset this section
                </button>
              </div>
            {:else if currentSection === 'theme'}
              <div class="ap-section">
                <div class="ap-stage-wrap">
                  <SettingsPreviews kind="stage-theme" />
                </div>

                <section class="ap-block">
                  <h4 class="ap-block-title">Mode and palette</h4>
                  <div class="setting setting-row">
                    <div class="setting-label">Appearance</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Appearance" onkeydown={onRadiogroupKeydown}>
                      {#each [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.mode === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ mode: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">System follows your device until you pick Light or Dark.</p>
                  </div>

                  <div class="setting">
                    <div class="setting-label">Palette</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="palette-grid"
                      role="radiogroup"
                      aria-label="Palette"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each PALETTES as pal (pal.id)}
                        {const on = $derived(livePrefs.palette === pal.id)}
                        <button
                          class={["palette-btn", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          data-palette-id={pal.id}
                          onclick={() => updatePreferences({ palette: pal.id, customAccent: undefined })}
                        >
                          <span class="palette-swatch" aria-hidden="true">
                            <i class="sw-dark" style={`--sw-bg:${pal.swatch[0]};--sw-a:${pal.swatch[1]};--sw-b:${pal.swatch[2]}`}>
                              <b class="sw-poster"></b><b class="sw-line"></b><b class="sw-pill"></b>
                            </i>
                            <i class="sw-light" style={`--sw-bg:${pal.swatch[3]};--sw-a:${pal.swatch[4]};--sw-b:${pal.swatch[5]}`}>
                              <b class="sw-poster"></b><b class="sw-line"></b><b class="sw-pill"></b>
                            </i>
                          </span>
                          <span class="palette-name">{pal.label}</span>
                          <span class="palette-mood">{pal.mood}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Surface treatment</h4>
                  <div class="setting">
                    <div class="setting-label">Design style</div>
                    <p class="setting-hint">
                      The surface treatment for cards and panels. It does not change your palette or light/dark choice, and it keeps your motion and accessibility settings.
                    </p>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="ap-tiles"
                      role="radiogroup"
                      aria-label="Design style"
                      style="--cols:3"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each STYLE_OPTIONS as opt (opt.value)}
                        {const on = $derived(livePrefs.designStyle === opt.value)}
                        <button
                          class={["ap-tile", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          onclick={() => updatePreferences({ designStyle: opt.value })}
                        >
                          <span class="ap-tile-preview" aria-hidden="true">
                            <SettingsPreviews kind="style" designStyle={opt.value} />
                          </span>
                          <span class="ap-tile-name">{opt.label}</span>
                          <span class="ap-tile-desc">{opt.desc}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Accent</h4>
                  <div class="setting">
                    <div class="setting-label">Accent colour</div>
                    <div class="accent-row">
                      {#each ACCENT_CHOICES as hex (hex)}
                        <button
                          class={["accent-dot", (livePrefs.customAccent === hex) && "active"]}
                          type="button"
                          style={`background:${hex}`}
                          aria-label={`Use accent ${hex}`}
                          onclick={() => applyAccent(hex)}
                        ></button>
                      {/each}
                    </div>
                    <p class="setting-hint" role="status">
                      {hexDraft && !isValidHex(hexDraft) && hexDraft !== (livePrefs.customAccent ?? '')
                        ? 'Use a six-digit hex colour like #a78bfa.'
                        : accentFeedback}
                    </p>
                    <details class="ap-advanced">
                      <summary>Custom accent</summary>
                      <div class="accent-row">
                        <input
                          class="color-input"
                          type="color"
                          value={livePrefs.customAccent ?? '#a78bfa'}
                          aria-label="Pick a custom accent colour"
                          oninput={(e) => applyAccent((e.currentTarget as HTMLInputElement).value)}
                        />
                        <input
                          class="hex-input"
                          type="text"
                          inputmode="text"
                          maxlength={7}
                          placeholder="#a78bfa"
                          spellcheck={false}
                          aria-label="Custom accent colour as hex, for example #a78bfa"
                          bind:value={hexDraft}
                          onchange={() => {
                            const t = hexDraft.trim();
                            applyAccent(t.startsWith('#') ? t : `#${t}`);
                          }}
                        />
                      </div>
                      <button
                        class="btn-text"
                        type="button"
                        onclick={() => updatePreferences({ customAccent: undefined })}
                      >
                        Reset accent to palette default
                      </button>
                    </details>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Shortcuts</h4>
                  <div class="setting">
                    <div class="setting-label">Choose a vibe</div>
                    <div class="vibe-row">
                      {#each VIBES as v (v.id)}
                        <button
                          class="chip chip-btn"
                          type="button"
                          title={v.blurb}
                          onclick={() => applyVibe(v.id)}
                        >
                          {v.label}
                        </button>
                      {/each}
                    </div>
                    <p class="setting-hint">
                      A shortcut that sets ordinary palette, font and motion options — nothing hidden.
                    </p>
                  </div>
                  <div class="ap-inline-actions">
                    <button
                      class="btn btn-ghost toolbar-btn"
                      type="button"
                      onclick={() => {
                        randomizePalette();
                        showToast('Tried a random look', { action: { label: 'Undo', run: undo } });
                      }}
                    >
                      <Icon svg={ICON.dice} size={15} /> Surprise me
                    </button>
                    <button
                      class="btn-text"
                      type="button"
                      onclick={() => runSectionReset(() => resetSection('themes'))}
                    >
                      Reset theme
                    </button>
                  </div>
                </section>

                <details class="ap-advanced">
                  <summary>Saved looks</summary>
                  <div class="setting">
                    <div class="setting-label">My looks (up to {MAX_LOOKS})</div>
                    <div bind:this={looksListEl} class="ap-section" style="gap:8px">
                      {#if looks.length === 0}
                        <p class="ap-msg">No saved looks yet.</p>
                      {:else}
                        {#each looks as l (l.id)}
                          <div class="look-row">
                            <button
                              class="btn-text"
                              type="button"
                              data-look-id={l.id}
                              data-look-action="apply"
                              onclick={() => applyLook(l.id)}
                            >
                              {l.name}
                            </button>
                            <button
                              class="btn-text-danger"
                              type="button"
                              data-look-id={l.id}
                              data-look-action="delete"
                              aria-label={`Delete look ${l.name}`}
                              onclick={() => void handleDeleteLook(l.id)}
                            >
                              Delete
                            </button>
                          </div>
                        {/each}
                      {/if}
                    </div>
                    <div class="look-row">
                      <input
                        bind:this={lookInputEl}
                        bind:value={lookName}
                        class="look-input"
                        type="text"
                        maxlength={24}
                        placeholder="Name this look"
                        aria-label="Name for the new look"
                        disabled={looks.length >= MAX_LOOKS}
                      />
                      <button
                        class="btn btn-ghost toolbar-btn"
                        type="button"
                        disabled={looks.length >= MAX_LOOKS}
                        onclick={handleSaveLook}
                      >
                        Save current look
                      </button>
                    </div>
                    <p class={["ap-msg", (lookError) && "error"]} role="status">{lookMsg}</p>
                  </div>
                </details>
              </div>
            {:else if currentSection === 'readability'}
              <div class="ap-section">
                <div class="ap-stage-wrap">
                  <div class="ap-specimen" aria-hidden="true">
                    <span class="sp-kicker">Type specimen</span>
                    <span class="sp-title">The Midnight Reel</span>
                    <span class="sp-meta">2019 · Movie · Thriller · ★ 7.8</span>
                    <span class="sp-body">
                      A projectionist finds a reel nobody ordered, and the whole town starts remembering a film it never saw.
                    </span>
                    <span class="sp-row">
                      <span class="sp-control">Add to watchlist</span>
                      <span class="sp-note">Supporting text sits here</span>
                    </span>
                  </div>
                </div>

                <section class="ap-block">
                  <h4 class="ap-block-title">Text</h4>
                  <p class="setting-hint">
                    The specimen above also follows Content width, which lives in Cards &amp; layout.
                  </p>
                  <div class="setting">
                    <div class="setting-label">Font pairing</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="font-grid"
                      role="radiogroup"
                      aria-label="Font pairing"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each FONT_PRESETS as f (f.id)}
                        {const on = $derived(livePrefs.fontPreset === f.id)}
                        <button
                          class={["font-btn", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          onclick={() => updatePreferences({ fontPreset: f.id })}
                        >
                          <span class="font-sample" style={`font-family:${f.display};font-weight:${f.headingWeight}`}>
                            Aa — Find your next film
                          </span>
                          <span class="font-name">{f.label}</span>
                          <span class="font-blurb" style={`font-family:${f.body}`}>{f.blurb}</span>
                        </button>
                      {/each}
                    </div>
                    <p class="setting-hint">
                      Fonts are bundled with the app and only downloaded when you preview or choose them.
                    </p>
                  </div>

                  <div class="setting setting-row">
                    <div class="setting-label">Text size</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Text size" onkeydown={onRadiogroupKeydown}>
                      {#each [[90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.textScale === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ textScale: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>

                  <div class="setting setting-row">
                    <div class="setting-label">Line spacing</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Line spacing" onkeydown={onRadiogroupKeydown}>
                      {#each [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['relaxed', 'Relaxed']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.lineSpacing === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ lineSpacing: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Contrast and surfaces</h4>
                  <p class="setting-hint">
                    Contrast, transparency and text size are functional accessibility controls — no style or preset lowers them.
                  </p>
                  <div class="setting setting-row">
                    <div class="setting-label">Contrast</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Contrast" onkeydown={onRadiogroupKeydown}>
                      {#each [['standard', 'Standard'], ['high', 'High']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.contrast === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ contrast: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Strengthens text, borders and selected states.</p>
                  </div>

                  <div class="setting setting-row">
                    <div class="setting-label">Transparency</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Transparency" onkeydown={onRadiogroupKeydown}>
                      {#each [['standard', 'Standard'], ['reduced', 'Reduced']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.transparency === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ transparency: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">
                      Reduced uses solid surfaces and removes background blur everywhere, including the Glass design style.
                    </p>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Quick comfort</h4>
                  <div class="setting">
                    <p class="setting-hint">The comfort preset changes only these settings:</p>
                    <ul class="ap-list">
                      <li>Text size 110%</li>
                      <li>High contrast</li>
                      <li>Reduced transparency</li>
                      <li>Subtle motion</li>
                      <li>Comfortable density</li>
                    </ul>
                    <button
                      class="btn btn-ghost toolbar-btn"
                      type="button"
                      onclick={() => {
                        const before = undoSnapshot();
                        updatePreferences(
                          { density: 'comfortable', textScale: 110, contrast: 'high', transparency: 'reduced', motion: 'subtle' },
                          { immediate: true }
                        );
                        showToast('Comfort preset applied', {
                          action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
                        });
                      }}
                    >
                      Apply comfort preset
                    </button>
                    <p class="setting-hint">Keyboard focus is always visible and can’t be switched off.</p>
                  </div>
                </section>

                <button
                  class="btn-text"
                  type="button"
                  onclick={() =>
                    runSectionReset(() => {
                      resetSection('typography');
                      resetSection('accessibility');
                    })}
                >
                  Reset readability
                </button>
              </div>
            {:else if currentSection === 'motion'}
              <div class="ap-section">
                <section class="ap-block">
                  <h4 class="ap-block-title">Overall movement</h4>
                  <p class="setting-hint">
                    The broadest choice. It outranks every effect below — Off always wins, and so does a device request for reduced motion.
                  </p>
                  <div class="setting">
                    <div class="setting-label">Motion profile</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div
                      class="ap-tiles ap-rows"
                      role="radiogroup"
                      aria-label="Motion profile"
                      style="--cols:1"
                      onkeydown={onRadiogroupKeydown}
                    >
                      {#each MOTION_TILES as opt (opt.value)}
                        {const on = $derived(livePrefs.motion === opt.value)}
                        <button
                          class={["ap-tile", (on) && "active"]}
                          type="button"
                          role="radio"
                          aria-checked={on ? 'true' : 'false'}
                          tabindex={on ? 0 : -1}
                          onclick={() => updatePreferences({ motion: opt.value })}
                        >
                          <span class="ap-tile-name">{opt.label}</span>
                          <span class="ap-tile-desc">{opt.desc}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                  <p class="setting-hint" role="status" style={motionNote ? undefined : 'display:none'}>
                    {motionNote}
                  </p>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Card interactions</h4>
                  <div class="setting setting-row">
                    <div class="setting-label">Hover glow</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Hover glow" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['subtle', 'Subtle'], ['strong', 'Strong']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.hoverGlow === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ hoverGlow: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">A soft highlight under the pointer on result cards. Text contrast is kept at every level.</p>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Poster tilt</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Poster tilt" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['gentle', 'Gentle']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.posterTilt === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ posterTilt: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Mouse only; always off on touch and with reduced motion.</p>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Atmosphere — optional, decorative</h4>
                  <div class="setting setting-row">
                    <div class="setting-label">Hero particles</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Hero particles" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['subtle', 'Subtle'], ['balanced', 'Balanced'], ['interactive', 'Interactive']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.particles === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ particles: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Only the landing hero has an animated background. Interactive reacts to a mouse pointer; on touch or low-power devices the effect is automatically reduced. Off is always respected.</p>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Artwork ambience</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Artwork ambience" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['subtle', 'Subtle'], ['balanced', 'Balanced']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.artworkAmbience === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ artworkAmbience: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">A soft halo around your top pick, tinted from its poster. Decoration only — it never changes text or button colours. Reduced automatically on touch and low-power devices.</p>
                  </div>
                </section>

                <section class="ap-block">
                  <h4 class="ap-block-title">Transitions</h4>
                  <p class="setting-hint">Keyboard focus and selected states are always visible — no setting here can remove them.</p>
                  <div class="setting setting-row">
                    <div class="setting-label">Transition intensity</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Transition intensity" onkeydown={onRadiogroupKeydown}>
                      {#each [['minimal', 'Minimal'], ['standard', 'Standard'], ['cinematic', 'Cinematic']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.transitionIntensity === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ transitionIntensity: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Cinematic lengthens the hero entry and the top-pick reveal; it never adds waiting before you can act.</p>
                  </div>
                </section>

                <details class="ap-advanced">
                  <summary>Advanced effects</summary>
                  <div class="setting setting-row">
                    <div class="setting-label">Particle density</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Particle density" onkeydown={onRadiogroupKeydown}>
                      {#each [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.particleDensity === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ particleDensity: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">High is capped on touch and low-power devices.</p>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Connection lines</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Connection lines" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['faint', 'Faint'], ['normal', 'Normal']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.connections === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ connections: val })}>{label}</button>
                      {/each}
                    </div>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Pointer response</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Pointer response" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['gentle', 'Gentle'], ['noticeable', 'Noticeable']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.pointerResponse === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ pointerResponse: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">Only applies with Hero particles set to Interactive and a mouse. Nothing ever requires pointer movement.</p>
                  </div>
                  <div class="setting setting-row">
                    <div class="setting-label">Click pulse</div>
                    <!-- svelte-ignore a11y_interactive_supports_focus -->
                    <div class="seg" role="radiogroup" aria-label="Click pulse" onkeydown={onRadiogroupKeydown}>
                      {#each [['off', 'Off'], ['on', 'On']] as const as [val, label] (val)}
                        {const on = $derived(livePrefs.clickPulse === val)}
                        <button class={["seg-btn", (on) && "active"]} type="button" role="radio" aria-checked={on ? 'true' : 'false'} tabindex={on ? 0 : -1} onclick={() => updatePreferences({ clickPulse: val })}>{label}</button>
                      {/each}
                    </div>
                    <p class="setting-hint">One small, soft ripple in the hero. Mouse only.</p>
                  </div>
                </details>

                <button class="btn-text" type="button" onclick={() => runSectionReset(() => resetSection('motion'))}>
                  Reset this section
                </button>
              </div>
            {:else if currentSection === 'ai'}
              <div class="ap-section ap-lab">
                <div class="setting">
                  <div class="setting-label">Engine mode</div>
                  <p class="setting-hint">
                    Optional on-device AI only rewords the reasons behind each pick into one sentence — it never chooses or reorders titles. If it is off, slow or unavailable, you keep the original reasons.
                  </p>
                  <!-- svelte-ignore a11y_interactive_supports_focus -->
                  <div
                    class="ai-mode-group"
                    role="radiogroup"
                    aria-label="AI engine priority"
                    onkeydown={onRadiogroupKeydown}
                  >
                    {#each AI_MODE_OPTIONS as o (o.id)}
                      {const on = $derived(aiMode === o.id)}
                      <button
                        class={["ai-mode-btn", (on) && "active"]}
                        type="button"
                        role="radio"
                        aria-checked={on ? 'true' : 'false'}
                        tabindex={on ? 0 : -1}
                        data-ai-mode={o.id}
                        onclick={() => {
                          setAiMode(o.id);
                          aiTick += 1;
                        }}
                      >
                        <span class="ai-mode-name">{o.label}</span>
                        <span class="ai-mode-summary">{o.summary}</span>
                      </button>
                    {/each}
                  </div>
                  <div class="ap-readout">
                    <p class="setting-hint" aria-live="polite">
                      {AI_MODE_OPTIONS.find((o) => o.id === aiMode)?.detail ?? ''}
                    </p>
                    <p class={["setting-hint", (!aiPersisted) && "warn"]}>
                      {aiPersisted
                        ? 'Saved on this device, separately from your appearance.'
                        : 'Applied for this session only \u2014 browser storage is blocked.'}
                    </p>
                  </div>
                </div>

                <AiDiagnosticsCard />

                <details class="ap-advanced">
                  <summary>Model details</summary>
                  <div class="setting">
                    <div class="setting-label">Approximate download sizes</div>
                    <ul class="ai-size-list">
                      {#each Object.values(MODELS) as m (m.family)}
                        <li>{m.label}: about {m.webgpu.approxMb} MB (WebGPU) / {m.wasm.approxMb} MB (WASM)</li>
                      {/each}
                    </ul>
                    <p class="setting-hint">
                      Model-file sizes only — not memory use, and not a speed guarantee. The first run downloads the model; your browser may keep it for next time. Your device decides which models are eligible.
                    </p>
                  </div>
                </details>

                <div class="setting">
                  <div class="setting-label">Privacy</div>
                  <p class="setting-hint">
                    The model runs in your browser. Your answers, ratings and searches are not sent to any AI service, and no cloud AI is used as a fallback. Changing this setting resets any model that is already loaded.
                  </p>
                </div>
              </div>
            {:else if currentSection === 'memory'}
              <TasteMemoryCard />
            {:else if currentSection === 'advanced'}
              <div class="ap-section">
                <div class="setting">
                  <div class="setting-label">Navigation layout</div>
                  <p class="setting-hint">
                    Choose how Moodsift sits on desktop. Top bar is the default; Sidebar and Compact dock are optional.
                  </p>
                  <div class="ap-inline-actions" role="radiogroup" aria-label="Navigation layout">
                    {#each [
                      { value: 'topbar', label: 'Top bar (default)' },
                      { value: 'sidebar', label: 'Sidebar' },
                      { value: 'dock', label: 'Compact dock' },
                    ] as opt (opt.value)}
                      <button
                        class={["btn toolbar-btn", (livePrefs.navLayout === opt.value) && "btn-primary", (livePrefs.navLayout !== opt.value) && "btn-ghost"]}
                        type="button"
                        role="radio"
                        aria-checked={livePrefs.navLayout === opt.value ? 'true' : 'false'}
                        onclick={() => updatePreferences({ navLayout: opt.value as AppearancePreferences['navLayout'] })}
                      >
                        {opt.label}
                      </button>
                    {/each}
                  </div>
                </div>

                <div class="setting">
                  <label class="setting-label" for="ap-browser-profile">Browser engine profile</label>
                  <p class="setting-hint">
                    Tunes Liquid Glass blur, scrollbars, hover guards, and worker budgets for your browser engine. Detected: {detectedProfileLabel}.
                  </p>
                  <select
                    id="ap-browser-profile"
                    class="ap-select"
                    value={livePrefs.browserEngine}
                    onchange={(e) =>
                      updatePreferences({
                        browserEngine: (e.currentTarget as HTMLSelectElement).value as BrowserProfileSetting,
                      })}
                  >
                    <option value="auto">Auto ({detectedProfileLabel})</option>
                    {#each BROWSER_PROFILE_IDS as id (id)}
                      <option value={id}>{BROWSER_PROFILES[id].label}</option>
                    {/each}
                  </select>
                </div>

                <div class="setting">
                  <div class="setting-label">Anonymous crash diagnostics</div>
                  <p class="setting-hint">
                    {#if sentryConfigured}
                      Sends scrubbed crash reports only — no IP in payload, no Session Replay, no DOM/search breadcrumbs, and never your ratings or watchlist. Takes effect immediately.
                    {:else}
                      Sentry is not configured in this build (`VITE_SENTRY_DSN` is unset), so nothing is sent. Your preference is still saved locally.
                    {/if}
                  </p>
                  <div class="ap-inline-actions">
                    <button
                      class={["btn toolbar-btn", (telemetryOn) && "btn-primary", (!telemetryOn) && "btn-ghost"]}
                      type="button"
                      aria-pressed={telemetryOn ? 'true' : 'false'}
                      onclick={() => {
                        if (telemetryOn) {
                          disableTelemetry();
                          telemetryOn = false;
                          showToast('Anonymous crash diagnostics turned off');
                        } else {
                          enableTelemetry();
                          telemetryOn = true;
                          showToast('Anonymous crash diagnostics turned on');
                        }
                      }}
                    >
                      {telemetryOn ? 'On (click to opt out)' : 'Off (click to enable)'}
                    </button>
                  </div>
                </div>

                <div class="setting">
                  <div class="setting-label">Share or back up</div>
                  <p class="setting-hint">
                    Exports only appearance settings. Your ratings, watchlist, profile and AI engine choice are never included.
                  </p>
                  <div class="ap-inline-actions">
                    <button
                      class="btn btn-ghost toolbar-btn"
                      type="button"
                      onclick={() => {
                        exportJson = exportAppearance();
                        exportVisible = true;
                        queueMicrotask(() => exportBoxEl?.select());
                        void navigator.clipboard?.writeText(exportJson).then(
                          () => {
                            ioError = false;
                            ioMsg = 'Copied to your clipboard.';
                          },
                          () => {
                            ioError = false;
                            ioMsg = 'Select the text above and copy it.';
                          }
                        );
                      }}
                    >
                      Export appearance
                    </button>
                    <button
                      class="btn btn-ghost toolbar-btn"
                      type="button"
                      aria-expanded={importOpen ? 'true' : 'false'}
                      onclick={() => {
                        importOpen = !importOpen;
                        if (importOpen) queueMicrotask(() => importBoxEl?.focus());
                      }}
                    >
                      Import from JSON…
                    </button>
                  </div>
                  <div class="ap-reveal" hidden={!exportVisible}>
                    <textarea
                      bind:this={exportBoxEl}
                      class="ap-textarea"
                      readonly
                      aria-label="Exported appearance JSON"
                      rows={4}
                      value={exportJson}
                    ></textarea>
                  </div>
                  <div class="ap-reveal" hidden={!importOpen}>
                    <textarea
                      bind:this={importBoxEl}
                      bind:value={importJson}
                      class="ap-textarea"
                      aria-label="Paste appearance JSON to import"
                      placeholder="Paste an exported appearance here"
                      rows={4}
                    ></textarea>
                    <div class="ap-inline-actions">
                      <button
                        class="btn btn-ghost toolbar-btn"
                        type="button"
                        onclick={() => {
                          const r = importAppearance(importJson);
                          ioError = !r.ok;
                          ioMsg = r.ok
                            ? 'Imported. Undo is available if you want the previous look back.'
                            : r.error;
                          if (r.ok) {
                            importJson = '';
                            importOpen = false;
                          }
                        }}
                      >
                        Import appearance
                      </button>
                    </div>
                  </div>
                  <p class={["ap-msg", (ioError) && "error"]} role="status">{ioMsg}</p>
                </div>

                <div class="setting ap-danger-zone">
                  <div class="setting-label">Reset</div>
                  <ul class="ap-scope">
                    <li>
                      <strong>Resets: </strong>
                      theme, design style, cards, search, readability and motion — every appearance option — back to its default. You can undo it.
                    </li>
                    <li>
                      <strong>Never touches: </strong>
                      your ratings, watchlist, profile, quiz answers, taste memory or AI engine choice.
                    </li>
                  </ul>
                  <button
                    class="btn-text-danger"
                    type="button"
                    disabled={JSON.stringify(livePrefs) === JSON.stringify(DEFAULT_PREFERENCES)}
                    onclick={() => {
                      const before = undoSnapshot();
                      resetAllAppearance();
                      showToast('Appearance reset \u2014 your ratings and watchlist are untouched', {
                        action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
                      });
                    }}
                  >
                    Reset all appearance
                  </button>
                </div>
              </div>
            {/if}
          </div>
        </div>
      </div>
    </div>

    <div class="ap-foot">
      <div class="ap-foot-row">
        <button class="btn-text" type="button" disabled={undoDisabled} onclick={undo}>
          <Icon svg={ICON.undo} size={14} /> Undo
        </button>
        <button class="btn-text" type="button" disabled={redoDisabled} onclick={redo}>
          <Icon svg={ICON.redo} size={14} /> Redo
        </button>
        <span class={["ap-status", (!persisted) && "warn"]} role="status" aria-live="polite">
          {persisted
            ? 'Saved on this device'
            : 'Applied for this session only \u2014 browser storage is blocked'}
        </span>
      </div>
    </div>
  </div>
</div>
