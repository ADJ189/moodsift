<script lang="ts">
  import { untrack } from 'svelte';

  interface Props {
    src: string | null;
    alt: string;
    fallbackText: string;
    eager?: boolean;
  }

  let { src, alt, fallbackText, eager = false }: Props = $props();

  let status = $state<'loading' | 'loaded' | 'failed'>('loading');
  let imgEl = $state<HTMLImageElement | null>(null);

  $effect(() => {
    const currentSrc = src;
    if (!currentSrc) {
      status = 'failed';
      return;
    }
    status = 'loading';
    untrack(() => {
      if (imgEl && imgEl.complete) {
        status = imgEl.naturalWidth > 0 ? 'loaded' : 'failed';
      }
    });
  });
</script>

<div class={["poster-frame", (Boolean(src) && status === 'loading') && "skeleton"]}>
  {#if src && status !== 'failed'}
    <img
      bind:this={imgEl}
      class={["poster-img", (status === 'loaded') && "loaded"]}
      {alt}
      loading={eager ? undefined : 'lazy'}
      decoding="async"
      fetchpriority={eager ? 'high' : undefined}
      {src}
      onload={() => {
        status = 'loaded';
      }}
      onerror={() => {
        status = 'failed';
      }}
    />
  {:else}
    <span class="poster-fallback">{fallbackText}</span>
  {/if}
</div>
