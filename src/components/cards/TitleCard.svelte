<script lang="ts">
  import { hasRating, kindLabel, truncateText } from '../../lib/card-format';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { posterUrl } from '../../lib/tmdb';
  import type { RatingValue, ScoredItem } from '../../lib/types';
  import { compareState } from '../../state/compare.svelte';
  import Icon from '../ui/Icon.svelte';
  import MatchMeter from '../ui/MatchMeter.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';
  import WatchedButton from '../ui/WatchedButton.svelte';
  import WatchlistButton from '../ui/WatchlistButton.svelte';

  interface Props {
    item: ScoredItem;
    index: number;
    variant: 'result' | 'search';
    rating?: RatingValue;
    aiReason?: string;
    onOpen: (trigger: HTMLElement) => void;
    onRate: (value: RatingValue) => void;
    onCompareFull?: () => void;
  }

  let {
    item,
    index,
    variant,
    rating = undefined,
    aiReason = undefined,
    onOpen,
    onRate,
    onCompareFull,
  }: Props = $props();

  const key = $derived(keyOf(item));
  const compared = $derived(compareState.isCompared(item));
  const quickLabel = $derived(
    variant === 'search'
      ? `See what\u2019s similar to ${item.title}`
      : `Open details for ${item.title} (${item.year})`
  );
  const detailsLabel = $derived(
    variant === 'search'
      ? `See what\u2019s similar to ${item.title}`
      : `Details for ${item.title} (${item.year})`
  );
  const synopsis = $derived.by(() => {
    const text = item.overview?.trim();
    return text ? truncateText(text, 170) : null;
  });
  const hoverOverview = $derived.by(() => {
    if (!item.overview) return 'No synopsis available.';
    return variant === 'result' ? truncateText(item.overview, 130) : item.overview;
  });

  function toggleCompare(e: MouseEvent) {
    e.stopPropagation();
    if (compareState.toggle(item) === 'full') onCompareFull?.();
  }
</script>

<article class="result-card stagger-in" style={`--stagger: ${Math.min(index, 10)}`}>
  <div class="result-poster">
    <PosterImage
      src={posterUrl(item.posterPath, 'md')}
      alt={`${item.title} poster`}
      fallbackText={item.title.slice(0, 1)}
    />
    <button
      class="result-open"
      type="button"
      tabindex={-1}
      aria-hidden="true"
      onclick={(e) => onOpen(e.currentTarget)}
    ></button>
    <div class="result-actions">
      <WatchlistButton {item} />
      <WatchedButton {item} />
      <button
        class="result-quick-btn"
        type="button"
        aria-label={quickLabel}
        title={quickLabel}
        onclick={(e) => {
          e.stopPropagation();
          onOpen(e.currentTarget);
        }}
      >
        <Icon svg={ICON.info} size={15} />
      </button>
    </div>

    <div class="result-hover-preview" aria-hidden="true">
      <p class="hover-preview-overview">{hoverOverview}</p>
      {#if variant === 'result' || hasRating(item)}
        <p class="hover-preview-ratings">
          {#if variant === 'result' || hasRating(item)}
            <Icon svg={ICON.starFilled} size={12} /> {item.voteAverage.toFixed(1)}
          {/if}
          {#if variant === 'result' && item.externalRatings?.rottenTomatoes !== undefined}
            <span class="rating-sep">/</span>
            <Icon svg={ICON.tomato} size={12} /> {item.externalRatings.rottenTomatoes}%
          {/if}
          {#if variant === 'result' && item.externalRatings?.imdbRating !== undefined}
            <span class="rating-sep">/</span>
            <Icon svg={ICON.starFilled} size={12} /> IMDb {item.externalRatings.imdbRating}
          {/if}
        </p>
      {/if}
      {#if variant === 'search'}
        <span class="hover-preview-cta">
          <Icon svg={ICON.arrowUpRight} size={12} /> See what's similar to this
        </span>
      {/if}
    </div>

    {#if variant === 'result'}
      <span class="poster-match-badge" data-fit={item.fit}>
        {item.matchPct}%<span class="visually-hidden"> match</span>
      </span>
    {/if}
  </div>

  <div class="result-body">
    {#if variant === 'search' && item.matchPct > 0}
      <div class="result-match search-overlap">{item.matchPct}% genre overlap</div>
    {/if}

    <h3 class="result-title">
      <button class="result-title-btn" type="button" onclick={(e) => onOpen(e.currentTarget)}>
        {item.title} ({item.year})
      </button>
    </h3>

    <p class="result-kind">{kindLabel(item)}</p>

    {#if hasRating(item)}
      <p class="result-rating">
        <span aria-hidden="true">
          <Icon svg={ICON.starFilled} size={12} /> {item.voteAverage.toFixed(1)}
        </span>
        <span class="visually-hidden">
          TMDB rating {item.voteAverage.toFixed(1)} out of 10
        </span>
      </p>
    {/if}

    {#if variant === 'result'}
      <MatchMeter {item} />
      {#if item.matchedTags.length > 0}
        <ul class="chip-row" aria-label="Why it matched">
          {#each item.matchedTags as tag (tag)}
            <li class="chip">{tag}</li>
          {/each}
        </ul>
      {/if}
    {/if}

    {#if synopsis}
      <p class="result-synopsis">{synopsis}</p>
    {/if}

    {#if variant === 'result' || item.reasons.length > 0 || aiReason}
      <ul class="result-reasons" data-reasons={key}>
        {#if aiReason}
          <li class="ai-reason">{aiReason}</li>
        {:else}
          {#each item.reasons as r (r)}
            <li>{r}</li>
          {/each}
        {/if}
      </ul>
    {/if}

    <button
      class="btn btn-ghost result-details-btn"
      type="button"
      aria-label={detailsLabel}
      onclick={(e) => onOpen(e.currentTarget)}
    >
      {variant === 'search' ? 'See similar' : 'Details'}
    </button>

    <StarRating value={rating} title={item.title} itemKey={key} size="sm" {onRate} />

    {#if variant === 'result'}
      <button
        class={["compare-btn", (compared) && "active"]}
        type="button"
        aria-pressed={compared ? 'true' : 'false'}
        aria-label={`${compared ? 'Remove' : 'Add'} ${item.title} ${compared ? 'from' : 'to'} comparison`}
        onclick={toggleCompare}
      >
        <Icon svg={compared ? ICON.check : ICON.compare} size={14} />
        <span>{compared ? 'Comparing' : 'Compare'}</span>
      </button>
    {/if}
  </div>
</article>
