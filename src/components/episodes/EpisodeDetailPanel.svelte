<script lang="ts">
  import { onDestroy } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { fetchSeriesComments, type SeriesGraphEpisode } from '../../lib/series-graph';
  import type { NormalizedComment } from '../../lib/series-comments';
  import type { HeatmapThemeId } from '../../lib/heatmap-theme';
  import { classifyBand, formatBandLabel } from '../../lib/series-trajectory';
  import { getTvSeasonEpisodes, type TvEpisodeMeta } from '../../lib/tmdb';
  import CommentThread from '../series/CommentThread.svelte';
  import SeriesAttribution from '../series/SeriesAttribution.svelte';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    tmdbId: number;
    episode: SeriesGraphEpisode;
    attributionUrl: string | null;
    heatmapTheme?: HeatmapThemeId;
    opener?: HTMLElement;
    onClose: () => void;
  }

  let { tmdbId, episode, attributionUrl, heatmapTheme = 'classic', opener, onClose }: Props = $props();

  let panelEl = $state<HTMLElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);
  let meta = $state<TvEpisodeMeta | null>(null);
  let comments = $state<NormalizedComment[]>([]);
  let loading = $state(true);
  let closed = false;

  const band = $derived(classifyBand(episode));
  const headingId = $derived(`ep-detail-${episode.season}-${episode.episode}`);

  $effect(() => {
    const id = tmdbId;
    const s = episode.season;
    const e = episode.episode;

    meta = null;
    comments = [];
    loading = true;
    const controller = new AbortController();

    void Promise.all([
      getTvSeasonEpisodes(id, s, controller.signal),
      fetchSeriesComments(id, { season: s, episode: e, sort: 'best', limit: 20, signal: controller.signal }),
    ]).then(([seasonEps, epComments]) => {
      if (controller.signal.aborted) return;
      meta = seasonEps.find((row) => row.episodeNumber === e) ?? null;
      comments = epComments ?? [];
      loading = false;
    });

    return () => controller.abort();
  });

  $effect(() => {
    if (!panelEl || !closeBtnEl) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const release = trapFocus(panelEl, {
      initialFocus: closeBtnEl,
      onEscape: close,
      restoreFocus: opener,
    });
    return () => {
      document.body.style.overflow = prevOverflow;
      release();
    };
  });

  onDestroy(() => {
    closed = true;
  });

  function close() {
    if (closed) return;
    closed = true;
    onClose();
  }

  function confidenceLabel(tier: SeriesGraphEpisode['confidence']): string {
    if (tier === 'settled') return 'Settled rating';
    if (tier === 'indicative') return 'Indicative rating';
    if (tier === 'thin') return 'Low vote count';
    return 'Not yet rated';
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="ep-panel-backdrop"
  data-heatmap-theme={heatmapTheme}
  onclick={(ev) => {
    if (ev.target === ev.currentTarget) close();
  }}
>
  <div
    bind:this={panelEl}
    class="ep-detail-panel"
    role="dialog"
    aria-modal="true"
    aria-labelledby={headingId}
  >
    <div class="ep-detail-head">
      <div>
        <p class="ep-detail-code">Season {episode.season}, Episode {episode.episode}</p>
        <h2 id={headingId}>{meta?.name ?? `Episode ${episode.episode}`}</h2>
      </div>
      <button
        bind:this={closeBtnEl}
        type="button"
        class="modal-close ep-panel-close"
        aria-label="Close episode details"
        onclick={close}
      >
        <Icon svg={ICON.close} size={18} />
      </button>
    </div>

    <div class="ep-detail-score">
      {#if episode.rating !== null && episode.votes > 0}
        <span class={['ep-score-chip', `ep-band-${band}`]}>
          {episode.rating.toFixed(1)}/10 {formatBandLabel(band)}
        </span>
        <span class="ep-detail-votes">{episode.votes.toLocaleString()} community votes</span>
      {/if}
      <span class="ep-detail-tier">{confidenceLabel(episode.confidence)}</span>
    </div>

    <SeriesAttribution kind="series" url={attributionUrl} compact={true} />

    {#if meta?.airDate || meta?.runtime}
      <p class="ep-detail-meta">
        {[meta.airDate, meta.runtime ? `${meta.runtime} min` : null].filter(Boolean).join(' / ')}
      </p>
    {/if}

    {#if meta?.overview}
      <p class="ep-detail-overview">{meta.overview}</p>
    {:else if loading}
      <p class="ep-detail-muted">Loading episode details…</p>
    {:else}
      <p class="ep-detail-muted">No episode synopsis available from TMDB.</p>
    {/if}

    {#if comments.length > 0}
      <CommentThread
        {comments}
        {attributionUrl}
        kind="series"
        heading="Episode member comments"
        defaultCollapsedSpoilers={true}
      />
    {:else if !loading}
      <p class="ep-detail-muted">No member comments for this episode yet.</p>
    {/if}
  </div>
</div>
