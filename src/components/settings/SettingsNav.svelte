<script lang="ts">
  import { SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settings-schema';

  let {
    activeSection,
    onSelect,
  }: {
    activeSection: SettingsSectionId;
    onSelect: (id: SettingsSectionId, fromKeyboard?: boolean) => void;
  } = $props();

  let tablistEl = $state<HTMLElement | null>(null);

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

<nav class="stg-nav" aria-label="Settings sections">
  <div bind:this={tablistEl} role="tablist" aria-label="Settings sections" aria-orientation="vertical" class="stg-nav">
    {#each SETTINGS_SECTIONS as sec, i (sec.id)}
      <button
        type="button"
        role="tab"
        aria-selected={activeSection === sec.id}
        tabindex={activeSection === sec.id ? 0 : -1}
        class={['stg-nav-item', activeSection === sec.id && 'active']}
        onclick={() => onSelect(sec.id)}
        onkeydown={(e) => onKeydown(e, i)}
      >
        <span class="stg-nav-title">{sec.label}</span>
      </button>
    {/each}
  </div>
</nav>
