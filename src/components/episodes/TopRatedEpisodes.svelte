<script lang="ts">
  import type { SeriesGraphEpisode } from '../../lib/series-graph';
  import { classifyBand, formatBandLabel } from '../../lib/series-trajectory';
  import { getTvSeasonEpisodes, posterUrl, type TvEpisodeMeta } from '../../lib/tmdb';

  interface Props {
    tmdbId: number;
    episodes: readonly SeriesGraphEpisode[];
    fallbackPosterPath?: string | null;
    onSelectEpisode: (ep: SeriesGraphEpisode, el?: HTMLElement) => void;
  }

  let { tmdbId, episodes, fallbackPosterPath = null, onSelectEpisode }: Props = $props();

  let metaByKey = $state<Record<string, TvEpisodeMeta>>({});
  let failedImgs = $state<Record<string, boolean>>({});

  function epKey(ep: SeriesGraphEpisode): string {
    return `${ep.season}:${ep.episode}`;
  }

  $effect(() => {
    const id = tmdbId;
    const list = episodes;
    if (!id || list.length === 0) {
      metaByKey = {};
      failedImgs = {};
      return;
    }

    const uniqueSeasons = [...new Set(list.map((ep) => ep.season))].sort((a, b) => a - b);
    const controller = new AbortController();
    failedImgs = {};

    void Promise.all(
      uniqueSeasons.map((season) => getTvSeasonEpisodes(id, season, controller.signal)),
    ).then((batches) => {
      if (controller.signal.aborted) return;
      const next: Record<string, TvEpisodeMeta> = {};
      for (const batch of batches) {
        for (const row of batch) {
          next[`${row.seasonNumber}:${row.episodeNumber}`] = row;
        }
      }
      metaByKey = next;
    });

    return () => controller.abort();
  });

  const fallbackPosterUrl = $derived(posterUrl(fallbackPosterPath, 'md'));

  const cards = $derived(
    episodes.map((ep, idx) => {
      const key = epKey(ep);
      const meta = metaByKey[key];
      const band = classifyBand(ep);
      const still = !failedImgs[key] ? posterUrl(meta?.stillPath ?? null, 'lg') : null;
      const code = `S${ep.season}E${ep.episode}`;
      return {
        ep,
        idx,
        key,
        name: meta?.name ?? `Episode ${ep.episode}`,
        band,
        still,
        code,
        ratingText: ep.rating?.toFixed(1) ?? '',
        bandLabel: formatBandLabel(band),
      };
    }),
  );
</script>

{#if episodes.length > 0}
  <section class="ep-section ep-top-section" aria-label="Top rated episodes">
    <div class="ep-section-head">
      <h2>Top rated</h2>
      <p class="ep-section-note">Highest settled and indicative episodes</p>
    </div>

    <div class="ep-top-grid">
      {#each cards as card (card.key)}
        <button
          type="button"
          class="ep-top-card"
          aria-label={`#${card.idx + 1} ${card.name}, ${card.code}, ${card.ratingText} out of 10, ${card.bandLabel}`}
          onclick={(ev) => onSelectEpisode(card.ep, ev.currentTarget as HTMLElement)}
        >
          <div class="ep-top-media">
            {#if card.still}
              <img
                src={card.still}
                alt=""
                loading="lazy"
                decoding="async"
                onerror={() => {
                  failedImgs = { ...failedImgs, [card.key]: true };
                }}
              />
            {:else}
              <div class={['ep-top-fallback', `ep-band-${card.band}`]}>
                {#if fallbackPosterUrl}
                  <img src={fallbackPosterUrl} alt="" class="ep-top-fallback-poster" loading="lazy" />
                {/if}
                <span>{card.code}</span>
              </div>
            {/if}
            <span class="ep-top-rank">#{card.idx + 1}</span>
          </div>

          <div class="ep-top-body">
            <div class="ep-top-head">
              <span class="ep-top-code">{card.code}</span>
              <span class={['ep-top-chip', `ep-band-${card.band}`, card.idx === 0 && 'ep-top-chip-lead']}>
                {card.ratingText}
              </span>
            </div>
            <span class="ep-top-title">{card.name}</span>
            <span class="ep-top-votes">{card.ep.votes.toLocaleString()} votes</span>
          </div>
        </button>
      {/each}
    </div>
  </section>
{/if}
