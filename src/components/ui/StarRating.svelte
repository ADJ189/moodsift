<script lang="ts">
  import type { RatingValue } from '../../lib/types';

  interface Props {
    value?: number;
    title: string;
    itemKey?: string;
    size?: 'md' | 'sm';
    includeTitleInLabel?: boolean;
    onRate: (value: RatingValue) => void;
    onClear?: () => void;
  }

  let {
    value = 0,
    title,
    itemKey,
    size = 'sm',
    includeTitleInLabel = false,
    onRate,
    onClear,
  }: Props = $props();

  const STARS = [1, 2, 3, 4, 5] as const;

  function toHalfStar(n: number): RatingValue {
    const clamped = Math.max(0.5, Math.min(5, Math.round(n * 2) / 2));
    return clamped as RatingValue;
  }

  function handleStarClick(e: MouseEvent, n: number) {
    e.stopPropagation();
    const btn = e.currentTarget as HTMLButtonElement;
    const rect = btn.getBoundingClientRect();
    // Keyboard activation (detail === 0) and center taps select full star;
    // intentional left-edge pointer taps (< 40% width) select n - 0.5.
    const isLeftHalf = e.detail > 0 && rect.width > 0 && (e.clientX - rect.left) < rect.width * 0.4;
    onRate(toHalfStar(isLeftHalf ? n - 0.5 : n));
  }

  function handleKeyDown(e: KeyboardEvent, n: number) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const base = value > 0 ? value : n - 0.5;
      onRate(toHalfStar(base + 0.5));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const base = value > 0 ? value : n;
      if (base <= 0.5 && onClear) onClear();
      else onRate(toHalfStar(base - 0.5));
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && onClear) {
      e.preventDefault();
      e.stopPropagation();
      onClear();
    }
  }

  function starFillState(n: number): 'full' | 'half' | 'empty' {
    if (value >= n) return 'full';
    if (value >= n - 0.5) return 'half';
    return 'empty';
  }
</script>

<div
  class={["star-row", (size === 'sm') && "star-row-sm"]}
  role={size === 'sm' ? 'group' : undefined}
  aria-label={size === 'sm' ? `Your rating (${value > 0 ? `${value} of 5` : 'unrated'})` : undefined}
  data-item={size === 'sm' ? itemKey : undefined}
>
  {#each STARS as n (n)}
    <button
      class={["star", starFillState(n) === 'full' && "filled", starFillState(n) === 'half' && "half-filled"]}
      type="button"
      aria-label={includeTitleInLabel
        ? `Rate ${n} star${n > 1 ? 's' : ''} \u2014 ${title}`
        : `Rate ${n} star${n > 1 ? 's' : ''}`}
      title={`Click left edge for ${n - 0.5}, center/right for ${n} (or use Arrow keys)`}
      aria-pressed={value === n || value === n - 0.5 ? 'true' : 'false'}
      onclick={(e) => handleStarClick(e, n)}
      onkeydown={(e) => handleKeyDown(e, n)}
    >
      <span class="star-glyph" aria-hidden="true">★</span>
    </button>
  {/each}
  {#if value > 0 && onClear}
    <button
      class="star-clear-btn"
      type="button"
      aria-label={`Clear rating for ${title}`}
      onclick={(e) => {
        e.stopPropagation();
        onClear();
      }}
    >
      Clear
    </button>
  {/if}
</div>

<style>
  .star.half-filled .star-glyph {
    background: linear-gradient(90deg, var(--gold, currentColor) 50%, color-mix(in srgb, currentColor 28%, transparent) 50%);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
  .star-clear-btn {
    margin-left: 0.35rem;
    padding: 0.1rem 0.35rem;
    font-size: 0.72rem;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
    background: transparent;
    color: inherit;
    opacity: 0.78;
    cursor: pointer;
  }
  .star-clear-btn:hover {
    opacity: 1;
  }
</style>
