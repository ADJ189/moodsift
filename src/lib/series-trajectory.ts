// src/lib/series-trajectory.ts
//
// Pure deterministic trajectory analysis, plain-word rating bands, peaks/dips,
// Season 0 separation, and heatmap matrix builder (columns default + invert).
// Zero Svelte imports, zero LLM involvement, Node 26 strip-only safe.

import type { SeriesGraphEpisode } from './series-graph.ts';

export type RatingBand = 'weak' | 'bad' | 'average' | 'good' | 'great' | 'awesome' | 'peak' | 'missing';
export type HeatmapOrientation = 'seasons-columns' | 'seasons-rows';

export interface BandMeta {
  readonly id: Exclude<RatingBand, 'missing'>;
  readonly label: string;
  readonly rangeLabel: string;
}

/** Ordered best -> worst for the single-row dot legend. */
export const HEATMAP_BANDS: readonly BandMeta[] = [
  { id: 'peak', label: 'Peak', rangeLabel: '9.7–10' },
  { id: 'awesome', label: 'Awesome', rangeLabel: '9.0–< 9.7' },
  { id: 'great', label: 'Great', rangeLabel: '8.0–< 9.0' },
  { id: 'good', label: 'Good', rangeLabel: '7.0–< 8.0' },
  { id: 'average', label: 'Average', rangeLabel: '6.0–< 7.0' },
  { id: 'bad', label: 'Bad', rangeLabel: '5.0–< 6.0' },
  { id: 'weak', label: 'Weak', rangeLabel: '< 5.0' },
];

export interface SeasonStats {
  readonly season: number;
  readonly average: number | null;
  readonly totalVotes: number;
  readonly ratedCount: number;
  readonly usableCount: number;
  readonly minEpisode: SeriesGraphEpisode | null;
  readonly maxEpisode: SeriesGraphEpisode | null;
  readonly episodes: readonly SeriesGraphEpisode[];
}

export interface TrajectorySummary {
  readonly verdict: string | null;
  readonly seasons: readonly SeasonStats[];
  readonly specials: readonly SeriesGraphEpisode[];
  readonly bestEpisode: SeriesGraphEpisode | null;
  readonly weakestEpisode: SeriesGraphEpisode | null;
  readonly topRatedEpisodes: readonly SeriesGraphEpisode[];
  readonly overallAverage: number | null;
  readonly bestSeason: SeasonStats | null;
  readonly dipSeason: SeasonStats | null;
  readonly finaleDelta: number | null;
  readonly finaleDeltaFrom: SeriesGraphEpisode | null;
  readonly finaleDeltaTo: SeriesGraphEpisode | null;
  readonly maxEpisodeNumber: number;
  readonly totalCells: number;
  readonly suggestSingleSeason: boolean;
  readonly shouldDefaultSingleSeason: boolean;
}

export interface HeatmapGrid {
  readonly columnHeaders: readonly string[];
  readonly rowHeaders: readonly string[];
  readonly cells: readonly (readonly (SeriesGraphEpisode | null)[])[];
}

function isUsable(ep: SeriesGraphEpisode): boolean {
  return (ep.confidence === 'settled' || ep.confidence === 'indicative') && ep.rating !== null;
}

export function isThinEpisode(ep: SeriesGraphEpisode): boolean {
  return ep.confidence === 'thin';
}

export function classifyRatingValue(rating: number | null): RatingBand {
  if (rating === null || !Number.isFinite(rating)) return 'missing';
  if (rating >= 9.7) return 'peak';
  if (rating >= 9.0) return 'awesome';
  if (rating >= 8.0) return 'great';
  if (rating >= 7.0) return 'good';
  if (rating >= 6.0) return 'average';
  if (rating >= 5.0) return 'bad';
  return 'weak';
}

/** Moodsift's 7-band scale. Thin episodes keep their rating band colour;
 * thin confidence is conveyed separately via `isThinEpisode(ep)`. */
export function classifyBand(ep: SeriesGraphEpisode): RatingBand {
  if (ep.confidence === 'missing' || ep.rating === null) return 'missing';
  return classifyRatingValue(ep.rating);
}

