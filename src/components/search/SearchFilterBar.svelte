<script lang="ts">
  import { ICON } from '../../lib/icons';
  import type { SearchSort } from '../../lib/query-parser';
  import type { TmdbGenreOption } from '../../lib/tmdb';
  import Icon from '../ui/Icon.svelte';

  const VISIBLE_GENRES = 10;

  let {
    format = $bindable<'both' | 'movie' | 'tv'>('both'),
    selectedGenreIds = $bindable<number[]>([]),
    genreMatch = $bindable<'any' | 'all'>('all'),
    sort = $bindable<SearchSort>('relevance'),
    genres = [],
    yearActive = false,
    peopleActive = false,
    refineOpen = false,
    hasActiveFilters = false,
    onApply,
    onToggleRefine,
    onClearAll,
  }: {
    format: 'both' | 'movie' | 'tv';
    selectedGenreIds: number[];
    genreMatch: 'any' | 'all';
    sort: SearchSort;
    genres: TmdbGenreOption[];
    yearActive: boolean;
    peopleActive: boolean;
    refineOpen: boolean;
    hasActiveFilters: boolean;
    onApply: () => void;
    onToggleRefine: () => void;
    onClearAll: () => void;
  } = $props();

  let genreOpen = $state(false);
  let showAllGenres = $state(false);

  const visibleGenres = $derived(showAllGenres ? genres : genres.slice(0, VISIBLE_GENRES));
  const hiddenCount = $derived(Math.max(0, genres.length - VISIBLE_GENRES));

  function toggleGenre(id: number) {
    if (selectedGenreIds.includes(id)) {
      selectedGenreIds = selectedGenreIds.filter((g) => g !== id);
    } else {
      selectedGenreIds = [...selectedGenreIds, id];
    }
    onApply();
  }

  function cycleFormat() {
    format = format === 'both' ? 'movie' : format === 'movie' ? 'tv' : 'both';
    onApply();
  }

  function onBarKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && genreOpen && !document.querySelector('[aria-modal="true"]')) {
      e.preventDefault();
      e.stopPropagation();
      genreOpen = false;
    }
  }

  $effect(() => {
    window.addEventListener('keydown', onBarKeydown, true);
    return () => window.removeEventListener('keydown', onBarKeydown, true);
  });
</script>

<div class="sfb-wrap">
  <div class="sfb-bar" role="toolbar" aria-label="Search filters">
    <button
      type="button"
      class={['sfb-chip', format !== 'both' && 'active']}
      aria-label={`Format: ${format === 'both' ? 'All' : format === 'movie' ? 'Movies' : 'TV'}. Click to switch.`}
      onclick={cycleFormat}
    >
      <Icon svg={ICON.layout} size={14} />
      <span>{format === 'both' ? 'Movies & TV' : format === 'movie' ? 'Movies' : 'TV Series'}</span>
    </button>

    <button
      type="button"
      class={['sfb-chip', (selectedGenreIds.length > 0 || genreOpen) && 'active']}
      aria-expanded={genreOpen}
      aria-controls="sfb-genre-panel"
      onclick={() => (genreOpen = !genreOpen)}
    >
      <Icon svg={ICON.compass} size={14} />
      <span>Genre</span>
      {#if selectedGenreIds.length > 0}
        <span class="sfb-count" aria-label={`${selectedGenreIds.length} selected`}>{selectedGenreIds.length}</span>
      {/if}
    </button>

    <button
      type="button"
      class={['sfb-chip', yearActive && 'active']}
      onclick={onToggleRefine}
      aria-expanded={refineOpen}
    >
      <Icon svg={ICON.sliders} size={14} />
      <span>Year</span>
    </button>

    <button
      type="button"
      class={['sfb-chip', peopleActive && 'active']}
      onclick={onToggleRefine}
      aria-expanded={refineOpen}
    >
      <Icon svg={ICON.user} size={14} />
      <span>People</span>
    </button>

    <label class="sfb-sort-wrap">
      <span class="sr-only">Sort results</span>
      <select class="sfb-sort" bind:value={sort} onchange={onApply}>
        <option value="relevance">Sort: Relevance</option>
        <option value="rating">Sort: Highest rated</option>
        <option value="year">Sort: Newest first</option>
        <option value="votes">Sort: Most voted</option>
        <option value="popularity">Sort: Most popular</option>
      </select>
    </label>

    <button
      type="button"
      class={['sfb-chip', refineOpen && 'active']}
      aria-expanded={refineOpen}
      onclick={onToggleRefine}
    >
      <Icon svg={ICON.sliders} size={14} />
      <span>{refineOpen ? 'Hide refine' : 'Refine'}</span>
    </button>

    {#if hasActiveFilters}
      <button type="button" class="btn-text sfb-clear" onclick={onClearAll}>
        Clear all
      </button>
    {/if}
  </div>

  {#if genreOpen}
    <div id="sfb-genre-panel" class="sfb-genre-sheet" role="region" aria-label="Select genres">
      <div class="sfb-genre-head">
        <div class="sfb-match-toggle" role="group" aria-label="Genre match mode">
          <button
            type="button"
            class={['sfb-seg', genreMatch === 'all' && 'active']}
            aria-pressed={genreMatch === 'all'}
            onclick={() => {
              genreMatch = 'all';
              onApply();
            }}
          >
            All selected
          </button>
          <button
            type="button"
            class={['sfb-seg', genreMatch === 'any' && 'active']}
            aria-pressed={genreMatch === 'any'}
            onclick={() => {
              genreMatch = 'any';
              onApply();
            }}
          >
            Any selected
          </button>
        </div>

        <div class="sfb-genre-meta">
          <span class="sfb-selected-txt">{selectedGenreIds.length} selected</span>
          {#if selectedGenreIds.length > 0}
            <button
              type="button"
              class="btn-text"
              onclick={() => {
                selectedGenreIds = [];
                onApply();
              }}
            >
              Clear genres
            </button>
          {/if}
          <button type="button" class="btn-text" aria-label="Close genre filter" onclick={() => (genreOpen = false)}>
            Done
          </button>
        </div>
      </div>

      {#if genres.length === 0}
        <p class="sfb-empty">Genre list loads from TMDB when available.</p>
      {:else}
        <div class="sfb-genre-grid">
          {#each visibleGenres as g (g.id)}
            {const checked = $derived(selectedGenreIds.includes(g.id))}
            <button
              type="button"
              class={['sfb-genre-chip', checked && 'active']}
              aria-pressed={checked}
              onclick={() => toggleGenre(g.id)}
            >
              <span class="sfb-check" aria-hidden="true">
                {#if checked}<Icon svg={ICON.check} size={12} />{/if}
              </span>
              <span>{g.name}</span>
            </button>
          {/each}
          {#if !showAllGenres && hiddenCount > 0}
            <button type="button" class="sfb-genre-chip sfb-more" onclick={() => (showAllGenres = true)}>
              +{hiddenCount} more
            </button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</div>
