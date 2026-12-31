<script lang="ts">
  import type { SeriesGraphEpisode } from '../../lib/series-graph';
  import {
    buildHeatmapGrid,
    classifyBand,
    type HeatmapOrientation,
    type TrajectorySummary,
  } from '../../lib/series-trajectory';

  interface Props {
    summary: TrajectorySummary;
    activeEpisode: SeriesGraphEpisode | null;
    orientation: HeatmapOrientation;
    selectedSeason: number | null;
    onChangeOrientation: (next: HeatmapOrientation) => void;
    onSelectSeason: (season: number | null) => void;
    onSelectEpisode: (ep: SeriesGraphEpisode, el?: HTMLElement) => void;
  }

  let {
    summary,
    activeEpisode,
    orientation,
    selectedSeason,
    onChangeOrientation,
    onSelectSeason,
    onSelectEpisode,
  }: Props = $props();

  let viewMode = $state<'matrix' | 'table'>('matrix');
  let focusRow = $state(0);
  let focusCol = $state(0);
  let focusedEpisodeKey = $state<string | null>(null);
  let gridEl = $state<HTMLElement | null>(null);

  const grid = $derived(buildHeatmapGrid(summary, orientation, selectedSeason));

  function isRenderedCell(ep: SeriesGraphEpisode | null): ep is SeriesGraphEpisode {
    return Boolean(ep && ep.rating !== null && ep.votes > 0);
  }

  function episodeKey(ep: SeriesGraphEpisode): string {
    return `${ep.season}:${ep.episode}`;
  }

  // Reconcile roving tab stop whenever grid changes (axis inversion, season filter, summary update).
  const rovingCell = $derived.by(() => {
    if (focusedEpisodeKey) {
      for (let r = 0; r < grid.cells.length; r++) {
        const row = grid.cells[r]!;
        for (let c = 0; c < row.length; c++) {
          const ep = row[c] ?? null;
          if (isRenderedCell(ep) && episodeKey(ep) === focusedEpisodeKey) {
            return { row: r, col: c };
          }
        }
      }
    }
    const direct = grid.cells[focusRow]?.[focusCol] ?? null;
    if (isRenderedCell(direct)) return { row: focusRow, col: focusCol };
    for (let r = 0; r < grid.cells.length; r++) {
      const row = grid.cells[r]!;
      for (let c = 0; c < row.length; c++) {
        if (isRenderedCell(row[c] ?? null)) return { row: r, col: c };
      }
    }
    return { row: 0, col: 0 };
  });

  const seasonByNum = $derived.by(() => {
    const map = new Map<number, number | null>();
    for (const s of summary.seasons) map.set(s.season, s.average);
    return map;
  });

  const activeSeasonsList = $derived(
    selectedSeason !== null ? summary.seasons.filter((s) => s.season === selectedSeason) : summary.seasons,
  );

  function focusCell(r: number, c: number, dr = 0, dc = 0) {
    const rowCount = grid.cells.length;
    const colCount = grid.columnHeaders.length;
    if (rowCount === 0 || colCount === 0) return;

    let nr = Math.max(0, Math.min(rowCount - 1, r));
    let nc = Math.max(0, Math.min(colCount - 1, c));

    if (dr !== 0 || dc !== 0) {
      nr = r;
      nc = c;
      while (nr >= 0 && nr < rowCount && nc >= 0 && nc < colCount) {
        const candidate = grid.cells[nr]?.[nc] ?? null;
        if (isRenderedCell(candidate)) break;
        nr += dr;
        nc += dc;
      }
      if (nr < 0 || nr >= rowCount || nc < 0 || nc >= colCount) return;
    }

    const ep = grid.cells[nr]?.[nc] ?? null;
    if (!isRenderedCell(ep)) return;
    const btn = gridEl?.querySelector<HTMLButtonElement>(`[data-cell="${nr}-${nc}"]`);
    if (!btn) return;
    focusRow = nr;
    focusCol = nc;
    focusedEpisodeKey = episodeKey(ep);
    btn.focus();
  }

  function handleCellKeydown(e: KeyboardEvent, r: number, c: number, ep: SeriesGraphEpisode | null) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusCell(r, c + 1, 0, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCell(r, c - 1, 0, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusCell(r + 1, c, 1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusCell(r - 1, c, -1, 0);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusCell(r, 0, 0, 1);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusCell(r, grid.columnHeaders.length - 1, 0, -1);
    } else if ((e.key === 'Enter' || e.key === ' ') && ep) {
      e.preventDefault();
      onSelectEpisode(ep, e.currentTarget as HTMLElement);
    }
  }

  function isSelected(ep: SeriesGraphEpisode | null): boolean {
    if (!ep || !activeEpisode) return false;
    return ep.season === activeEpisode.season && ep.episode === activeEpisode.episode;
  }

  function bandText(ep: SeriesGraphEpisode): string {
    const b = classifyBand(ep);
    if (b === 'peak') return 'Peak';
    if (b === 'great') return 'Great';
    if (b === 'good') return 'Good';
    if (b === 'weaker') return 'Weaker';
    if (b === 'thin') return 'Low votes';
    return 'Unrated';
  }

  function colSeasonAvg(cIdx: number): number | null {
    const sNum = activeSeasonsList[cIdx]?.season;
    return sNum !== undefined ? (seasonByNum.get(sNum) ?? null) : null;
  }

  function rowSeasonAvg(rIdx: number): number | null {
    return activeSeasonsList[rIdx]?.average ?? null;
  }

  function cellBand(ep: SeriesGraphEpisode | null): string {
    return ep ? classifyBand(ep) : 'missing';
  }
</script>

<section class="ep-section" aria-label="Episode ratings heatmap">
  <div class="ep-section-head ep-heatmap-toolbar">
    <div>
      <h2>Episode heatmap</h2>
      <p class="ep-section-note">
        {orientation === 'seasons-columns' ? 'Seasons across top, episodes down' : 'Seasons as rows, watch order left-to-right'}
      </p>
    </div>

    <div class="ep-controls" role="group" aria-label="Heatmap controls">
      <button
        type="button"
        class="btn btn-ghost ep-control-btn"
        onclick={() =>
          onChangeOrientation(orientation === 'seasons-columns' ? 'seasons-rows' : 'seasons-columns')}
      >
        Invert axis
      </button>
      <button
        type="button"
        class="btn btn-ghost ep-control-btn"
        aria-pressed={viewMode === 'table' ? 'true' : 'false'}
        onclick={() => (viewMode = viewMode === 'matrix' ? 'table' : 'matrix')}
      >
        {viewMode === 'matrix' ? 'Table view' : 'Grid view'}
      </button>
    </div>
  </div>

  {#if summary.seasons.length > 1}
    <div class="ep-season-chips" role="group" aria-label="Filter by season">
      <button
        type="button"
        class={['ep-chip', selectedSeason === null && 'active']}
        aria-pressed={selectedSeason === null ? 'true' : 'false'}
        onclick={() => onSelectSeason(null)}
      >
        All seasons
      </button>
      {#each summary.seasons as s (s.season)}
        <button
          type="button"
          class={['ep-chip', selectedSeason === s.season && 'active']}
          aria-pressed={selectedSeason === s.season ? 'true' : 'false'}
          onclick={() => onSelectSeason(s.season)}
        >
          S{s.season}
        </button>
      {/each}
    </div>
  {/if}

  <ul class="ep-legend" aria-label="Rating bands">
    <li class="ep-legend-item"><span class="ep-swatch ep-band-weaker" aria-hidden="true"></span>Weaker (&lt; 6.8)</li>
    <li class="ep-legend-item"><span class="ep-swatch ep-band-good" aria-hidden="true"></span>Good (6.8–7.7)</li>
    <li class="ep-legend-item"><span class="ep-swatch ep-band-great" aria-hidden="true"></span>Great (7.8–8.7)</li>
    <li class="ep-legend-item"><span class="ep-swatch ep-band-peak" aria-hidden="true"></span>Peak (8.8+)</li>
    <li class="ep-legend-item"><span class="ep-swatch ep-band-thin" aria-hidden="true"></span>Low votes (&lt; 25)</li>
  </ul>

  {#if viewMode === 'matrix'}
    <div class="ep-matrix-scroll" bind:this={gridEl}>
      <table class="ep-matrix" role="grid" aria-label="Community episode ratings matrix">
        <thead>
          <tr>
            <th scope="col" class="ep-sticky-corner">
              {orientation === 'seasons-columns' ? 'Ep' : 'Season'}
            </th>
            {#each grid.columnHeaders as col, cIdx (col)}
              <th scope="col" class="ep-sticky-top">
                <span>{col}</span>
                {#if orientation === 'seasons-columns' && colSeasonAvg(cIdx) !== null}
                  <span class="ep-head-avg">{colSeasonAvg(cIdx)?.toFixed(1)}</span>
                {/if}
              </th>
            {/each}
            {#if orientation === 'seasons-rows'}
              <th scope="col" class="ep-sticky-top">Avg</th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each grid.cells as row, rIdx (`row-${rIdx}`)}
            <tr>
              <th scope="row" class="ep-sticky-left">{grid.rowHeaders[rIdx]}</th>
              {#each row as ep, cIdx (`cell-${rIdx}-${cIdx}`)}
                <td class="ep-td">
                  {#if ep && ep.rating !== null && ep.votes > 0}
                    <button
                      type="button"
                      data-cell={`${rIdx}-${cIdx}`}
                      tabindex={rIdx === rovingCell.row && cIdx === rovingCell.col ? 0 : -1}
                      class={[
                        'ep-cell',
                        `ep-band-${cellBand(ep)}`,
                        isSelected(ep) && 'ep-cell-selected',
                      ]}
                      aria-label={`Season ${ep.season} episode ${ep.episode}, ${ep.rating.toFixed(1)} out of 10, ${ep.votes} votes, ${bandText(ep)}`}
                      onclick={(ev) => {
                        focusRow = rIdx;
                        focusCol = cIdx;
                        focusedEpisodeKey = episodeKey(ep);
                        onSelectEpisode(ep, ev.currentTarget as HTMLElement);
                      }}
                      onkeydown={(ev) => handleCellKeydown(ev, rIdx, cIdx, ep)}
                    >
                      <span class="ep-cell-num">{ep.rating.toFixed(1)}</span>
                      {#if cellBand(ep) === 'thin'}
                        <span class="ep-thin-dot" aria-hidden="true"></span>
                      {/if}
                    </button>
                  {:else}
                    <span
                      class="ep-cell ep-cell-empty"
                      aria-label={`${grid.rowHeaders[rIdx]} ${grid.columnHeaders[cIdx]} unrated`}
                    >
                      —
                    </span>
                  {/if}
                </td>
              {/each}
              {#if orientation === 'seasons-rows'}
                <td class="ep-row-avg">{rowSeasonAvg(rIdx) !== null ? rowSeasonAvg(rIdx)?.toFixed(1) : '—'}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else}
    <div class="ep-table-scroll">
      <table class="ep-data-table">
        <thead>
          <tr>
            <th scope="col">Season</th>
            <th scope="col">Episode</th>
            <th scope="col">Rating</th>
            <th scope="col">Votes</th>
            <th scope="col">Confidence</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {#each activeSeasonsList as s (s.season)}
            {#each s.episodes as ep (`${ep.season}-${ep.episode}`)}
              <tr>
                <td>S{ep.season}</td>
                <td>E{ep.episode}</td>
                <td>{ep.rating !== null && ep.votes > 0 ? `${ep.rating.toFixed(1)}/10` : '—'}</td>
                <td>{ep.votes.toLocaleString()}</td>
                <td>{bandText(ep)}</td>
                <td>
                  <button
                    type="button"
                    class="btn-text ep-table-open"
                    onclick={(ev) => onSelectEpisode(ep, ev.currentTarget as HTMLElement)}
                  >
                    Open
                  </button>
                </td>
              </tr>
            {/each}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>
