<script lang="ts">
  import { onDestroy } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { posterUrl } from '../../lib/tmdb';
  import { compareState } from '../../state/compare.svelte';
  import Icon from '../ui/Icon.svelte';
  import MatchMeter from '../ui/MatchMeter.svelte';
  import PosterImage from '../ui/PosterImage.svelte';

  interface Props {
    opener: HTMLElement | null;
    onClose: () => void;
  }

  let { opener, onClose }: Props = $props();

  let dialogEl = $state<HTMLElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);

  const items = $derived(compareState.items);

  $effect(() => {
    if (items.length === 0) onClose();
  });

  $effect(() => {
    if (!dialogEl || !closeBtnEl) return;
    document.body.style.overflow = 'hidden';
    const release = trapFocus(dialogEl, {
      initialFocus: closeBtnEl,
      restoreFocus: opener,
      onEscape: onClose,
    });
    return () => {
      document.body.style.overflow = '';
      release();
    };
  });

  onDestroy(() => {
    document.body.style.overflow = '';
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="modal-overlay compare-overlay"
  onmousedown={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
>
  <div
    bind:this={dialogEl}
    class="compare-dialog modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="compare-title"
  >
    <button
      bind:this={closeBtnEl}
      class="modal-close"
      type="button"
      aria-label="Close comparison"
      onclick={onClose}
    >
      <Icon svg={ICON.close} size={18} />
    </button>

    <div class="compare-head">
      <h2 id="compare-title">Compare your shortlist</h2>
      <p class="compare-sub">
        Match % is how closely a title fits the answers and ratings you gave — an estimate, not a rating or a promise.
      </p>
    </div>

    <div class="compare-grid" role="list" style={`--cols: ${Math.max(1, items.length)}`}>
      {#each items as item (keyOf(item))}
        {const tmdbRating = $derived(item.voteCount > 0
            ? `${item.voteAverage.toFixed(1)}/10 (${item.voteCount.toLocaleString()} votes)`
            : 'Not available')}
        <article class="compare-col" role="listitem" data-item={keyOf(item)}>
          <div class="compare-poster">
            <PosterImage
              src={posterUrl(item.posterPath, 'md')}
              alt={`${item.title} poster`}
              fallbackText={item.title.slice(0, 1)}
            />
          </div>
          <h3 class="compare-title">{item.title}</h3>
          <MatchMeter {item} />
          <dl class="compare-facts">
            <dt>Type</dt>
            <dd>{item.type === 'series' ? 'Series' : 'Movie'}</dd>
            <dt>Year</dt>
            <dd class={[(!item.year) && "compare-na"]}>{item.year ? String(item.year) : 'Not available'}</dd>
            <dt>Genres</dt>
            <dd class={[(item.genres.length === 0) && "compare-na"]}>
              {item.genres.length ? item.genres.join(', ') : 'Not available'}
            </dd>
            <dt>Runtime</dt>
            <dd class="compare-na">Not available</dd>
            <dt>TMDB rating</dt>
            <dd class={[(tmdbRating === 'Not available') && "compare-na"]}>{tmdbRating}</dd>
          </dl>
          <div class="compare-reasons">
            <h4>Why it matched</h4>
            {#if item.reasons.length > 0}
              <ul class="result-reasons">
                {#each item.reasons as r (r)}
                  <li>{r}</li>
                {/each}
              </ul>
            {:else}
              <p class="compare-na">No specific reasons recorded.</p>
            {/if}
          </div>
          <button
            class="btn-text-danger"
            type="button"
            aria-label={`Remove ${item.title} from comparison`}
            onclick={() => compareState.remove(keyOf(item))}
          >
            Remove
          </button>
        </article>
      {/each}
    </div>

    <p class="compare-note" role="status">
      {items.length < 2 ? 'Add at least one more title to compare side by side.' : ''}
    </p>

    <div class="compare-foot">
      <button class="btn btn-ghost toolbar-btn" type="button" onclick={() => compareState.clear()}>
        Clear comparison
      </button>
      <button class="btn btn-primary toolbar-btn" type="button" onclick={onClose}>
        Back to results
      </button>
    </div>
  </div>
</div>
