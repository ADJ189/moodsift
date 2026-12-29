<script lang="ts">
  import { ICON } from '../../lib/icons';
  import { SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settings-schema';
  import Icon from '../ui/Icon.svelte';

  let {
    activeSection,
    summaries,
    onSelect,
  }: {
    activeSection: SettingsSectionId;
    summaries: Record<SettingsSectionId, string>;
    onSelect: (id: SettingsSectionId, fromKeyboard?: boolean) => void;
  } = $props();

  let tablistEl = $state<HTMLElement | null>(null);
  let pillTop = $state(0);
  let pillHeight = $state(60);
  let pillReady = $state(false);

  $effect(() => {
    const current = activeSection;
    void current;
    const list = tablistEl;
    if (!list) return;
    const activeBtn = list.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (!activeBtn) return;
    pillTop = activeBtn.offsetTop;
    pillHeight = activeBtn.offsetHeight || 60;
    pillReady = true;
  });

  function onKeydown(e: KeyboardEvent, idx: number) {
    const len = SETTINGS_SECTIONS.length;
    let nextIdx = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = SETTINGS_SECTIONS[nextIdx];
    if (!target) return;
    onSelect(target.id, true);
    const tabs = tablistEl?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[nextIdx]?.focus();
  }
</script>

<nav class="stg-nav-wrap" aria-label="Settings sections">
  <div bind:this={tablistEl} role="tablist" aria-label="Settings sections" aria-orientation="vertical" class="stg-nav">
    {#if pillReady}
      <span
        class="stg-nav-indicator"
        aria-hidden="true"
        style={`transform: translateY(${pillTop}px); height: ${pillHeight}px;`}
      ></span>
    {/if}
    {#each SETTINGS_SECTIONS as sec, i (sec.id)}
      <button
        type="button"
        role="tab"
        aria-label={sec.label}
        aria-selected={activeSection === sec.id}
        tabindex={activeSection === sec.id ? 0 : -1}
        class={['stg-nav-item', activeSection === sec.id && 'active']}
        onclick={() => onSelect(sec.id)}
        onkeydown={(e) => onKeydown(e, i)}
      >
        <span class="stg-nav-icon" aria-hidden="true">
          <Icon svg={ICON[sec.icon]} size={18} />
        </span>
        <span class="stg-nav-copy">
          <span class="stg-nav-title">{sec.label}</span>
          <span class="stg-nav-desc">{sec.description}</span>
          <span class="stg-nav-state">{summaries[sec.id]}</span>
        </span>
      </button>
    {/each}
  </div>
</nav>
