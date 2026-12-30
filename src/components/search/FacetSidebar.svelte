<script lang="ts">
  import type { SearchSort } from '../../lib/query-parser';
  import { searchDirectors, searchPeople, type TmdbGenreOption } from '../../lib/tmdb';
  import type { PersonSummary } from '../../lib/types';

  let {
    format = $bindable<'both' | 'movie' | 'tv'>('both'),
    selectedGenreIds = $bindable<number[]>([]),
    yearFrom = $bindable<string>(''),
    yearTo = $bindable<string>(''),
    minRating = $bindable<number>(0),
    minVotes = $bindable<number>(0),
    maxRuntimeMin = $bindable<number>(0),
    language = $bindable<string>(''),
    sort = $bindable<SearchSort>('relevance'),
    genres = [],
    selectedDirector = $bindable<PersonSummary | null>(null),
    selectedCast = $bindable<PersonSummary | null>(null),
    onApply,
  }: {
    format: 'both' | 'movie' | 'tv';
    selectedGenreIds: number[];
    yearFrom: string;
    yearTo: string;
    minRating: number;
    minVotes: number;
    maxRuntimeMin: number;
    language: string;
    sort: SearchSort;
    genres: TmdbGenreOption[];
    selectedDirector: PersonSummary | null;
    selectedCast: PersonSummary | null;
    onApply: () => void;
  } = $props();

  let directorQuery = $state('');
  let directorOptions = $state<PersonSummary[]>([]);
  let castQuery = $state('');
  let castOptions = $state<PersonSummary[]>([]);
  let dirAbort: AbortController | null = null;
  let castAbort: AbortController | null = null;

  async function lookupDirector() {
    const q = directorQuery.trim();
    dirAbort?.abort();
    if (q.length < 2) {
      directorOptions = [];
      return;
    }
    dirAbort = new AbortController();
    try {
      directorOptions = (await searchDirectors(q, dirAbort.signal)).slice(0, 5);
    } catch {
      directorOptions = [];
    }
  }

  async function lookupCast() {
    const q = castQuery.trim();
    castAbort?.abort();
    if (q.length < 2) {
      castOptions = [];
      return;
    }
    castAbort = new AbortController();
    try {
      castOptions = (await searchPeople(q, castAbort.signal)).slice(0, 5);
    } catch {
      castOptions = [];
    }
  }

  function toggleGenre(id: number) {
    if (selectedGenreIds.includes(id)) {
      selectedGenreIds = selectedGenreIds.filter((g) => g !== id);
    } else {
      selectedGenreIds = [...selectedGenreIds, id];
    }
    onApply();
  }
</script>

