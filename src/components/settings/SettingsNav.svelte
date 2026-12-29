<script lang="ts">
  import { ICON } from '../../lib/icons';
  import { SETTINGS_SECTIONS, type SettingSectionMeta, type SettingsSectionId } from '../../lib/settings-schema';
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

  const GROUPS: readonly { id: SettingSectionMeta['group']; label: string }[] = [
    { id: 'personalization', label: 'Personalization' },
    { id: 'look', label: 'Look & feel' },
    { id: 'system', label: 'Engine & system' },
  ];

  let navEl = $state<HTMLElement | null>(null);

  function flatIndexOf(id: SettingsSectionId): number {
    return SETTINGS_SECTIONS.findIndex((s) => s.id === id);
  }

  function onKeydown(e: KeyboardEvent, id: SettingsSectionId) {
    const len = SETTINGS_SECTIONS.length;
    const idx = flatIndexOf(id);
    if (idx < 0) return;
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
    const tabs = navEl?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    const btn = [...(tabs ?? [])].find((el) => el.getAttribute('aria-label') === target.label);
    btn?.focus();
  }
</script>

<nav bind:this={navEl} class="stg-index" aria-label="Settings sections">
  <div class="stg-index-groups">
    {#each GROUPS as group (group.id)}
      <section class="stg-index-group" aria-label={group.label}>
        <h3 class="stg-index-group-title">{group.label}</h3>
        <div role="tablist" aria-label={group.label} class="stg-card-grid">
          {#each SETTINGS_SECTIONS.filter((s) => s.group === group.id) as sec (sec.id)}
            <button
              type="button"
              role="tab"
              aria-label={sec.label}
              aria-selected={activeSection === sec.id}
              tabindex={activeSection === sec.id ? 0 : -1}
              class={['stg-index-card', activeSection === sec.id && 'active']}
              onclick={() => onSelect(sec.id, false)}
              onkeydown={(e) => onKeydown(e, sec.id)}
            >
              <span class="stg-card-top">
                <span class="stg-nav-icon" aria-hidden="true">
                  <Icon svg={ICON[sec.icon]} size={18} />
                </span>
                <span class="stg-card-chevron" aria-hidden="true">
                  <Icon svg={ICON.chevronRight} size={15} />
                </span>
              </span>
              <span class="stg-card-body">
                <span class="stg-nav-title">{sec.label}</span>
                <span class="stg-nav-desc">{sec.description}</span>
              </span>
              <span class="stg-nav-state">{summaries[sec.id]}</span>
            </button>
          {/each}
        </div>
      </section>
    {/each}
  </div>
</nav>
