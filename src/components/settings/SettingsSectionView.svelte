<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { AI_MODE_OPTIONS, getAiMode, setAiMode, subscribeAiMode, type AiMode } from '../../lib/ai-settings';
  import {
    EPISODE_GRAPH_OPTIONS,
    getEpisodeGraphStyle,
    setEpisodeGraphStyle,
    subscribeEpisodeGraphStyle,
    type EpisodeGraphStyle,
  } from '../../lib/episode-graph-style';
  import {
    applyStarterPreset,
    exportAppearance,
    getPreferences,
    importAppearance,
    resetAllAppearance,
    STARTER_PRESETS,
    updatePreferences,
    type AppearancePreferences,
  } from '../../lib/appearance';
  import { APP_VERSION } from '../../lib/app-version';
  import { getRegion, getRegionOverride, REGIONS, setRegion } from '../../lib/region';
  import { getLocaleOverride, setLocale, SUPPORTED_LOCALES, type SupportedLocale } from '../../lib/i18n/locale';
  import { clearSavedProviders, fetchRegionProviders, getSavedProviderIds, toggleSavedProvider, type StreamingProviderOption } from '../../lib/streaming-services';
  import { disableTelemetry, enableTelemetry, isSentryConfigured, isTelemetryEnabled, subscribeTelemetry } from '../../lib/sentry';
  import { SETTINGS_SCHEMA, type SettingDescriptor, type SettingsSectionId } from '../../lib/settings-schema';
  import { showToast } from '../../lib/toast';
  import { appearanceState } from '../../state/appearance.svelte';
  import { workspaceState } from '../../state/workspace.svelte';
  import AiDiagnosticsCard from './AiDiagnosticsCard.svelte';
  import TasteDiagnosticsCard from './TasteDiagnosticsCard.svelte';
  import TasteMemoryCard from './TasteMemoryCard.svelte';
  import OptionCard from './controls/OptionCard.svelte';
  import Segmented from './controls/Segmented.svelte';
  import Slider from './controls/Slider.svelte';
  import Swatch from './controls/Swatch.svelte';
  import Toggle from './controls/Toggle.svelte';

  let {
    section,
    recentlyChanged = '',
    pulseId = '',
    onMarkChanged,
  }: {
    section: SettingsSectionId;
    recentlyChanged?: string;
    pulseId?: string;
    onMarkChanged: (id: string) => void;
  } = $props();

  const prefs = $derived(appearanceState.prefs);
  const descriptors = $derived(SETTINGS_SCHEMA.filter((s) => s.section === section));
  let telemetryOn = $state(isTelemetryEnabled());
  const sentryConfigured = isSentryConfigured();
  let regionValue = $state(getRegionOverride() ?? '');
  let localeValue = $state(getLocaleOverride() ?? '');
  let providerOptions = $state<StreamingProviderOption[]>([]);
  let providerLoading = $state(false);
  let selectedProviderIds = $state<number[]>(getSavedProviderIds(getRegion()));

  async function loadProvidersForRegion() {
    if (providerLoading) return;
    providerLoading = true;
    try {
      const region = getRegion();
      selectedProviderIds = getSavedProviderIds(region);
      providerOptions = (await fetchRegionProviders('movie', region)).slice(0, 18);
    } finally {
      providerLoading = false;
    }
  }
  let aiMode = $state<AiMode>(getAiMode());
  let episodeGraphStyle = $state<EpisodeGraphStyle>(getEpisodeGraphStyle());
  let unsubAiMode: () => void = () => {};
  let unsubTelemetry: () => void = () => {};
  let unsubEpisodeGraph: () => void = () => {};

  onMount(() => {
    unsubAiMode = subscribeAiMode((m) => {
      aiMode = m;
    });
    unsubTelemetry = subscribeTelemetry((enabled) => {
      telemetryOn = enabled;
    });
    unsubEpisodeGraph = subscribeEpisodeGraphStyle((style) => {
      episodeGraphStyle = style;
    });
  });

  onDestroy(() => {
    unsubAiMode();
    unsubTelemetry();
    unsubEpisodeGraph();
  });

  function handleGraphCardKeydown(e: KeyboardEvent, idx: number) {
    const len = EPISODE_GRAPH_OPTIONS.length;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = EPISODE_GRAPH_OPTIONS[nextIdx];
    if (!target) return;
    episodeGraphStyle = target.id;
    setEpisodeGraphStyle(target.id);
    onMarkChanged('appearance.episodeGraph');
    const group = (e.currentTarget as HTMLElement).closest('[role="radiogroup"]');
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIdx]?.focus();
  }
  let exportText = $state('');
  let importText = $state('');
  let ioMsg = $state('');

  function setPref(key: string, val: unknown, id: string) {
    updatePreferences({ [key]: val } as Partial<AppearancePreferences>, { immediate: true });
    onMarkChanged(id);
  }

  function readPref(desc: SettingDescriptor): string | number | boolean {
    if (desc.prefKey && desc.prefKey in prefs) {
      return prefs[desc.prefKey as keyof AppearancePreferences] as string | number | boolean;
    }
    return desc.defaultValue ?? '';
  }
