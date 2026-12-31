<script lang="ts">
  import { keyOf } from '../../lib/media-key';
  import { highlightMatchRanges } from '../../lib/search-highlight';
  import { backdropUrl, personImageUrl, posterUrl } from '../../lib/tmdb';
  import type { CatalogItem, PersonSummary, RatingValue } from '../../lib/types';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';

  let {
    titles = [],
    people = [],
    localMatches = [],
    heroTitle = null,
    highlightQuery = '',
    ratingsByKey = {},
    titlesHeading,
    headingLevel = 2,
    onSelectTitle,
    onSelectPerson,
    onRateTitle,
  }: {
    titles: CatalogItem[];
    people: PersonSummary[];
    localMatches?: CatalogItem[];
    heroTitle?: CatalogItem | null;
    highlightQuery?: string;
    ratingsByKey?: Record<string, RatingValue | undefined>;
    titlesHeading?: string | null;
    headingLevel?: 2 | 3;
    onSelectTitle: (item: CatalogItem) => void;
    onSelectPerson: (person: PersonSummary) => void;
    onRateTitle?: (item: CatalogItem, value: RatingValue) => void;
  } = $props();

  const resolvedTitlesHeading = $derived(
    titlesHeading === undefined ? `Movies & TV Shows (${titles.length})` : titlesHeading
  );

  const heroBackdrop = $derived(heroTitle ? backdropUrl(heroTitle.backdropPath) : null);
  const shelfTitles = $derived(
    heroTitle ? titles.filter((t) => keyOf(t) !== keyOf(heroTitle)) : titles
  );
</script>

<div id="search-stage-results" class="search-shelves">
  {#if heroTitle}
    <section
      class="search-top-shelf"
      aria-label="Top result"
      style={heroBackdrop ? `--shelf-bg: url('${heroBackdrop}')` : undefined}
    >
      <div class="search-top-shelf-inner">
        <button
          type="button"
          class="search-top-shelf-poster search-focus-tile"
          onclick={() => onSelectTitle(heroTitle)}
          aria-label={`Open details for ${heroTitle.title}`}
        >
          <PosterImage src={posterUrl(heroTitle.posterPath, 'md')} alt="" fallbackText={heroTitle.title} eager={true} />
        </button>
        <div class="search-top-shelf-body">
          <span class="search-hero-badge">Top shelf</span>
          <h2>
            <button type="button" class="search-hero-title-btn" onclick={() => onSelectTitle(heroTitle)}>
              {#each highlightMatchRanges(heroTitle.title, highlightQuery) as seg, si (si)}
                {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
              {/each}
            </button>
          </h2>
          <p class="search-hero-meta">
            {heroTitle.year || '—'} / {heroTitle.tmdbType === 'tv' ? 'TV Series' : 'Movie'}
            {#if heroTitle.voteCount > 0} / TMDB {heroTitle.voteAverage.toFixed(1)}{/if}
          </p>
          {#if heroTitle.overview}
            <p class="search-hero-overview">{heroTitle.overview}</p>
          {/if}
          <div class="search-hero-actions">
            <button type="button" class="btn btn-primary" onclick={() => onSelectTitle(heroTitle)}>
              View details
            </button>
            {#if onRateTitle}
              <div class="search-card-rating">
                <StarRating
                  value={ratingsByKey[keyOf(heroTitle)] ?? 0}
                  title={heroTitle.title}
                  itemKey={keyOf(heroTitle)}
                  size="sm"
                  includeTitleInLabel={true}
                  onRate={(v) => onRateTitle(heroTitle, v)}
                />
              </div>
            {/if}
          </div>
        </div>
      </div>
    </section>
  {/if}

  {#if localMatches.length > 0}
    <section class="search-shelf" aria-label="Matches from your history">
      <h2 class="search-shelf-title">In your history &amp; watchlist</h2>
      <div class="search-grid search-momentum-shelf">
        {#each localMatches as item (keyOf(item))}
          {const k = $derived(keyOf(item))}
          <article class="result-card search-tile">
            <button type="button" class="search-tile-main search-focus-tile" onclick={() => onSelectTitle(item)}>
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
            {#if onRateTitle}
              <div class="search-tile-rate">
                <StarRating
                  value={ratingsByKey[k] ?? 0}
                  title={item.title}
                  itemKey={k}
                  size="sm"
                  includeTitleInLabel={true}
                  onRate={(v) => onRateTitle(item, v)}
                />
              </div>
            {/if}
          </article>
        {/each}
      </div>
    </section>
  {/if}

  {#if people.length > 0}
    <section class="search-shelf" aria-label="People and directors">
      <h2 class="search-shelf-title">People &amp; Directors</h2>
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

  {#if shelfTitles.length > 0}
    <section class="search-shelf" aria-label={resolvedTitlesHeading || 'Movies and TV shows'}>
      {#if resolvedTitlesHeading}
        {#if headingLevel === 3}
          <h3 class="search-shelf-title">{resolvedTitlesHeading}</h3>
        {:else}
          <h2 class="search-shelf-title">{resolvedTitlesHeading}</h2>
        {/if}
      {/if}
      <div class="search-grid">
        {#each shelfTitles as item (keyOf(item))}
          {const k = $derived(keyOf(item))}
          <article class="result-card search-tile">
            <button type="button" class="search-tile-main search-focus-tile" onclick={() => onSelectTitle(item)}>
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
                  {item.year || '—'} / {item.tmdbType === 'tv' ? 'TV' : 'Movie'}
                  {#if item.voteCount > 0} / {item.voteAverage.toFixed(1)}{/if}
                </span>
              </div>
            </button>
            {#if onRateTitle}
              <div class="search-tile-rate">
                <StarRating
                  value={ratingsByKey[k] ?? 0}
                  title={item.title}
                  itemKey={k}
                  size="sm"
                  includeTitleInLabel={true}
                  onRate={(v) => onRateTitle(item, v)}
                />
              </div>
            {/if}
          </article>
        {/each}
      </div>
    </section>
  {/if}
</div>
