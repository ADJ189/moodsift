<script lang="ts">
  import type { RatingValue } from '../../lib/types';

  interface Props {
    value?: number;
    title: string;
    itemKey?: string;
    size?: 'md' | 'sm';
    includeTitleInLabel?: boolean;
    onRate: (value: RatingValue) => void;
  }

  let {
    value = 0,
    title,
    itemKey,
    size = 'sm',
    includeTitleInLabel = false,
    onRate,
  }: Props = $props();

  const STARS: RatingValue[] = [1, 2, 3, 4, 5];
</script>

<div
  class="star-row"
  class:star-row-sm={size === 'sm'}
  role={size === 'sm' ? 'group' : undefined}
  aria-label={size === 'sm' ? 'Your rating' : undefined}
  data-item={size === 'sm' ? itemKey : undefined}
>
  {#each STARS as n (n)}
    <button
      class="star"
      class:filled={value > 0 && n <= value}
      type="button"
      aria-label={includeTitleInLabel
        ? `Rate ${n} star${n > 1 ? 's' : ''} \u2014 ${title}`
        : `Rate ${n} star${n > 1 ? 's' : ''}`}
      aria-pressed={value === n ? 'true' : 'false'}
      onclick={(e) => {
        e.stopPropagation();
        onRate(n);
      }}
    >
      ★
    </button>
  {/each}
</div>