<aside class="search-facets" aria-label="IMDb-style search filters">
  <div class="facet-group">
    <span class="facet-label">Format</span>
    <div class="facet-pills" role="group" aria-label="Format">
      {#each [['both', 'All'], ['movie', 'Movies'], ['tv', 'TV Series']] as [val, label] (val)}
        <button
          type="button"
          class={['chip chip-btn', format === val && 'active']}
          aria-pressed={format === val}
          onclick={() => {
            format = val as 'both' | 'movie' | 'tv';
            onApply();
          }}
        >
          {label}
        </button>
      {/each}
    </div>
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-sort">Sort by</label>
    <select id="facet-sort" class="facet-select" bind:value={sort} onchange={onApply}>
      <option value="relevance">Relevance / Popular</option>
      <option value="rating">Highest rated</option>
      <option value="year">Newest first</option>
      <option value="votes">Most voted</option>
      <option value="popularity">Most popular</option>
    </select>
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-director">Director</label>
    {#if selectedDirector}
      <div class="facet-selected">
        <span>{selectedDirector.name}</span>
        <button
          type="button"
          class="btn-text"
          onclick={() => {
            selectedDirector = null;
            directorQuery = '';
            onApply();
          }}
        >
          Clear
        </button>
      </div>
    {:else}
      <input
        id="facet-director"
        type="search"
        class="facet-input"
        placeholder="e.g. Denis Villeneuve"
        bind:value={directorQuery}
        oninput={lookupDirector}
      />
      {#if directorOptions.length > 0}
        <ul class="facet-suggestions" role="listbox" aria-label="Director suggestions">
          {#each directorOptions as person (person.id)}
            <li>
              <button
                type="button"
                class="facet-suggestion-btn"
                onclick={() => {
                  selectedDirector = person;
                  directorOptions = [];
                  onApply();
                }}
              >
                <span>{person.name}</span>
                <small>{person.knownForDepartment || 'Crew'}</small>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-cast">Cast / Actor</label>
    {#if selectedCast}
      <div class="facet-selected">
        <span>{selectedCast.name}</span>
        <button
          type="button"
          class="btn-text"
          onclick={() => {
            selectedCast = null;
            castQuery = '';
            onApply();
          }}
        >
          Clear
        </button>
      </div>
    {:else}
      <input
        id="facet-cast"
        type="search"
        class="facet-input"
        placeholder="e.g. Cillian Murphy"
        bind:value={castQuery}
        oninput={lookupCast}
      />
      {#if castOptions.length > 0}
        <ul class="facet-suggestions" role="listbox" aria-label="Cast suggestions">
          {#each castOptions as person (person.id)}
            <li>
              <button
                type="button"
                class="facet-suggestion-btn"
                onclick={() => {
                  selectedCast = person;
                  castOptions = [];
                  onApply();
                }}
              >
                <span>{person.name}</span>
                <small>{person.knownForDepartment || 'Cast'}</small>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </div>

  {#if genres.length > 0}
    <div class="facet-group">
      <span class="facet-label">Genres</span>
      <div class="facet-pills">
        {#each genres as g (g.id)}
          <button
            type="button"
            class={['chip chip-btn', selectedGenreIds.includes(g.id) && 'active']}
            aria-pressed={selectedGenreIds.includes(g.id)}
            onclick={() => toggleGenre(g.id)}
          >
            {g.name}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <div class="facet-group">
    <span class="facet-label">Year range</span>
    <div class="facet-row">
      <input type="number" class="facet-input" min="1900" max="2035" placeholder="From" aria-label="Year from" bind:value={yearFrom} onchange={onApply} />
      <input type="number" class="facet-input" min="1900" max="2035" placeholder="To" aria-label="Year to" bind:value={yearTo} onchange={onApply} />
    </div>
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-rating">Min rating: {minRating > 0 ? `${minRating.toFixed(1)}+` : 'Any'}</label>
    <input id="facet-rating" type="range" class="stg-slider" min="0" max="9" step="0.5" bind:value={minRating} onchange={onApply} />
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-votes">Min votes</label>
    <select id="facet-votes" class="facet-select" bind:value={minVotes} onchange={onApply}>
      <option value={0}>Any</option>
      <option value={50}>50+</option>
      <option value={250}>250+</option>
      <option value={1000}>1,000+</option>
      <option value={5000}>5,000+</option>
    </select>
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-runtime">Max runtime (min)</label>
    <select id="facet-runtime" class="facet-select" bind:value={maxRuntimeMin} onchange={onApply}>
      <option value={0}>Any length</option>
      <option value={90}>≤ 90 min</option>
      <option value={120}>≤ 2 hours</option>
      <option value={150}>≤ 2.5 hours</option>
      <option value={180}>≤ 3 hours</option>
    </select>
  </div>

  <div class="facet-group">
    <label class="facet-label" for="facet-lang">Original language</label>
    <select id="facet-lang" class="facet-select" bind:value={language} onchange={onApply}>
      <option value="">Any language</option>
      <option value="en">English</option>
      <option value="ja">Japanese</option>
      <option value="ko">Korean</option>
      <option value="fr">French</option>
      <option value="es">Spanish</option>
      <option value="de">German</option>
      <option value="hi">Hindi</option>
      <option value="it">Italian</option>
      <option value="zh">Chinese</option>
    </select>
  </div>
</aside>
