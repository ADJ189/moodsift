<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    getEpisodeGraphStyle,
    setEpisodeGraphStyle,
    subscribeEpisodeGraphStyle,
    type EpisodeGraphStyle,
  } from '../../lib/episode-graph-style';
  import { getHeatmapTheme, setHeatmapTheme, type HeatmapThemeId } from '../../lib/heatmap-theme';
  import {
    fetchSeriesComments,
    fetchSeriesEpisodes,
    fetchSeriesShow,
    type SeriesGraphEpisode,
    type SeriesGraphShow,
  } from '../../lib/series-graph';
  import type { NormalizedComment } from '../../lib/series-comments';
  import {
    analyzeSeriesTrajectory,
    pickDefaultSeason,
    type HeatmapOrientation,
    type TrajectorySummary,
  } from '../../lib/series-trajectory';
  import { backdropUrl, getTitleDetails, getTvSeriesMeta, posterUrl, type TvSeriesMeta } from '../../lib/tmdb';
  import type { CatalogItem } from '../../lib/types';
  import { appState } from '../../state/app.svelte';
  import CommentThread from '../series/CommentThread.svelte';
  import SeriesAttribution from '../series/SeriesAttribution.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import EpisodeDetailPanel from './EpisodeDetailPanel.svelte';
  import EpisodeHeatmap from './EpisodeHeatmap.svelte';
  import SeasonTrendChart from './SeasonTrendChart.svelte';
  import TopRatedEpisodes from './TopRatedEpisodes.svelte';

  const tmdbId = $derived(appState.activeEpisodesId);

  let titleItem = $state<CatalogItem | null>(null);
  let tvMeta = $state<TvSeriesMeta | null>(null);
  let showData = $state<SeriesGraphShow | null>(null);
  let summary = $state<TrajectorySummary | null>(null);
  let showComments = $state<NormalizedComment[]>([]);
  let loading = $state(true);

  let orientation = $state<HeatmapOrientation>('seasons-columns');
  let heatmapTheme = $state<HeatmapThemeId>(getHeatmapTheme());
  let graphStyle = $state<EpisodeGraphStyle>(getEpisodeGraphStyle());
  let selectedSeason = $state<number | null>(null);
  let activeEpisode = $state<SeriesGraphEpisode | null>(null);
  let activeOpener = $state<HTMLElement | undefined>(undefined);
  let specialsOpen = $state(false);
  let unsubGraphStyle: () => void = () => {};

  onMount(() => {
    unsubGraphStyle = subscribeEpisodeGraphStyle((next) => {
      graphStyle = next;
    });
  });

  onDestroy(() => {
    unsubGraphStyle();
  });

  function handleChangeTheme(next: HeatmapThemeId) {
    heatmapTheme = next;
    setHeatmapTheme(next);
  }

  function handleChangeGraphStyle(next: EpisodeGraphStyle) {
    graphStyle = next;
    setEpisodeGraphStyle(next);
  }

  $effect(() => {
    const id = tmdbId;
    if (!id) return;

    titleItem = null;
    tvMeta = null;
    showData = null;
    summary = null;
    showComments = [];
    selectedSeason = null;
    activeEpisode = null;
    specialsOpen = false;
    loading = true;

    const controller = new AbortController();

    void Promise.all([
      getTitleDetails(id, 'tv').catch(() => null),
      getTvSeriesMeta(id, controller.signal),
      fetchSeriesShow(id, controller.signal),
      fetchSeriesEpisodes(id, { signal: controller.signal }),
      fetchSeriesComments(id, { sort: 'best', limit: 20, signal: controller.signal }),
    ]).then(([details, meta, show, eps, comments]) => {
      if (controller.signal.aborted) return;
      titleItem = details;
      tvMeta = meta;
      showData = show;
      const analyzed = eps && eps.length > 0 ? analyzeSeriesTrajectory(eps) : null;
      summary = analyzed;
      selectedSeason = analyzed?.shouldDefaultSingleSeason ? pickDefaultSeason(analyzed.seasons) : null;
      showComments = comments ?? [];
      loading = false;
    });

    return () => controller.abort();
  });

  function openEpisode(ep: SeriesGraphEpisode, opener?: HTMLElement) {
    activeOpener = opener;
    activeEpisode = ep;
  }

  const backLabel = $derived(
    appState.episodesReturnScreen === 'results' && appState.state.results.length > 0
      ? '← Back to results'
      : '← Back to title',
  );

  const countMismatch = $derived.by(() => {
    if (!summary || !tvMeta || tvMeta.numberOfEpisodes <= 0) return false;
    const sgCount = summary.seasons.reduce((acc, s) => acc + s.episodes.length, 0);
    return Math.abs(sgCount - tvMeta.numberOfEpisodes) > Math.max(4, Math.floor(tvMeta.numberOfEpisodes * 0.2));
  });

  const yearSpan = $derived.by(() => {
    const start = tvMeta?.firstAirDate?.slice(0, 4) ?? (titleItem?.year ? String(titleItem.year) : '');
    const end = tvMeta?.lastAirDate?.slice(0, 4) ?? '';
    if (!start) return '';
    return end && end !== start ? `${start}–${end}` : start;
  });

  const deltaLabel = $derived.by(() => {
    const fromEp = summary?.finaleDeltaFrom;
    const toEp = summary?.finaleDeltaTo;
    if (!fromEp || !toEp || (fromEp.season === 1 && fromEp.episode === 1)) {
      return 'Latest vs pilot';
    }
    return `S${toEp.season}E${toEp.episode} vs S${fromEp.season}E${fromEp.episode}`;
  });

  const hasTrend = $derived(Boolean(summary && summary.seasons.filter((s) => s.average !== null).length >= 2));
  const hasPeaks = $derived(
    Boolean(summary && (summary.weakestEpisode || summary.bestSeason || summary.dipSeason || summary.finaleDelta !== null)),
  );
  const heroBackdrop = $derived(titleItem ? backdropUrl(titleItem.backdropPath) : null);

  const deltaMeta = $derived.by(() => {
    const fromEp = summary?.finaleDeltaFrom;
    const toEp = summary?.finaleDeltaTo;
    if (!fromEp || !toEp) return 'Settled/indicative episodes';
    return `S${fromEp.season}E${fromEp.episode} to S${toEp.season}E${toEp.episode} (settled/indicative)`;
  });
