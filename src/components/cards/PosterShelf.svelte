<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ICON } from '../../lib/icons';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    title: string;
    subtitle?: string;
    label?: string;
    children: Snippet;
  }

  let { title, subtitle, label = title, children }: Props = $props();

  let trackEl = $state<HTMLElement | null>(null);
  let canPrev = $state(false);
  let canNext = $state(false);

  function updateBounds() {
    if (!trackEl) return;
    canPrev = trackEl.scrollLeft > 4;
    canNext = trackEl.scrollLeft + trackEl.clientWidth < trackEl.scrollWidth - 4;
  }

  function scrollPage(dir: -1 | 1) {
    if (!trackEl) return;
    const step = Math.max(240, trackEl.clientWidth * 0.78);
    trackEl.scrollBy({ left: dir * step, behavior: 'smooth' });
  }

  $effect(() => {
    if (!trackEl) return;
    updateBounds();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateBounds) : null;
    ro?.observe(trackEl);
    return () => ro?.disconnect();
  });
</script>

<section class="poster-shelf" aria-label={label}>
  <div class="poster-shelf-head">
    <div class="shelf-head">
      <h3>{title}</h3>
      {#if subtitle}
        <p>{subtitle}</p>
      {/if}
    </div>
    {#if canPrev || canNext}
      <div class="poster-shelf-paddles">
        <button
          type="button"
          class="shelf-paddle glass-pill"
          aria-label={`Scroll ${title} left`}
          disabled={!canPrev}
          onclick={() => scrollPage(-1)}
        >
          <Icon svg={ICON.chevronLeft} size={16} />
        </button>
        <button
          type="button"
          class="shelf-paddle glass-pill"
          aria-label={`Scroll ${title} right`}
          disabled={!canNext}
          onclick={() => scrollPage(1)}
        >
          <Icon svg={ICON.chevronRight} size={16} />
        </button>
      </div>
    {/if}
  </div>

  <div bind:this={trackEl} class="poster-shelf-track" onscroll={updateBounds}>
    {@render children()}
  </div>
</section>

<style>
  .poster-shelf {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }

  .poster-shelf-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .poster-shelf-paddles {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .shelf-paddle {
    width: 34px;
    height: 34px;
    border-radius: var(--radius-pill);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-primary);
    transition: opacity var(--dur-fast), transform var(--dur-fast) var(--ease-spring);
  }

  .shelf-paddle:disabled {
    opacity: 0.32;
    cursor: default;
  }

  .shelf-paddle:not(:disabled):hover {
    transform: scale(1.06);
  }

  .poster-shelf-track {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(max(var(--poster-min, 200px), 190px), 230px);
    gap: var(--space-4);
    overflow-x: auto;
    overflow-y: visible;
    scroll-snap-type: x proximity;
    padding: 6px 2px 14px;
    scrollbar-width: thin;
  }

  .poster-shelf-track > :global(*) {
    scroll-snap-align: start;
  }

  @media (hover: none) {
    .poster-shelf-paddles {
      display: none;
    }
  }
</style>
