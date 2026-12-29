<script lang="ts">
  import { keyOf } from '../../lib/media-key';
  import { highlightMatchRanges } from '../../lib/search-highlight';
  import { personImageUrl, posterUrl } from '../../lib/tmdb';
  import type { CatalogItem, PersonSummary } from '../../lib/types';
  import PosterImage from '../ui/PosterImage.svelte';

  let {
    titles = [],
    people = [],
    localMatches = [],
    heroTitle = null,
    highlightQuery = '',
    onSelectTitle,
    onSelectPerson,
  }: {
    titles: CatalogItem[];
    people: PersonSummary[];
    localMatches?: CatalogItem[];
    heroTitle?: CatalogItem | null;
    highlightQuery?: string;
    onSelectTitle: (item: CatalogItem) => void;
    onSelectPerson: (person: PersonSummary) => void;
  } = $props();
</script>

<div id="search-stage-results" class="search-shelves">
  {#if heroTitle}
    <section class="search-exact-hero" aria-label="Exact match">
      <button type="button" class="search-hero-card search-focus-tile" onclick={() => onSelectTitle(heroTitle)}>
        <div class="search-hero-poster">
          <PosterImage src={posterUrl(heroTitle.posterPath, 'md')} alt="" fallbackText={heroTitle.title} />
        </div>
        <div class="search-hero-body">
          <span class="search-hero-badge">Top match</span>
          <h3>
            {#each highlightMatchRanges(heroTitle.title, highlightQuery) as seg, si (si)}
              {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
            {/each}
          </h3>
          <p class="search-hero-meta">
            {heroTitle.year || '—'} / {heroTitle.tmdbType === 'tv' ? 'TV Series' : 'Movie'}
            {#if heroTitle.voteCount > 0} / TMDB {heroTitle.voteAverage.toFixed(1)}{/if}
          </p>
          {#if heroTitle.overview}
            <p class="search-hero-overview">{heroTitle.overview}</p>
          {/if}
        </div>
      </button>
    </section>
  {/if}

  {#if localMatches.length > 0}
    <section class="search-shelf" aria-label="Matches from your history">
      <h3 class="search-shelf-title">In your history &amp; watchlist</h3>
      <div class="search-grid search-momentum-shelf">
        {#each localMatches as item (keyOf(item))}
          <button type="button" class="result-card search-tile search-focus-tile" onclick={() => onSelectTitle(item)}>
            <div class="result-poster">
              <PosterImage src={posterUrl(item.posterPath, 'sm')} alt="" fallbackText={item.title} />
            </div>
            <div class="result-meta">
              <strong>
                {#each highlightMatchRanges(item.title, highlightQuery) as seg, si (si)}
                  {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
                {/each}
              </strong>
              <span>{item.year || '—'} / Local match</span>
            </div>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if people.length > 0}
    <section class="search-shelf" aria-label="People and directors">
      <h3 class="search-shelf-title">People &amp; Directors</h3>
      <div class="search-people-row">
        {#each people as person (person.id)}
          <button type="button" class="search-person-card search-focus-tile" onclick={() => onSelectPerson(person)}>
            <div class="search-person-avatar">
              {#if person.profilePath}
                <img src={personImageUrl(person.profilePath) ?? ''} alt="" loading="lazy" />
              {:else}
                <span aria-hidden="true">{person.name.charAt(0).toUpperCase()}</span>
              {/if}
            </div>
            <div class="search-person-info">
              <strong>
                {#each highlightMatchRanges(person.name, highlightQuery) as seg, si (si)}
                  {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
                {/each}
              </strong>
              <span>{person.knownForDepartment || 'Person'}</span>
            </div>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  {#if titles.length > 0}
    <section class="search-shelf" aria-label="Movies and TV shows">
      <h3 class="search-shelf-title">Movies &amp; TV Shows ({titles.length})</h3>
      <div class="search-grid">
        {#each titles as item (keyOf(item))}
          <button type="button" class="result-card search-tile search-focus-tile" onclick={() => onSelectTitle(item)}>
            <div class="result-poster">
              <PosterImage src={posterUrl(item.posterPath, 'md')} alt="" fallbackText={item.title} />
            </div>
            <div class="result-meta">
              <strong>
                {#each highlightMatchRanges(item.title, highlightQuery) as seg, si (si)}
                  {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
                {/each}
              </strong>
              <span>
                {item.year || '—'} · {item.tmdbType === 'tv' ? 'TV' : 'Movie'}
                {#if item.voteCount > 0} · {item.voteAverage.toFixed(1)}{/if}
              </span>
            </div>
          </button>
        {/each}
      </div>
    </section>
  {/if}
</div>
