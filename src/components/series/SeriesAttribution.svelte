<script lang="ts">
  import { safeHttpsUrl } from '../../lib/url-safety';
  import { appearanceState } from '../../state/appearance.svelte';

  interface Props {
    kind: 'series' | 'film';
    url: string | null;
    compact?: boolean;
  }

  let { kind, url, compact = false }: Props = $props();

  const safeUrl = $derived(safeHttpsUrl(url));
  const label = $derived(kind === 'film' ? 'Films Graph' : 'Series Graph');
  // Dark backgrounds need white-text badge (`series-graph-dark.svg`);
  // light backgrounds need dark-text badge (`series-graph-light.svg`).
  const badgeSrc = $derived(
    appearanceState.mode === 'light'
      ? '/badges/series-graph-light.svg'
      : '/badges/series-graph-dark.svg',
  );
  const badgeHeight = $derived(compact ? 18 : 22);
</script>

{#if safeUrl}
  <a
    class={['sg-attribution', compact && 'sg-attribution-compact']}
    href={safeUrl}
    target="_blank"
    rel="noopener noreferrer"
    aria-label={`View community ratings on ${label} (opens in new tab)`}
  >
    {#if kind === 'series'}
      <img
        class="sg-badge-full"
        src={badgeSrc}
        alt="Series Graph"
        height={badgeHeight}
        decoding="async"
      />
    {:else}
      <span class="sg-icon-crop" aria-hidden="true">
        <img src={badgeSrc} alt="" width="152" height="36" decoding="async" />
      </span>
      <span class="sg-attribution-text">Films Graph</span>
    {/if}
  </a>
{:else}
  <span class={['sg-attribution', 'sg-attribution-static', compact && 'sg-attribution-compact']}>
    {#if kind === 'series'}
      <img
        class="sg-badge-full"
        src={badgeSrc}
        alt="Series Graph"
        height={badgeHeight}
        decoding="async"
      />
    {:else}
      <span class="sg-icon-crop" aria-hidden="true">
        <img src={badgeSrc} alt="" width="152" height="36" decoding="async" />
      </span>
      <span class="sg-attribution-text">Films Graph</span>
    {/if}
  </span>
{/if}