export function formatBandLabel(band: RatingBand): string {
  if (band === 'peak') return 'Peak';
  if (band === 'awesome') return 'Awesome';
  if (band === 'great') return 'Great';
  if (band === 'good') return 'Good';
  if (band === 'average') return 'Average';
  if (band === 'bad') return 'Bad';
  if (band === 'weak') return 'Weak';
  return 'Unrated';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeVerdict(
  scoredSeasons: readonly SeasonStats[],
  totalSeasonCount: number,
  bestSeason: SeasonStats | null,
  dipSeason: SeasonStats | null,
  finaleDelta: number | null,
): string | null {
  if (scoredSeasons.length === 0) return null;

  if (scoredSeasons.length === 1) {
    if (totalSeasonCount > 1) return null;
    const s = scoredSeasons[0]!;
    if (s.usableCount < 3 || s.average === null) return null;
    if (finaleDelta !== null && finaleDelta >= 0.7) return 'Builds across the season to a stronger finish';
    if (finaleDelta !== null && finaleDelta <= -0.7) return 'Starts strong and fades toward the finale';
    return 'Steady single-season run';
  }

  const first = scoredSeasons[0]!;
  const last = scoredSeasons[scoredSeasons.length - 1]!;
  const firstAvg = first.average ?? 0;
  const lastAvg = last.average ?? 0;
  const avgs = scoredSeasons.map((s) => s.average ?? 0);
  const spread = Math.max(...avgs) - Math.min(...avgs);

  if (spread < 0.35) {
    return 'Consistent throughout';
  }

  // Dip-then-recovery only fires when a middle season is clearly lower AND
  // the following season recovers meaningfully.
  if (scoredSeasons.length >= 3 && dipSeason && dipSeason.average !== null) {
    const idx = scoredSeasons.findIndex((s) => s.season === dipSeason.season);
    if (idx > 0 && idx < scoredSeasons.length - 1) {
      const prev = scoredSeasons[idx - 1]!;
      const next = scoredSeasons[idx + 1]!;
      if (
        prev.average !== null &&
        next.average !== null &&
        prev.average - dipSeason.average >= 0.45 &&
        next.average - dipSeason.average >= 0.45
      ) {
        return `Season ${dipSeason.season} dips, then rebounds in season ${next.season}`;
      }
    }
  }

  if (lastAvg - firstAvg >= 0.5 && bestSeason?.season === last.season) {
    return 'Improves as it goes — strongest in the final season';
  }

  if (firstAvg - lastAvg >= 0.6 && bestSeason && bestSeason.season <= Math.ceil(scoredSeasons.length / 2)) {
    return `Peaks in season ${bestSeason.season}, dips later`;
  }

  if (bestSeason && bestSeason.season !== first.season && bestSeason.season !== last.season) {
    return `Peaks in season ${bestSeason.season}`;
  }

  if (lastAvg - firstAvg >= 0.4) {
    return 'Gets stronger over time';
  }

  if (firstAvg - lastAvg >= 0.4) {
    return 'Earlier seasons rate higher';
  }

  return 'Consistent with mild swings';
}

export function analyzeSeriesTrajectory(episodes: readonly SeriesGraphEpisode[]): TrajectorySummary {
  const specials: SeriesGraphEpisode[] = [];
  const bySeason = new Map<number, SeriesGraphEpisode[]>();

  for (const ep of episodes) {
    if (ep.season === 0) {
      specials.push(ep);
      continue;
    }
    const list = bySeason.get(ep.season);
    if (list) list.push(ep);
    else bySeason.set(ep.season, [ep]);
  }

  specials.sort((a, b) => a.episode - b.episode);

  const seasonNumbers = [...bySeason.keys()].sort((a, b) => a - b);
  let maxEpisodeNumber = 0;
  const usableEpisodes: SeriesGraphEpisode[] = [];

  const seasons: SeasonStats[] = seasonNumbers.map((season) => {
    const eps = [...(bySeason.get(season) ?? [])].sort((a, b) => a.episode - b.episode);
    for (const ep of eps) {
      if (ep.episode > maxEpisodeNumber) maxEpisodeNumber = ep.episode;
      if (isUsable(ep)) usableEpisodes.push(ep);
    }
    const usable = eps.filter(isUsable);
    const usableSorted = [...usable].sort((a, b) => {
      const diff = (b.rating ?? 0) - (a.rating ?? 0);
      return diff !== 0 ? diff : b.votes - a.votes;
    });
    const ratedCount = eps.filter((ep) => ep.rating !== null && ep.votes > 0).length;
    const totalVotes = eps.reduce((sum, ep) => sum + ep.votes, 0);
    const average =
      usable.length > 0
        ? round2(usable.reduce((sum, ep) => sum + (ep.rating ?? 0), 0) / usable.length)
        : null;
    return {
      season,
      average,
      totalVotes,
      ratedCount,
      usableCount: usable.length,
      minEpisode: usableSorted.length > 0 ? usableSorted[usableSorted.length - 1] ?? null : null,
      maxEpisode: usableSorted[0] ?? null,
      episodes: eps,
    };
  });

  const sortedByRating = [...usableEpisodes].sort((a, b) => {
    const diff = (b.rating ?? 0) - (a.rating ?? 0);
    return diff !== 0 ? diff : b.votes - a.votes;
  });
  const bestEpisode = sortedByRating[0] ?? null;
  const weakestEpisode = sortedByRating.length > 1 ? sortedByRating[sortedByRating.length - 1] ?? null : null;
  const topRatedEpisodes = sortedByRating.slice(0, 6);
  const overallAverage =
    usableEpisodes.length > 0
      ? round2(usableEpisodes.reduce((sum, ep) => sum + (ep.rating ?? 0), 0) / usableEpisodes.length)
      : null;

  const scoredSeasons = seasons.filter((s) => s.average !== null && s.usableCount >= 2);
  const seasonPool = scoredSeasons.length > 0 ? scoredSeasons : seasons.filter((s) => s.average !== null);
  const sortedSeasons = [...seasonPool].sort((a, b) => (b.average ?? 0) - (a.average ?? 0));
  const bestSeason = sortedSeasons[0] ?? null;
  const dipSeason = sortedSeasons.length > 1 ? sortedSeasons[sortedSeasons.length - 1] ?? null : null;

  let finaleDelta: number | null = null;
  let finaleDeltaFrom: SeriesGraphEpisode | null = null;
  let finaleDeltaTo: SeriesGraphEpisode | null = null;
  if (usableEpisodes.length >= 2) {
    const sortedChrono = [...usableEpisodes].sort((a, b) =>
      a.season !== b.season ? a.season - b.season : a.episode - b.episode,
    );
    const firstUsable = sortedChrono[0]!;
    const lastUsable = sortedChrono[sortedChrono.length - 1]!;
    if (firstUsable.rating !== null && lastUsable.rating !== null) {
      finaleDelta = round2(lastUsable.rating - firstUsable.rating);
      finaleDeltaFrom = firstUsable;
      finaleDeltaTo = lastUsable;
    }
  }

  const totalCells = seasons.length * maxEpisodeNumber;

  return {
    verdict: computeVerdict(seasonPool, seasons.length, bestSeason, dipSeason, finaleDelta),
    seasons,
    specials,
    bestEpisode,
    weakestEpisode,
    topRatedEpisodes,
    overallAverage,
    bestSeason,
    dipSeason,
    finaleDelta,
    finaleDeltaFrom,
    finaleDeltaTo,
    maxEpisodeNumber,
    totalCells,
    suggestSingleSeason: seasons.length > 8 || maxEpisodeNumber > 25,
    shouldDefaultSingleSeason: totalCells > 400 || maxEpisodeNumber > 30 || seasons.length > 20,
  };
}

/** Picks the best default season for massive shows: highest usableCount,
 * tie-breaking toward the latest season. Falls back to ratedCount, then latest. */
export function pickDefaultSeason(seasons: readonly SeasonStats[]): number | null {
  if (seasons.length === 0) return null;
  let best = seasons[0]!;
  for (let i = 1; i < seasons.length; i++) {
    const s = seasons[i]!;
    if (
      s.usableCount > best.usableCount ||
      (s.usableCount === best.usableCount && s.ratedCount > best.ratedCount) ||
      (s.usableCount === best.usableCount && s.ratedCount === best.ratedCount && s.season > best.season)
    ) {
      best = s;
    }
  }
  return best.season;
}

/**
 * Builds the 2D matrix for EpisodeHeatmap.
 * - Default `'seasons-columns'`: seasons across the top row, episodes top-to-bottom.
 * - Inverted `'seasons-rows'`: seasons as rows, episodes left-to-right.
 */
export function buildHeatmapGrid(
  summary: TrajectorySummary,
  orientation: HeatmapOrientation = 'seasons-columns',
  filterSeason: number | null = null,
): HeatmapGrid {
  const activeSeasons =
    filterSeason !== null
      ? summary.seasons.filter((s) => s.season === filterSeason)
      : summary.seasons;

  if (activeSeasons.length === 0) {
    return { columnHeaders: [], rowHeaders: [], cells: [] };
  }

  const maxEp = activeSeasons.reduce(
    (max, s) => s.episodes.reduce((m, e) => (e.episode > m ? e.episode : m), max),
    0,
  );
  const seasonMaps = activeSeasons.map((s) => {
    const m = new Map<number, SeriesGraphEpisode>();
    for (const ep of s.episodes) m.set(ep.episode, ep);
    return m;
  });

  if (orientation === 'seasons-columns') {
    const columnHeaders = activeSeasons.map((s) => `S${s.season}`);
    const rowHeaders = Array.from({ length: maxEp }, (_, i) => `E${i + 1}`);
    const cells = rowHeaders.map((_, rowIdx) => {
      const epNum = rowIdx + 1;
      return seasonMaps.map((m) => m.get(epNum) ?? null);
    });
    return { columnHeaders, rowHeaders, cells };
  }

  const columnHeaders = Array.from({ length: maxEp }, (_, i) => `E${i + 1}`);
  const rowHeaders = activeSeasons.map((s) => `S${s.season}`);
  const cells = seasonMaps.map((m) =>
    columnHeaders.map((_, colIdx) => m.get(colIdx + 1) ?? null),
  );
  return { columnHeaders, rowHeaders, cells };
}
