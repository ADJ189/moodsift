<script lang="ts">
  import { SETTINGS_SECTIONS, type SettingsSectionId } from '../../lib/settings-schema';

  let {
    activeSection,
    onSelect,
  }: {
    activeSection: SettingsSectionId;
    onSelect: (id: SettingsSectionId) => void;
  } = $props();
</script>

<nav class="stg-nav" aria-label="Settings sections">
  <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" class="stg-nav">
    {#each SETTINGS_SECTIONS as sec (sec.id)}
      <button
        type="button"
        role="tab"
        aria-selected={activeSection === sec.id}
        tabindex={activeSection === sec.id ? 0 : -1}
        class={['stg-nav-item', activeSection === sec.id && 'active']}
        onclick={() => onSelect(sec.id)}
      >
        <span class="stg-nav-title">{sec.label}</span>
      </button>
    {/each}
  </div>
</nav>
