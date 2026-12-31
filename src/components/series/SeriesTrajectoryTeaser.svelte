<script lang="ts">
  import {
    fetchFilmComments,
    fetchFilmSummary,
    fetchSeriesEpisodes,
    fetchSeriesShow,
    type SeriesGraphFilm,
    type SeriesGraphShow,
  } from '../../lib/series-graph';
  import type { NormalizedComment } from '../../lib/series-comments';
  import { analyzeSeriesTrajectory, type TrajectorySummary } from '../../lib/series-trajectory';
  import CommentThread from './CommentThread.svelte';
  import SeriesAttribution from './SeriesAttribution.svelte';

  interface Props {
    tmdbId: number;
    tmdbType: 'tv' | 'movie';
    title: string;
    onOpenEpisodes?: () => void;
  }

  let { tmdbId, tmdbType, title, onOpenEpisodes }: Props = $props();

  let showData = $state<SeriesGraphShow | null>(null);
  let trajectory = $state<TrajectorySummary | null>(null);
  let filmData = $state<SeriesGraphFilm | null>(null);
  let filmComments = $state<NormalizedComment[]>([]);
  let filmCommentsOpen = $state(false);

  $effect(() => {
    const id = tmdbId;
    const type = tmdbType;

    showData = null;
    trajectory = null;
    filmData = null;
    filmComments = [];
    filmCommentsOpen = false;

    const controller = new AbortController();

    if (type === 'tv') {
      void Promise.all([
        fetchSeriesShow(id, controller.signal),
        fetchSeriesEpisodes(id, { signal: controller.signal }),
      ]).then(([show, eps]) => {
        if (controller.signal.aborted) return;
        const summary = eps && eps.length > 0 ? analyzeSeriesTrajectory(eps) : null;
        if (!show && !summary) return;
        showData = show;
        trajectory = summary;
      });
    } else {
      void Promise.all([
        fetchFilmSummary(id, controller.signal),
        fetchFilmComments(id, { sort: 'best', limit: 20, signal: controller.signal }),
      ]).then(([film, comments]) => {
        if (controller.signal.aborted) return;
        if (!film && (!comments || comments.length === 0)) return;
        filmData = film;
        filmComments = comments ?? [];
      });
    }

    return () => {
      controller.abort();
    };
  });

  const sparkline = $derived.by(() => {
    if (!trajectory) return null;
    const pts = trajectory.seasons.filter((s) => s.average !== null);
    if (pts.length < 2) return null;
    const w = 132;
    const h = 32;
    const pad = 4;
    const values = pts.map((p) => p.average as number);
    const min = Math.max(0, Math.min(...values) - 0.4);
    const max = Math.min(10, Math.max(...values) + 0.4);
    const range = Math.max(0.5, max - min);
    const coords = pts.map((p, idx) => {
      const x = pad + (idx / (pts.length - 1)) * (w - pad * 2);
      const y = h - pad - (((p.average as number) - min) / range) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const last = pts[pts.length - 1]!;
    return {
      points: coords.join(' '),
      label: `Season averages from S${pts[0]!.season} (${pts[0]!.average?.toFixed(1)}) to S${last.season} (${last.average?.toFixed(1)})`,
    };
  });

  const hasRatedSpecials = $derived(
    Boolean(trajectory?.specials.some((ep) => ep.rating !== null && ep.votes > 0)),
  );
  const hasVisibleSeries = $derived(
    tmdbType === 'tv' &&
      Boolean(
        (showData && showData.confidence !== 'missing') ||
          (trajectory && (trajectory.seasons.some((s) => s.ratedCount > 0) || hasRatedSpecials)),
      ),
  );
  const hasVisibleFilm = $derived(
    tmdbType === 'movie' &&
      Boolean((filmData && filmData.confidence !== 'missing') || filmComments.length > 0),
  );
</script>

{#if hasVisibleSeries}
  <section class="sg-teaser" aria-label={`Series Graph community feedback for ${title}`}>
    <div class="sg-teaser-top">
      <div class="sg-teaser-score">
        <SeriesAttribution kind="series" url={showData?.url ?? null} compact={true} />
        {#if showData?.rating !== null && showData?.rating !== undefined && showData.votes > 0}
          <span class="sg-teaser-rating">
            <strong>{showData.rating.toFixed(1)}/10</strong>
            <span class="sg-teaser-votes">({showData.votes.toLocaleString()} community votes)</span>
          </span>
        {/if}
      </div>

      {#if onOpenEpisodes && trajectory && (trajectory.seasons.length > 0 || hasRatedSpecials)}
        <button type="button" class="btn btn-ghost sg-open-episodes-btn" onclick={onOpenEpisodes}>
          Episode ratings
        </button>
      {/if}
    </div>

    {#if trajectory?.verdict || sparkline}
      <div class="sg-teaser-row">
        {#if trajectory?.verdict}
          <p class="sg-teaser-verdict">{trajectory.verdict}</p>
        {/if}
        {#if sparkline}
          <svg
            class="sg-sparkline"
            viewBox="0 0 132 32"
            width="132"
            height="32"
            role="img"
            aria-label={sparkline.label}
          >
            <polyline points={sparkline.points} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        {/if}
      </div>
    {/if}
  </section>
{:else if hasVisibleFilm}
  <section class="sg-teaser sg-teaser-film" aria-label={`Films Graph community feedback for ${title}`}>
    <div class="sg-teaser-top">
      <div class="sg-teaser-score">
        <SeriesAttribution kind="film" url={filmData?.url ?? null} compact={true} />
        {#if filmData?.rating !== null && filmData?.rating !== undefined && filmData.votes > 0}
          <span class="sg-teaser-rating">
            <strong>{filmData.rating.toFixed(1)}/10</strong>
            <span class="sg-teaser-votes">({filmData.votes.toLocaleString()} community votes)</span>
          </span>
        {/if}
      </div>

      {#if filmComments.length > 0}
        <button
          type="button"
          class="btn btn-ghost sg-open-episodes-btn"
          aria-expanded={filmCommentsOpen ? 'true' : 'false'}
          onclick={() => (filmCommentsOpen = !filmCommentsOpen)}
        >
          {filmCommentsOpen ? 'Hide comments' : `Member comments (${filmComments.length})`}
        </button>
      {/if}
    </div>

    {#if filmCommentsOpen && filmComments.length > 0}
      <CommentThread
        comments={filmComments}
        attributionUrl={filmData?.url ?? null}
        kind="film"
        heading="Member comments"
        defaultCollapsedSpoilers={true}
      />
    {/if}
  </section>
{/if}