</script>

<div class="stg-section-content">
  {#if section === 'appearance'}
    <div class="stg-presets" aria-label="Quick looks">
      {#each STARTER_PRESETS as preset (preset.id)}
        <OptionCard
          label={preset.label}
          description={preset.blurb}
          onClick={() => {
            applyStarterPreset(preset.id);
            onMarkChanged('appearance.palette');
          }}
        />
      {/each}
    </div>
  {/if}

  {#each descriptors as desc (desc.id)}
    <div
      data-setting-id={desc.id}
      class={['stg-item-wrap', recentlyChanged === desc.id && 'recently-changed', pulseId === desc.id && 'pulse-arrive']}
    >
      {#if desc.id === 'appearance.palette'}
        <div class="stg-row stg-row-stack">
          <div class="stg-row-meta">
            <span class="stg-label">{desc.label}</span>
            {#if desc.description}<p class="stg-desc">{desc.description}</p>{/if}
          </div>
          <Swatch
            value={prefs.palette}
            onChange={(pal) => setPref('palette', pal, desc.id)}
          />
        </div>
      {:else if desc.id === 'appearance.episodeGraph'}
        <div class="stg-row stg-row-stack">
          <div class="stg-row-meta">
            <span class="stg-label">{desc.label}</span>
            {#if desc.description}<p class="stg-desc">{desc.description}</p>{/if}
          </div>
          <div class="stg-graph-cards" role="radiogroup" aria-label={desc.label}>
            {#each EPISODE_GRAPH_OPTIONS as opt, idx (opt.id)}
              <button
                type="button"
                role="radio"
                class={['stg-option-card', 'stg-graph-card', episodeGraphStyle === opt.id && 'active']}
                aria-checked={episodeGraphStyle === opt.id ? 'true' : 'false'}
                tabindex={episodeGraphStyle === opt.id ? 0 : -1}
                onclick={() => {
                  episodeGraphStyle = opt.id;
                  setEpisodeGraphStyle(opt.id);
                  onMarkChanged(desc.id);
                }}
                onkeydown={(ev) => handleGraphCardKeydown(ev, idx)}
              >
                <svg class="stg-graph-swatch" viewBox="0 0 72 28" aria-hidden="true">
                  {#if opt.id === 'smooth'}
                    <path d="M 4 22 C 16 20, 20 6, 36 12 C 50 17, 56 8, 68 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                    <circle cx="4" cy="22" r="2.2" fill="currentColor" />
                    <circle cx="36" cy="12" r="2.2" fill="currentColor" />
                    <circle cx="68" cy="6" r="2.2" fill="currentColor" />
                  {:else if opt.id === 'range'}
                    <rect x="8" y="8" width="6" height="16" rx="2" fill="currentColor" opacity="0.35" />
                    <circle cx="11" cy="17" r="3" fill="currentColor" />
                    <rect x="33" y="4" width="6" height="18" rx="2" fill="currentColor" opacity="0.35" />
                    <circle cx="36" cy="11" r="3" fill="currentColor" />
                    <rect x="58" y="6" width="6" height="16" rx="2" fill="currentColor" opacity="0.35" />
                    <circle cx="61" cy="13" r="3" fill="currentColor" />
                  {:else}
                    <path d="M 4 21 L 24 9 L 44 16 L 68 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                    <circle cx="4" cy="21" r="2.2" fill="currentColor" />
                    <circle cx="24" cy="9" r="2.2" fill="currentColor" />
                    <circle cx="44" cy="16" r="2.2" fill="currentColor" />
                    <circle cx="68" cy="6" r="2.2" fill="currentColor" />
                  {/if}
                </svg>
                <span class="stg-graph-card-label">{opt.label}</span>
                <span class="stg-graph-card-desc">{opt.description}</span>
              </button>
            {/each}
          </div>
        </div>
      {:else if desc.id === 'privacy.diagnostics'}
        <Toggle
          id={desc.id}
          label={desc.label}
          description={`${desc.description ?? ''} ${sentryConfigured ? 'Configured in this build.' : 'Inactive in this build (no DSN set).'}`}
          checked={telemetryOn}
          onChange={(next) => {
            telemetryOn = next;
            if (next) enableTelemetry();
            else disableTelemetry();
            onMarkChanged(desc.id);
            showToast(next ? 'Anonymous crash reporting enabled.' : 'Anonymous crash reporting turned off immediately.');
          }}
        />
      {:else if desc.id === 'discovery.familySafe'}
        <Toggle
          id={desc.id}
          label={desc.label}
          description={desc.description}
          checked={workspaceState.familySafeOnly}
          onChange={(next) => {
            workspaceState.setFamilySafeOnly(next);
            onMarkChanged(desc.id);
          }}
        />
      {:else if desc.id === 'discovery.region'}
        <div class="stg-row">
          <div class="stg-row-meta">
            <label for={desc.id} class="stg-label">{desc.label}</label>
            {#if desc.description}<p class="stg-desc">{desc.description}</p>{/if}
          </div>
          <select
            id={desc.id}
            class="facet-select"
            bind:value={regionValue}
            onchange={() => {
              setRegion(regionValue || null);
              selectedProviderIds = getSavedProviderIds(getRegion());
              providerOptions = [];
              onMarkChanged(desc.id);
            }}
          >
            <option value="">Auto-detect</option>
            {#each REGIONS as r (r.code)}
              <option value={r.code}>{r.name}</option>
            {/each}
          </select>
        </div>
      {:else if desc.id === 'discovery.locale'}
        <div class="stg-row">
          <div class="stg-row-meta">
            <label for={desc.id} class="stg-label">{desc.label}</label>
            {#if desc.description}<p class="stg-desc">{desc.description}</p>{/if}
          </div>
          <select
            id={desc.id}
            class="facet-select"
            bind:value={localeValue}
            onchange={() => {
              setLocale(localeValue ? (localeValue as SupportedLocale) : null);
              onMarkChanged(desc.id);
            }}
          >
            <option value="">Auto-detect</option>
            {#each SUPPORTED_LOCALES as loc (loc.code)}
              <option value={loc.code}>{loc.nativeLabel} ({loc.label})</option>
            {/each}
          </select>
        </div>
      {:else if desc.id === 'discovery.streamingServices'}
        <div class="stg-row">
          <div class="stg-row-meta">
            <span class="stg-label">{desc.label}</span>
            {#if desc.description}<p class="stg-desc">{desc.description} ({selectedProviderIds.length} selected for {getRegion()})</p>{/if}
          </div>
          <div class="chip-row">
            <button type="button" class="btn btn-ghost" onclick={() => void loadProvidersForRegion()}>
              {providerLoading ? 'Loading…' : providerOptions.length > 0 ? 'Refresh list' : 'Choose services'}
            </button>
            {#if selectedProviderIds.length > 0}
              <button
                type="button"
                class="btn btn-ghost"
                onclick={() => {
                  clearSavedProviders(getRegion());
                  selectedProviderIds = [];
                  onMarkChanged(desc.id);
                }}
              >
                Clear
              </button>
            {/if}
          </div>
        </div>
        {#if providerOptions.length > 0}
          <div class="chip-row" role="group" aria-label="Streaming providers">
            {#each providerOptions as prov (prov.providerId)}
              <button
                type="button"
                class={['chip chip-btn', selectedProviderIds.includes(prov.providerId) && 'active']}
                aria-pressed={selectedProviderIds.includes(prov.providerId) ? 'true' : 'false'}
                onclick={() => {
                  selectedProviderIds = toggleSavedProvider(getRegion(), prov.providerId);
                  onMarkChanged(desc.id);
                }}
              >
                {prov.name}
              </button>
            {/each}
          </div>
        {/if}
      {:else if desc.id === 'ai.mode'}
        <Segmented
          label={desc.label}
          description={desc.description}
          value={aiMode}
          options={AI_MODE_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label }))}
          onChange={(next) => {
            const mode = next as AiMode;
            aiMode = mode;
            setAiMode(mode);
            onMarkChanged(desc.id);
          }}
        />
      {:else if desc.type === 'toggle' && desc.prefKey}
        <Toggle
          id={desc.id}
          label={desc.label}
          description={desc.description}
          checked={Boolean(readPref(desc))}
          onChange={(next) => setPref(desc.prefKey!, next, desc.id)}
        />
      {:else if desc.type === 'segmented' && desc.prefKey && desc.options}
        <Segmented
          label={desc.label}
          description={desc.description}
          value={readPref(desc) as string | number}
          options={desc.options}
          onChange={(next) => setPref(desc.prefKey!, next, desc.id)}
        />
      {:else if desc.type === 'select' && desc.prefKey && desc.options}
        <div class="stg-row">
          <div class="stg-row-meta">
            <label for={desc.id} class="stg-label">{desc.label}</label>
            {#if desc.description}<p class="stg-desc">{desc.description}</p>{/if}
          </div>
          <select
            id={desc.id}
            class="facet-select"
            value={String(readPref(desc))}
            onchange={(e) => setPref(desc.prefKey!, (e.currentTarget as HTMLSelectElement).value, desc.id)}
          >
            {#each desc.options as opt (opt.value)}
              <option value={String(opt.value)}>{opt.label}</option>
            {/each}
          </select>
        </div>
      {:else if desc.id === 'discovery.exploration'}
        <Slider
          id={desc.id}
          label={desc.label}
          description="Labelled stretch picks blended deterministically into each 24-title batch."
          value={workspaceState.explorationCount}
          min={desc.min ?? 0}
          max={desc.max ?? 6}
          step={desc.step ?? 1}
          onChange={(next) => {
            workspaceState.setExplorationCount(next);
            onMarkChanged(desc.id);
          }}
        />
      {/if}
    </div>
  {/each}

  {#if section === 'profile-taste'}
    <TasteMemoryCard />
    <TasteDiagnosticsCard />
  {/if}

  {#if section === 'ai-performance'}
    <AiDiagnosticsCard />
  {/if}

  {#if section === 'about-advanced'}
    <div class="stg-io-box">
      <p class="stg-desc">Moodsift v{APP_VERSION} — local-first recommendation engine.</p>
      <p class="stg-desc" data-tmdb-attribution="">
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </p>
      <div class="stg-io-actions">
        <button
          type="button"
          class="btn btn-ghost"
          onclick={() => {
            exportText = exportAppearance();
            ioMsg = 'Appearance JSON exported below.';
          }}
        >
          Export appearance
        </button>
        <button
          type="button"
          class="btn-text-danger"
          onclick={() => {
            const before = { ...getPreferences() };
            resetAllAppearance();
            showToast('Appearance reset — ratings, watchlist, AI mode, and telemetry untouched.', {
              action: { label: 'Undo', run: () => updatePreferences(before, { immediate: true }) },
            });
          }}
        >
          Reset all appearance
        </button>
      </div>
      {#if exportText}
        <textarea class="ap-textarea" readonly rows="4" aria-label="Exported appearance JSON" value={exportText}></textarea>
      {/if}
      <textarea
        class="ap-textarea"
        rows="3"
        aria-label="Paste appearance JSON to import"
        placeholder="Paste exported appearance JSON to import"
        bind:value={importText}
      ></textarea>
      <button
        type="button"
        class="btn btn-ghost"
        onclick={() => {
          const r = importAppearance(importText);
          ioMsg = r.ok ? 'Appearance imported.' : r.error;
          if (r.ok) importText = '';
        }}
      >
        Import appearance
      </button>
      {#if ioMsg}<p class="stg-desc" role="status">{ioMsg}</p>{/if}
    </div>
  {/if}
</div>
