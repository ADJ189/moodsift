<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { showToast } from '../../lib/toast';
  import { backdropUrl, getCredits, posterUrl, tmdbDetailsUrl } from '../../lib/tmdb';
  import type { Credits, RatingValue, ScoredItem } from '../../lib/types';
  import { appState } from '../../state/app.svelte';
  import { profileState } from '../../state/profile.svelte';
  import CreditsRail from '../ui/CreditsRail.svelte';
  import Icon from '../ui/Icon.svelte';
  import MatchMeter from '../ui/MatchMeter.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';
  import WatchProviders from '../ui/WatchProviders.svelte';

  interface Props {
    item: ScoredItem;
    rating?: RatingValue;
    opener?: HTMLElement;
    onRate: (value: RatingValue) => void;
    onClose: () => void;
  }

  let { item, rating = undefined, opener, onRate, onClose }: Props = $props();

  let dialogEl = $state<HTMLElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);
  let credits = $state<Credits | null>(null);
  let closed = false;

  const titleId = $derived(`modal-title-${item.tmdbType}-${item.id}`);
  const backdropSrc = $derived(backdropUrl(item.backdropPath) ?? posterUrl(item.posterPath, 'xl'));
  const saved = $derived.by(() => {
    const k = keyOf(item);
    return profileState.profile.watchlist.some((w) => keyOf(w) === k);
  });

  onMount(() => {
    void getCredits(item.id, item.tmdbType)
      .then((res) => {
        if (!closed) credits = res;
      })
      .catch(() => {});
  });

  $effect(() => {
    if (!dialogEl || !closeBtnEl) return;
    document.body.style.overflow = 'hidden';
    const release = trapFocus(dialogEl, {
      initialFocus: closeBtnEl,
      onEscape: close,
      restoreFocus: opener,
    });
    return () => {
      document.body.style.overflow = '';
      release();
    };
  });

  onDestroy(() => {
    closed = true;
    document.body.style.overflow = '';
  });

  function close() {
    if (closed) return;
    closed = true;
    onClose();
  }

  function toggleSaved() {
    const nowSaved = profileState.toggleWatchlistItem(item);
    showToast(
      nowSaved
        ? `Saved \u201c${item.title}\u201d to your watchlist`
        : `Removed \u201c${item.title}\u201d from your watchlist`
    );
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="modal-overlay"
  onclick={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div
    bind:this={dialogEl}
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
  >
    <button
      bind:this={closeBtnEl}
      class="modal-close"
      type="button"
      aria-label="Close details"
      onclick={close}
    >
      <Icon svg={ICON.close} size={18} />
    </button>

    <div class="modal-hero">
      <PosterImage src={backdropSrc} alt="" fallbackText={item.title.slice(0, 1)} eager={true} />
    </div>

    <div class="modal-body">
      <MatchMeter {item} size="lg" />
      <h2 id={titleId}>{item.title} ({item.year})</h2>
      <p class="modal-meta">
        {[item.type === 'movie' ? 'Movie' : 'Series', ...item.genres, ...item.vibe].join(' · ')}
      </p>

      {#if item.matchedTags.length > 0}
        <ul class="chip-row" aria-label="Why it matched">
          {#each item.matchedTags as tag (tag)}
            <li class="chip">{tag}</li>
          {/each}
        </ul>
      {/if}

      <p class="modal-ratings">
        <Icon svg={ICON.starFilled} size={13} /> {item.voteAverage.toFixed(1)}/10 TMDB ({item.voteCount.toLocaleString()})
        {#if item.externalRatings?.rottenTomatoes !== undefined}
          <span class="rating-sep">·</span>
          <Icon svg={ICON.tomato} size={13} /> {item.externalRatings.rottenTomatoes}%
        {/if}
        {#if item.externalRatings?.metacritic !== undefined}
          <span class="rating-sep">·</span>
          <Icon svg={ICON.metacritic} size={13} /> {item.externalRatings.metacritic}
        {/if}
        {#if item.externalRatings?.imdbRating !== undefined}
          <span class="rating-sep">·</span>
          <Icon svg={ICON.starFilled} size={13} /> IMDb {item.externalRatings.imdbRating}
        {/if}
      </p>

      <p class="modal-overview">{item.overview || 'No synopsis available.'}</p>

      <div class="why-box">
        <h4>Why this recommendation?</h4>
        <ul>
          {#each item.reasons as r (r)}
            <li>{r}</li>
          {/each}
        </ul>
      </div>

      {#if credits}
        <div class="modal-credits">
          <CreditsRail
            {credits}
            onPersonClick={(personId) => {
              close();
              appState.openInSearch({ kind: 'person', id: personId });
            }}
          />
        </div>
      {/if}

      <div class="modal-providers">
        <WatchProviders id={item.id} tmdbType={item.tmdbType} />
      </div>

      <div class="modal-actions">
        <a
          class="btn btn-ghost"
          href={tmdbDetailsUrl(item.id, item.tmdbType)}
          target="_blank"
          rel="noopener"
        >
          View trailer &amp; full details ↗
        </a>
        <button
          class="btn btn-ghost modal-watchlist-btn"
          class:active={saved}
          type="button"
          onclick={toggleSaved}
        >
          {saved ? '✓ In watchlist' : '+ Watchlist'}
        </button>
      </div>

      <p class="modal-rate-label">
        Rate it, or rate it after you watch — either sharpens your picks:
      </p>
      <StarRating
        value={rating}
        title={item.title}
        itemKey={keyOf(item)}
        size="sm"
        onRate={(v) => {
          onRate(v);
          close();
        }}
      />
    </div>
  </div>
</div>
