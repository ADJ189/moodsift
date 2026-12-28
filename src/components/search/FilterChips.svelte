<script lang="ts">
  import type { ParsedSearchChip } from '../../lib/query-parser';

  let {
    chips = [],
    activeDirectorName = null,
    activeCastName = null,
    hasActiveFacets = false,
    onRemoveChip,
    onClearAll,
  }: {
    chips: ParsedSearchChip[];
    activeDirectorName?: string | null;
    activeCastName?: string | null;
    hasActiveFacets: boolean;
    onRemoveChip: (id: string) => void;
    onClearAll: () => void;
  } = $props();
</script>

{#if chips.length > 0 || activeDirectorName || activeCastName || hasActiveFacets}
  <div class="search-filter-chips" aria-label="Active search filters">
    {#each chips as chip (chip.id)}
      <button
        type="button"
        class={['chip chip-btn active', chip.kind === 'exclude-genre' && 'chip-exclude']}
        aria-label={`Remove filter ${chip.label}`}
        onclick={() => onRemoveChip(chip.id)}
      >
        <span>{chip.label}</span>
        <span aria-hidden="true">×</span>
      </button>
    {/each}
    {#if activeDirectorName}
      <button
        type="button"
        class="chip chip-btn active"
        aria-label={`Remove director filter ${activeDirectorName}`}
        onclick={() => onRemoveChip('director-id')}
      >
        <span>Director: {activeDirectorName}</span>
        <span aria-hidden="true">×</span>
      </button>
    {/if}
    {#if activeCastName}
      <button
        type="button"
        class="chip chip-btn active"
        aria-label={`Remove cast filter ${activeCastName}`}
        onclick={() => onRemoveChip('cast-id')}
      >
        <span>Cast: {activeCastName}</span>
        <span aria-hidden="true">×</span>
      </button>
    {/if}
    <button type="button" class="btn-text" onclick={onClearAll}>
      Clear all filters
    </button>
  </div>
{/if}
