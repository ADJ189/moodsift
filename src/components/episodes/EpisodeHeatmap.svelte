<script lang="ts">
  import { HEATMAP_THEMES, type HeatmapThemeId } from '../../lib/heatmap-theme';
  import type { SeriesGraphEpisode } from '../../lib/series-graph';
  import {
    buildHeatmapGrid,
    classifyBand,
    classifyRatingValue,
    formatBandLabel,
    HEATMAP_BANDS,
    isThinEpisode,
    type HeatmapOrientation,
    type TrajectorySummary,
  } from '../../lib/series-trajectory';

  interface Props {
    summary: TrajectorySummary;
    activeEpisode: SeriesGraphEpisode | null;
    orientation: HeatmapOrientation;
    selectedSeason: number | null;
    heatmapTheme: HeatmapThemeId;
    onChangeOrientation: (next: HeatmapOrientation) => void;
    onSelectSeason: (season: number | null) => void;
    onSelectEpisode: (ep: SeriesGraphEpisode, el?: HTMLElement) => void;
    onChangeTheme: (next: HeatmapThemeId) => void;
  }

  let {
    summary,
    activeEpisode,
    orientation,
    selectedSeason,
    heatmapTheme,
    onChangeOrientation,
    onSelectSeason,
    onSelectEpisode,
    onChangeTheme,
  }: Props = $props();

  let viewMode = $state<'matrix' | 'table'>('matrix');
  let focusRow = $state(0);
  let focusCol = $state(0);
  let focusedEpisodeKey = $state<string | null>(null);
  let hlRow = $state<number | null>(null);
  let hlCol = $state<number | null>(null);
  let gridEl = $state<HTMLElement | null>(null);

  const grid = $derived(buildHeatmapGrid(summary, orientation, selectedSeason));

  function isRenderedCell(ep: SeriesGraphEpisode | null): ep is SeriesGraphEpisode {
    return Boolean(ep && ep.rating !== null && ep.votes > 0);
  }

  function episodeKey(ep: SeriesGraphEpisode): string {
    return `${ep.season}:${ep.episode}`;
  }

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
    const label = formatBandLabel(classifyBand(ep));
    return isThinEpisode(ep) ? `${label}, low votes` : label;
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

  function clearCrosshair() {
    hlRow = null;
    hlCol = null;
  }

  function handleTableFocusOut(e: FocusEvent) {
    const target = e.currentTarget as HTMLElement | null;
    const next = e.relatedTarget as Node | null;
    if (!target || !next || !target.contains(next)) clearCrosshair();
  }
  function handleThemeKeydown(e: KeyboardEvent, idx: number) {
    const len = HEATMAP_THEMES.length;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = HEATMAP_THEMES[nextIdx];
    if (!target) return;
    onChangeTheme(target.id);
    const group = (e.currentTarget as HTMLElement).closest('[role="radiogroup"]');
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIdx]?.focus();
  }
</script>

