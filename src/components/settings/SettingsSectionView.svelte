<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { AI_MODE_OPTIONS, getAiMode, setAiMode, subscribeAiMode, type AiMode } from '../../lib/ai-settings';
  import {
    applyStarterPreset,
    DEFAULT_PREFERENCES,
    exportAppearance,
    getPreferences,
    importAppearance,
    resetAllAppearance,
    STARTER_PRESETS,
    updatePreferences,
    type AppearancePreferences,
  } from '../../lib/appearance';
  import { APP_VERSION } from '../../lib/app-version';
  import { getRegionOverride, REGIONS, setRegion } from '../../lib/region';
  import { disableTelemetry, enableTelemetry, isSentryConfigured, isTelemetryEnabled } from '../../lib/sentry';
  import { SETTINGS_SCHEMA, type SettingDescriptor, type SettingsSectionId } from '../../lib/settings-schema';
  import { showToast } from '../../lib/toast';
  import { appearanceState } from '../../state/appearance.svelte';
  import AiDiagnosticsCard from './AiDiagnosticsCard.svelte';
  import TasteMemoryCard from './TasteMemoryCard.svelte';
  import OptionCard from './controls/OptionCard.svelte';
  import Segmented from './controls/Segmented.svelte';
  import Slider from './controls/Slider.svelte';
  import Swatch from './controls/Swatch.svelte';
  import Toggle from './controls/Toggle.svelte';

  let {
    section,
    recentlyChanged = '',
    onMarkChanged,
  }: {
    section: SettingsSectionId;
    recentlyChanged?: string;
    onMarkChanged: (id: string) => void;
  } = $props();

  const prefs = $derived(appearanceState.prefs);
  const descriptors = $derived(SETTINGS_SCHEMA.filter((s) => s.section === section));
  let telemetryOn = $state(isTelemetryEnabled());
  let regionValue = $state(getRegionOverride() ?? '');
  let aiMode = $state<AiMode>(getAiMode());
  let unsubAiMode: () => void = () => {};

  onMount(() => {
    unsubAiMode = subscribeAiMode((m) => {
      aiMode = m;
    });
  });

  onDestroy(() => {
    unsubAiMode();
  });
  let exportText = $state('');
  let importText = $state('');
  let ioMsg = $state('');
  let explorationCount = $state(2);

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

  function resetThisSection() {
    const patch: Partial<AppearancePreferences> = {};
    for (const d of descriptors) {
      if (d.prefKey && d.prefKey in DEFAULT_PREFERENCES) {
        (patch as Record<string, unknown>)[d.prefKey] =
          DEFAULT_PREFERENCES[d.prefKey as keyof AppearancePreferences];
      }
    }
    if (Object.keys(patch).length > 0) {
      updatePreferences(patch, { immediate: true });
      showToast('Section reset to defaults — ratings and watchlist untouched.');
    }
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
    <div class={['stg-item-wrap', recentlyChanged === desc.id && 'recently-changed']}>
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
      {:else if desc.id === 'privacy.diagnostics'}
        <Toggle
          id={desc.id}
          label={desc.label}
          description={`${desc.description ?? ''} ${isSentryConfigured() ? 'Configured in this build.' : 'Inactive in this build (no DSN set).'}`}
          checked={telemetryOn}
          onChange={(next) => {
            telemetryOn = next;
            if (next) enableTelemetry();
            else disableTelemetry();
            onMarkChanged(desc.id);
            showToast(next ? 'Anonymous crash reporting enabled.' : 'Anonymous crash reporting turned off immediately.');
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
              onMarkChanged(desc.id);
            }}
          >
            <option value="">Auto-detect</option>
            {#each REGIONS as r (r.code)}
              <option value={r.code}>{r.name}</option>
            {/each}
          </select>
        </div>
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
          value={explorationCount}
          min={desc.min ?? 0}
          max={desc.max ?? 6}
          step={desc.step ?? 1}
          onChange={(next) => {
            explorationCount = next;
            onMarkChanged(desc.id);
          }}
        />
      {/if}
    </div>
  {/each}

  {#if section === 'profile-taste'}
    <TasteMemoryCard />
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

  {#if descriptors.some((d) => d.prefKey)}
    <div class="stg-section-foot">
      <button type="button" class="btn-text" onclick={resetThisSection}>Reset section defaults</button>
    </div>
  {/if}
</div>
