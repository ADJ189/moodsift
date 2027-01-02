<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { dismissTitle } from '../../lib/profile';
  import { buildTitleSharePayload, shareContent } from '../../lib/share';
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
  import SeriesTrajectoryTeaser from '../series/SeriesTrajectoryTeaser.svelte';

  interface Props {
    item: ScoredItem;
    rating?: RatingValue;
    opener?: HTMLElement;
    onRate: (value: RatingValue) => void;
    onClear?: () => void;
    onDismiss?: () => void;
    onClose: () => void;
  }

  let { item, rating = undefined, opener, onRate, onClear, onDismiss, onClose }: Props = $props();

  let dialogEl = $state<HTMLElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);
  let credits = $state<Credits | null>(null);
  let closed = false;

  const titleId = $derived(`modal-title-${item.tmdbType}-${item.id}`);
  const backdropOnlySrc = $derived(backdropUrl(item.backdropPath));
  const hasBackdrop = $derived(Boolean(backdropOnlySrc));
  const backdropSrc = $derived(backdropOnlySrc ?? posterUrl(item.posterPath, 'xl'));
  const saved = $derived.by(() => {
    const k = keyOf(item);
    return profileState.profile.watchlist.some((w) => keyOf(w) === k);
  });
  const watched = $derived.by(() => profileState.watchedKeys.has(keyOf(item)));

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

  function toggleWatched() {
    const nowWatched = profileState.toggleWatchedItem(item);
    showToast(
      nowWatched
        ? `Marked \u201c${item.title}\u201d as watched`
        : `Removed \u201c${item.title}\u201d from watched`
    );
  }

  function markNotForMe() {
    dismissTitle(item);
    profileState.refresh();
    showToast(`Hidden \u201c${item.title}\u201d \u2014 Taste v2/v3 will steer away from similar picks`);
    onDismiss?.();
    close();
  }

  async function onShare() {
    const payload = buildTitleSharePayload(item, typeof window !== 'undefined' ? window.location.origin : undefined);
    const outcome = await shareContent(payload);
    if (outcome === 'copied') showToast(`Copied share link for \u201c${item.title}\u201d`);
    else if (outcome === 'unavailable') showToast('Sharing is unavailable on this browser.');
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

    <div
      class={['modal-hero', !hasBackdrop && 'modal-hero-poster-fallback']}
      style={!hasBackdrop && backdropSrc ? `--modal-hero-bg: url('${backdropSrc}')` : undefined}
    >
      <PosterImage src={backdropSrc} alt="" fallbackText={item.title.slice(0, 1)} eager={true} />
    </div>

    <div class="modal-body">
      <MatchMeter {item} size="lg" />
      <h2 id={titleId}>{item.title} ({item.year})</h2>
      <p class="modal-meta">
        {[item.type === 'movie' ? 'Movie' : 'Series', ...item.genres, ...item.vibe].join(' / ')}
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
          <span class="rating-sep">/</span>
          <Icon svg={ICON.tomato} size={13} /> {item.externalRatings.rottenTomatoes}%
        {/if}
        {#if item.externalRatings?.metacritic !== undefined}
          <span class="rating-sep">/</span>
          <Icon svg={ICON.metacritic} size={13} /> {item.externalRatings.metacritic}
        {/if}
        {#if item.externalRatings?.imdbRating !== undefined}
          <span class="rating-sep">/</span>
          <Icon svg={ICON.starFilled} size={13} /> IMDb {item.externalRatings.imdbRating}
        {/if}
      </p>

      <p class="modal-overview">{item.overview || 'No synopsis available.'}</p>

      <SeriesTrajectoryTeaser
        tmdbId={item.id}
        tmdbType={item.tmdbType}
        title={item.title}
        onOpenEpisodes={item.tmdbType === 'tv'
          ? () => {
              const targetId = item.id;
              close();
              appState.openEpisodes(targetId, 'results');
            }
          : undefined}
      />

      <div class="why-box">
        <h3>Why this recommendation?</h3>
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
          class={["btn btn-ghost modal-watchlist-btn", (watched) && "active"]}
          type="button"
          aria-pressed={watched ? 'true' : 'false'}
          onclick={toggleWatched}
        >
          {watched ? '✓ Watched' : 'Mark watched'}
        </button>
        <button
          class={["btn btn-ghost modal-watchlist-btn", (saved) && "active"]}
          type="button"
          onclick={toggleSaved}
        >
          {saved ? '✓ In watchlist' : '+ Watchlist'}
        </button>
        <button
          class="btn btn-ghost modal-dismiss-btn"
          type="button"
          onclick={markNotForMe}
        >
          Not for me
        </button>
        <button
          class="btn btn-ghost modal-share-btn"
          type="button"
          data-share-title
          onclick={() => void onShare()}
        >
          Share
        </button>
      </div>

      <p class="modal-rate-label">
        Watched it? Rate 0.5–5 stars (click left half for half-stars) to sharpen Taste v2 &amp; v3:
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
        onClear={() => {
          if (onClear) {
            onClear();
          } else {
            profileState.unrateItem(item);
            showToast(`Cleared rating for \u201c${item.title}\u201d`);
          }
        }}
      />
    </div>
  </div>
</div>