<section class="ep-section ep-heatmap-section" aria-label="Episode ratings heatmap">
  <div class="ep-section-head ep-heatmap-toolbar">
    <div>
      <h2>Episode heatmap</h2>
      <p class="ep-section-note">
        {orientation === 'seasons-columns' ? 'Seasons across top, episodes down' : 'Seasons as rows, watch order left-to-right'}
      </p>
    </div>

    <div class="ep-controls" role="group" aria-label="Heatmap controls">
      <div class="ep-theme-picker" role="radiogroup" aria-label="Heatmap colour theme">
        {#each HEATMAP_THEMES as theme, idx (theme.id)}
          <button
            type="button"
            role="radio"
            class="ep-theme-btn"
            tabindex={heatmapTheme === theme.id ? 0 : -1}
            aria-checked={heatmapTheme === theme.id ? 'true' : 'false'}
            onclick={() => onChangeTheme(theme.id)}
            onkeydown={(ev) => handleThemeKeydown(ev, idx)}
          >
            <span class="ep-theme-dots" aria-hidden="true">
              {#each theme.swatch as dot, di (di)}
                <i style={`background:${dot}`}></i>
              {/each}
            </span>
            <span>{theme.label}</span>
          </button>
        {/each}
      </div>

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
    {#each HEATMAP_BANDS as band (band.id)}
      <li
        class="ep-legend-item"
        title={`${band.label}: ${band.rangeLabel}`}
        aria-label={`${band.label} (${band.rangeLabel})`}
      >
        <span class={['ep-legend-dot', `ep-band-${band.id}`]} aria-hidden="true"></span>
        <span>{band.label}</span>
      </li>
    {/each}
    <li class="ep-legend-item" title="Under 25 community votes; excluded from averages and Top Rated">
      <span class="ep-legend-dot ep-legend-dot-thin" aria-hidden="true"></span>
      <span>Low votes (&lt; 25)</span>
    </li>
  </ul>

  {#if viewMode === 'matrix'}
    <div
      class="ep-matrix-scroll"
      bind:this={gridEl}
      style={`--ep-col-count: ${grid.columnHeaders.length}; --season-count: ${activeSeasonsList.length};`}
    >
      <table
        class="ep-matrix"
        role="grid"
        aria-label="Community episode ratings matrix"
        data-crosshair-active={hlRow !== null && hlCol !== null ? 'true' : 'false'}
        onpointerleave={clearCrosshair}
        onfocusout={handleTableFocusOut}
      >
        <thead>
          <tr>
            <th scope="col" class="ep-sticky-corner">
              {orientation === 'seasons-columns' ? 'Ep' : 'Season'}
            </th>
            {#each grid.columnHeaders as col, cIdx (col)}
              <th scope="col" class={['ep-sticky-top', hlCol === cIdx && 'ep-axis-active']}>
                <span>{col}</span>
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
              <th scope="row" class={['ep-sticky-left', hlRow === rIdx && 'ep-axis-active']}>
                {grid.rowHeaders[rIdx]}
              </th>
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
                        cellBand(ep) === 'peak' && 'ep-cell-peak',
                        isThinEpisode(ep) && 'ep-cell-thin',
                        (hlRow === rIdx || hlCol === cIdx) && 'ep-cell-cross',
                        isSelected(ep) && 'ep-cell-selected',
                      ]}
                      aria-label={`Season ${ep.season} episode ${ep.episode}, ${ep.rating.toFixed(1)} out of 10, ${ep.votes} votes, ${bandText(ep)}`}
                      onpointerenter={() => {
                        hlRow = rIdx;
                        hlCol = cIdx;
                      }}
                      onfocus={() => {
                        hlRow = rIdx;
                        hlCol = cIdx;
                      }}
                      onclick={(ev) => {
                        focusRow = rIdx;
                        focusCol = cIdx;
                        focusedEpisodeKey = episodeKey(ep);
                        onSelectEpisode(ep, ev.currentTarget as HTMLElement);
                      }}
                      onkeydown={(ev) => handleCellKeydown(ev, rIdx, cIdx, ep)}
                    >
                      <span class="ep-cell-num">{ep.rating.toFixed(1)}</span>
                      {#if isThinEpisode(ep)}
                        <span class="ep-thin-dot" aria-hidden="true"></span>
                      {/if}
                    </button>
                  {:else}
                    <span
                      class="ep-cell ep-cell-empty"
                      aria-label={`${grid.rowHeaders[rIdx]} ${grid.columnHeaders[cIdx]} unrated`}
                    ></span>
                  {/if}
                </td>
              {/each}
              {#if orientation === 'seasons-rows'}
                <td class="ep-row-avg">
                  {#if rowSeasonAvg(rIdx) !== null}
                    <span>{rowSeasonAvg(rIdx)?.toFixed(1)}</span>
                    <span class={['ep-row-avg-bar', `ep-band-${classifyRatingValue(rowSeasonAvg(rIdx))}`]} aria-hidden="true"></span>
                  {/if}
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
        {#if orientation === 'seasons-columns'}
          <tfoot>
            <tr class="ep-avg-row">
              <th scope="row" class="ep-avg-label">AVG.</th>
              {#each grid.columnHeaders as col, cIdx (`avg-${col}`)}
                <td class="ep-avg-cell">
                  {#if colSeasonAvg(cIdx) !== null}
                    <span>{colSeasonAvg(cIdx)?.toFixed(1)}</span>
                    <span class={['ep-avg-bar', `ep-band-${classifyRatingValue(colSeasonAvg(cIdx))}`]} aria-hidden="true"></span>
                  {/if}
                </td>
              {/each}
            </tr>
          </tfoot>
        {/if}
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
            <th scope="col">Band</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {#each activeSeasonsList as s (s.season)}
            {#each s.episodes as ep (`${ep.season}-${ep.episode}`)}
              <tr>
                <td>S{ep.season}</td>
                <td>E{ep.episode}</td>
                <td>{ep.rating !== null && ep.votes > 0 ? `${ep.rating.toFixed(1)}/10` : ''}</td>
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
