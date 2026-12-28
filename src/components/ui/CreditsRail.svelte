<script lang="ts">
  import { personImageUrl } from '../../lib/tmdb';
  import type { Credits } from '../../lib/types';

  interface Props {
    credits: Credits;
    onPersonClick: (personId: number) => void;
  }

  let { credits, onPersonClick }: Props = $props();

  const directorLabel = $derived(
    credits.directors.length > 1
      ? 'Creators'
      : credits.directors[0]?.job === 'Creator'
        ? 'Creator'
        : 'Director'
  );
</script>

{#if credits.cast.length > 0 || credits.directors.length > 0}
  <div class="credits-block">
    {#if credits.directors.length > 0}
      <p class="credits-directors">
        {directorLabel}:
        {#each credits.directors as d, i (d.id)}
          {#if i > 0}, {/if}
          <button type="button" class="credits-person-link" onclick={() => onPersonClick(d.id)}>
            {d.name}
          </button>
        {/each}
      </p>
    {/if}

    {#if credits.cast.length > 0}
      <div class="credits-cast-row">
        {#each credits.cast.slice(0, 10) as c (c.id)}
          {const photo = $derived(personImageUrl(c.profilePath))}
          <button type="button" class="credits-cast-chip" onclick={() => onPersonClick(c.id)}>
            {#if photo}
              <img src={photo} alt={c.name} class="credits-cast-photo" loading="lazy" />
            {:else}
              <span class="credits-cast-photo credits-cast-fallback">{c.name.slice(0, 1)}</span>
            {/if}
            <span class="credits-cast-name">{c.name}</span>
            <span class="credits-cast-character">{c.character || '\u00a0'}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}
