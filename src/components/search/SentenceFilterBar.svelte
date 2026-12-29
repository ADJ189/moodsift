<script lang="ts">
  import type { ParsedSearchChip, SearchSort } from '../../lib/query-parser';

  let {
    format,
    genreNames = [],
    genreMatch = 'all',
    yearFrom = '',
    yearTo = '',
    sort = 'relevance',
    chips = [],
    activeDirectorName = null,
    activeCastName = null,
    hasActiveFilters = false,
    onRemoveChip,
    onResetFormat,
    onRemoveGenre,
    onResetYear,
    onClearAll,
  }: {
    format: 'both' | 'movie' | 'tv';
    genreNames: { id: number; name: string }[];
    genreMatch: 'any' | 'all';
    yearFrom: string;
    yearTo: string;
    sort: SearchSort;
    chips: ParsedSearchChip[];
    activeDirectorName?: string | null;
    activeCastName?: string | null;
    hasActiveFilters: boolean;
    onRemoveChip: (id: string) => void;
    onResetFormat: () => void;
    onRemoveGenre: (id: number) => void;
    onResetYear: () => void;
    onClearAll: () => void;
  } = $props();

  const sortLabel: Record<SearchSort, string> = {
    relevance: 'relevance',
    rating: 'highest rated',
    year: 'newest first',
    votes: 'most voted',
    popularity: 'most popular',
  };
</script>

{#if hasActiveFilters || chips.length > 0 || activeDirectorName || activeCastName}
  <div class="ssf-line" aria-label="Active search filters">
    <span class="ssf-prefix">Showing</span>
    {#if format !== 'both'}
      <button type="button" class="ssf-token" onclick={onResetFormat} aria-label="Reset format filter">
        {format === 'movie' ? 'movies' : 'TV series'} <span aria-hidden="true">×</span>
      </button>
    {:else}
      <span class="ssf-plain">titles</span>
    {/if}

    {#if genreNames.length > 0}
      <span class="ssf-plain">in</span>
      {#each genreNames as g (g.id)}
        <button type="button" class="ssf-token" onclick={() => onRemoveGenre(g.id)} aria-label={`Remove genre ${g.name}`}>
          {g.name} <span aria-hidden="true">×</span>
        </button>
      {/each}
      {#if genreNames.length > 1}
        <span class="ssf-mode">({genreMatch})</span>
      {/if}
    {/if}

    {#if yearFrom || yearTo}
      <span class="ssf-plain">from</span>
      <button type="button" class="ssf-token" onclick={onResetYear} aria-label="Remove year filter">
        {yearFrom || 'any'}–{yearTo || 'now'} <span aria-hidden="true">×</span>
      </button>
    {/if}

    {#if activeDirectorName}
      <button type="button" class="ssf-token" onclick={() => onRemoveChip('director-id')} aria-label={`Remove director filter ${activeDirectorName}`}>
        Director: {activeDirectorName} <span aria-hidden="true">×</span>
      </button>
    {/if}

    {#if activeCastName}
      <button type="button" class="ssf-token" onclick={() => onRemoveChip('cast-id')} aria-label={`Remove cast filter ${activeCastName}`}>
        Cast: {activeCastName} <span aria-hidden="true">×</span>
      </button>
    {/if}

    {#each chips as chip (chip.id)}
      <button
        type="button"
        class={['ssf-token', chip.kind === 'exclude-genre' && 'ssf-exclude']}
        aria-label={`Remove filter ${chip.label}`}
        onclick={() => onRemoveChip(chip.id)}
      >
        {chip.label} <span aria-hidden="true">×</span>
      </button>
    {/each}

    {#if sort !== 'relevance'}
      <span class="ssf-plain">sorted by {sortLabel[sort]}</span>
    {/if}

    <button type="button" class="btn-text ssf-clear" onclick={onClearAll}>
      Clear all filters
    </button>
  </div>
{/if}
