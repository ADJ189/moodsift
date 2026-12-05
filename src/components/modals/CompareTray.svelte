<script lang="ts">
  import { keyOf } from '../../lib/media-key';
  import { compareState, MAX_COMPARE } from '../../state/compare.svelte';

  interface Props {
    onOpen: (opener: HTMLElement) => void;
  }

  let { onOpen }: Props = $props();

  let openBtnEl = $state<HTMLButtonElement | null>(null);
  const items = $derived(compareState.items);
</script>

<div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true" data-compare-live="">
  {compareState.announcement}
</div>

<div class="compare-tray glass-pill" role="region" aria-label="Comparison shortlist" hidden={items.length === 0}>
  <div class="compare-tray-info">
    <span class="compare-tray-count">{items.length} of {MAX_COMPARE} selected</span>
    <div class="compare-tray-chips">
      {#each items as it (keyOf(it))}
        <button
          class="compare-chip"
          type="button"
          aria-label={`Remove ${it.title} from comparison`}
          onclick={() => compareState.remove(keyOf(it))}
        >
          {it.title} ×
        </button>
      {/each}
    </div>
  </div>
  <div class="compare-tray-actions">
    <button class="btn-text" type="button" onclick={() => compareState.clear()}>Clear</button>
    <button
      bind:this={openBtnEl}
      class="btn btn-primary toolbar-btn"
      type="button"
      disabled={items.length < 2}
      onclick={() => openBtnEl && onOpen(openBtnEl)}
    >
      {items.length < 2 ? 'Pick 2–3 to compare' : `Compare ${items.length}`}
    </button>
  </div>
</div>