</script>

<div class="screen ep-screen" data-heatmap-theme={heatmapTheme}>
  <div class="ep-topbar">
    <button type="button" class="btn-text ep-back-btn" onclick={() => appState.leaveEpisodes()}>
      {backLabel}
    </button>
  </div>

  {#if loading}
    <div class="state-message" role="status" aria-live="polite">
      <p>Loading episode ratings…</p>
    </div>
  {:else if !summary || (summary.seasons.length === 0 && summary.specials.length === 0)}
    <div class="state-message">
      <h1>{titleItem?.title ?? 'Episode ratings'}</h1>
      <p>Community episode ratings are not available for this series right now.</p>
      <button type="button" class="btn btn-primary" onclick={() => appState.leaveEpisodes()}>
        Go back
      </button>
    </div>
  {:else}
    <header
      class={['ep-header', heroBackdrop && 'ep-header-has-backdrop']}
      style={heroBackdrop ? `--ep-hero-bg: url('${heroBackdrop}')` : undefined}
    >
      <div class="ep-header-inner">
        {#if titleItem?.posterPath}
          <div class="ep-header-poster">
            <PosterImage src={posterUrl(titleItem.posterPath, 'md')} alt="" fallbackText={titleItem.title} eager={true} />
          </div>
        {/if}
        <div class="ep-header-body">
          <h1>{titleItem?.title ?? 'Series episode ratings'}</h1>
          <p class="ep-header-meta">
            {[yearSpan, `${summary.seasons.length} ${summary.seasons.length === 1 ? 'season' : 'seasons'}`]
              .filter(Boolean)
              .join(' / ')}
          </p>

          <div class="ep-header-rating">
            <SeriesAttribution kind="series" url={showData?.url ?? null} />
            {#if showData?.rating !== null && showData?.rating !== undefined && showData.votes > 0}
              <span class="ep-header-score">
                <strong>{showData.rating.toFixed(1)}/10</strong>
                <span>({showData.votes.toLocaleString()} community votes)</span>
              </span>
            {/if}
          </div>

          {#if summary.verdict}
            <p class="ep-header-verdict">{summary.verdict}</p>
          {/if}

          {#if countMismatch}
            <p class="ep-section-note">
              Episode numbering follows TMDB; cour-split anime or regional releases may differ from TMDB totals.
            </p>
          {/if}
        </div>
      </div>
    </header>

    <EpisodeHeatmap
      {summary}
      {activeEpisode}
      {orientation}
      {selectedSeason}
      {heatmapTheme}
      onChangeOrientation={(next) => (orientation = next)}
      onSelectSeason={(s) => (selectedSeason = s)}
      onSelectEpisode={openEpisode}
      onChangeTheme={handleChangeTheme}
    />

    {#if hasTrend || hasPeaks}
      <div class={['ep-analytics-row', (!hasTrend || !hasPeaks) && 'ep-analytics-solo']}>
        {#if hasTrend}
          <SeasonTrendChart
            seasons={summary.seasons}
            overallAverage={summary.overallAverage}
            {selectedSeason}
            {graphStyle}
            onChangeGraphStyle={handleChangeGraphStyle}
            onSelectSeason={(s) => (selectedSeason = s)}
          />
        {/if}

        {#if hasPeaks}
          <section class="ep-section ep-peaks-section" aria-label="Peaks and dips">
            <h2>Peaks and dips</h2>
            <div class="ep-peaks-grid">
              {#if summary.weakestEpisode}
                <button
                  type="button"
                  class="ep-peak-card"
                  onclick={(ev) => openEpisode(summary!.weakestEpisode!, ev.currentTarget as HTMLElement)}
                >
                  <span class="ep-peak-label">Weakest episode</span>
                  <span class="ep-peak-value">
                    S{summary.weakestEpisode.season}E{summary.weakestEpisode.episode} ({summary.weakestEpisode.rating?.toFixed(1)})
                  </span>
                  <span class="ep-peak-meta">{summary.weakestEpisode.votes.toLocaleString()} votes</span>
                </button>
              {/if}

              {#if summary.bestSeason}
                <button
                  type="button"
                  class="ep-peak-card"
                  onclick={() => (selectedSeason = summary!.bestSeason!.season)}
                >
                  <span class="ep-peak-label">Best season</span>
                  <span class="ep-peak-value">
                    Season {summary.bestSeason.season} ({summary.bestSeason.average?.toFixed(2)})
                  </span>
                  <span class="ep-peak-meta">{summary.bestSeason.totalVotes.toLocaleString()} votes</span>
                </button>
              {/if}

              {#if summary.dipSeason}
                <button
                  type="button"
                  class="ep-peak-card"
                  onclick={() => (selectedSeason = summary!.dipSeason!.season)}
                >
                  <span class="ep-peak-label">Dip season</span>
                  <span class="ep-peak-value">
                    Season {summary.dipSeason.season} ({summary.dipSeason.average?.toFixed(2)})
                  </span>
                  <span class="ep-peak-meta">{summary.dipSeason.totalVotes.toLocaleString()} votes</span>
                </button>
              {/if}

              {#if summary.finaleDelta !== null}
                <div class="ep-peak-card ep-peak-static">
                  <span class="ep-peak-label">{deltaLabel}</span>
                  <span class="ep-peak-value">
                    {summary.finaleDelta >= 0 ? '+' : ''}{summary.finaleDelta.toFixed(2)}
                  </span>
                  <span class="ep-peak-meta">{deltaMeta}</span>
                </div>
              {/if}
            </div>
          </section>
        {/if}
      </div>
    {/if}

    {#if tmdbId}
      <TopRatedEpisodes
        {tmdbId}
        episodes={summary.topRatedEpisodes}
        fallbackPosterPath={titleItem?.posterPath ?? null}
        onSelectEpisode={openEpisode}
      />
    {/if}

    {#if summary.specials.length > 0}
      <section class="ep-section ep-specials-section" aria-label="Specials">
        <button
          type="button"
          class="btn btn-ghost ep-control-btn"
          aria-expanded={specialsOpen ? 'true' : 'false'}
          onclick={() => (specialsOpen = !specialsOpen)}
        >
          {specialsOpen ? 'Hide specials' : `Show specials (${summary.specials.length})`}
        </button>

        {#if specialsOpen}
          <div class="ep-specials-list">
            {#each summary.specials as sp (`0-${sp.episode}`)}
              <button
                type="button"
                class="ep-peak-card"
                onclick={(ev) => openEpisode(sp, ev.currentTarget as HTMLElement)}
              >
                <span class="ep-peak-label">Special {sp.episode}</span>
                <span class="ep-peak-value">
                  {sp.rating !== null && sp.votes > 0 ? `${sp.rating.toFixed(1)}/10` : 'Unrated'}
                </span>
                <span class="ep-peak-meta">{sp.votes.toLocaleString()} votes</span>
              </button>
            {/each}
          </div>
        {/if}
      </section>
    {/if}

    {#if showComments.length > 0}
      <div class="ep-comments-section">
        <CommentThread
          comments={showComments}
          attributionUrl={showData?.url ?? null}
          kind="series"
          heading="What members said"
          defaultCollapsedSpoilers={true}
        />
      </div>
    {/if}
  {/if}
</div>

{#if activeEpisode && tmdbId}
  <EpisodeDetailPanel
    {tmdbId}
    episode={activeEpisode}
    attributionUrl={showData?.url ?? null}
    {heatmapTheme}
    opener={activeOpener}
    onClose={() => (activeEpisode = null)}
  />
{/if}
