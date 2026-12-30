<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { getTitleEnrichment, getTrendingStarter, posterUrl, searchMulti } from '../../lib/tmdb';
  import { showToast } from '../../lib/toast';
  import type { CatalogItem, RatingValue } from '../../lib/types';
  import { profileState } from '../../state/profile.svelte';
  import Icon from '../ui/Icon.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';

  interface Props {
    opener?: HTMLElement | null;
    onClose: () => void;
  }

  let { opener = null, onClose }: Props = $props();

  let dialogEl = $state<HTMLElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let query = $state('');
  let loading = $state(true);
  let searching = $state(false);
  let starter = $state<CatalogItem[]>([]);
  let searchResults = $state<CatalogItem[]>([]);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchReqToken = 0;
  let closed = false;
  const abortCtrl = new AbortController();

  const displayed = $derived(query.trim().length >= 2 ? searchResults : starter);

  const stats = $derived.by(() => {
    const history = profileState.profile.history;
    const enriched = history.filter((h) => (h.overview && h.overview.length > 0) || (h.keywords && h.keywords.length > 0)).length;
    const watchedTotal = profileState.watchedKeys.size;
    return { rated: history.length, enriched, watchedTotal };
  });

  onMount(() => {
    void getTrendingStarter(20, abortCtrl.signal)
      .then((items) => {
        if (!closed) starter = items;
      })
      .finally(() => {
        if (!closed) loading = false;
      });
  });

  $effect(() => {
    if (!dialogEl || !searchInputEl) return;
    document.body.style.overflow = 'hidden';
    const release = trapFocus(dialogEl, {
      initialFocus: searchInputEl,
      onEscape: close,
      restoreFocus: opener ?? undefined,
    });
    return () => {
      document.body.style.overflow = '';
      release();
    };
  });

  onDestroy(() => {
    closed = true;
    abortCtrl.abort();
    if (searchTimer !== null) clearTimeout(searchTimer);
    document.body.style.overflow = '';
  });

  function close() {
    if (closed) return;
    closed = true;
    onClose();
  }

  function onQueryInput(e: Event) {
    query = (e.currentTarget as HTMLInputElement).value;
    if (searchTimer !== null) clearTimeout(searchTimer);
    const token = ++searchReqToken;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      searchResults = [];
      searching = false;
      return;
    }
    searching = true;
    searchTimer = setTimeout(() => {
      void searchMulti(trimmed, abortCtrl.signal)
        .then((items) => {
          if (!closed && token === searchReqToken) searchResults = items.slice(0, 20);
        })
        .catch(() => {
          if (!closed && token === searchReqToken) searchResults = [];
        })
        .finally(() => {
          if (!closed && token === searchReqToken) searching = false;
        });
    }, 280);
  }

  function onModalKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  function backfillEnrichment(item: CatalogItem) {
    void getTitleEnrichment(item.id, item.tmdbType, abortCtrl.signal).then((meta) => {
      if (meta && !closed) profileState.enrichItem(item, meta);
    });
  }

  function toggleWatched(item: CatalogItem) {
    const nowWatched = profileState.toggleWatchedItem(item);
    if (nowWatched) backfillEnrichment(item);
    showToast(nowWatched ? `Marked \u201c${item.title}\u201d watched` : `Removed \u201c${item.title}\u201d from watched`);
  }

  function rateTitle(item: CatalogItem, val: RatingValue) {
    profileState.rateItem(item, val, 'search');
    backfillEnrichment(item);
    showToast(`Saved ${val}★ for \u201c${item.title}\u201d`);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="modal-overlay"
  onclick={(e) => {
    if (e.target === e.currentTarget) close();
  }}
  onkeydown={onModalKeydown}
>
  <div
    bind:this={dialogEl}
    class="modal-card wl-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="wl-modal-title"
  >
    <button class="modal-close" type="button" aria-label="Close watched logger" onclick={close}>
      <Icon svg={ICON.close} size={18} />
    </button>

    <div class="wl-body">
      <h2 id="wl-modal-title">Log watched &amp; rated titles</h2>
      <p class="wl-sub">
        {stats.rated} rated ({stats.enriched} with rich overview/keywords) / {stats.watchedTotal} watched feeding Taste v2 &amp; v3 locally.
      </p>

      <input
        bind:this={searchInputEl}
        type="search"
        class="wl-search"
        placeholder="Search movies or shows to mark watched or rate…"
        aria-label="Search movies or TV shows to log"
        value={query}
        oninput={onQueryInput}
      />

      {#if query.trim().length >= 2 ? searching : loading}
        <p class="wl-status" role="status">{query.trim().length >= 2 ? 'Searching catalog…' : 'Loading popular titles…'}</p>
      {:else if displayed.length === 0}
        <p class="wl-status" role="status">
          {query.trim().length >= 2 ? 'No matches found. Try another title.' : 'Popular starter list unavailable offline. Search when connected.'}
        </p>
      {:else}
        <ul class="wl-list">
          {#each displayed as item (keyOf(item))}
            <li class="wl-row">
              <div class="wl-poster">
                <PosterImage src={posterUrl(item.posterPath, 'xs')} alt="" fallbackText={item.title.slice(0, 1)} />
              </div>
              <div class="wl-info">
                <span class="wl-title">{item.title}</span>
                <span class="wl-meta">{item.year > 0 ? item.year : ''} {item.type === 'series' ? 'Series' : 'Movie'}</span>
              </div>
              <div class="wl-controls">
                <button
                  type="button"
                  class={['btn btn-ghost wl-watch-btn', profileState.watchedKeys.has(keyOf(item)) && 'active']}
                  aria-pressed={profileState.watchedKeys.has(keyOf(item)) ? 'true' : 'false'}
                  onclick={() => toggleWatched(item)}
                >
                  {profileState.watchedKeys.has(keyOf(item)) ? '✓ Watched' : 'Watched'}
                </button>
                <StarRating
                  value={profileState.ratingFor(item)}
                  title={item.title}
                  itemKey={keyOf(item)}
                  size="sm"
                  includeTitleInLabel={true}
                  onRate={(v) => rateTitle(item, v)}
                  onClear={profileState.ratingFor(item) ? () => profileState.unrateItem(item) : undefined}
                />
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
</div>

<style>
  .wl-modal {
    max-width: 720px;
    width: min(94vw, 720px);
    max-height: 86vh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .wl-body {
    padding: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    overflow: hidden;
  }
  .wl-sub {
    font-size: 0.88rem;
    opacity: 0.82;
    margin: 0;
  }
  .wl-search {
    width: 100%;
    padding: 0.65rem 0.9rem;
    border-radius: 10px;
    border: 1px solid var(--border, rgba(255, 255, 255, 0.16));
    background: var(--surface-2, rgba(255, 255, 255, 0.04));
    color: inherit;
    font: inherit;
  }
  .wl-status {
    font-size: 0.9rem;
    opacity: 0.78;
    margin: 0.5rem 0;
  }
  .wl-list {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 0.55rem;
    max-height: 54vh;
  }
  .wl-row {
    display: grid;
    grid-template-columns: 42px minmax(0, 1fr) auto;
    gap: 0.75rem;
    align-items: center;
    padding: 0.45rem 0.5rem;
    border-radius: 10px;
    border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
    content-visibility: auto;
    contain-intrinsic-size: 0 74px;
  }
  .wl-poster {
    width: 42px;
    height: 62px;
    border-radius: 6px;
    overflow: hidden;
  }
  .wl-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  .wl-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wl-meta {
    font-size: 0.78rem;
    opacity: 0.72;
  }
  .wl-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
    justify-content: flex-end;
  }
  .wl-watch-btn.active {
    border-color: var(--accent, currentColor);
  }
  @media (max-width: 600px) {
    .wl-row {
      grid-template-columns: 38px minmax(0, 1fr);
    }
    .wl-controls {
      grid-column: 1 / -1;
      justify-content: flex-start;
    }
  }
</style>
