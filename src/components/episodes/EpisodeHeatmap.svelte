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

  const MAX_INITIAL_CELLS = 600;
  const STRIP_CHUNK_EPISODES = 200;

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
  let focusStripIdx = $state(0);
  let focusedEpisodeKey = $state<string | null>(null);
  let gridEl = $state<HTMLElement | null>(null);
  let tableEl = $state<HTMLTableElement | null>(null);
  let chipsEl = $state<HTMLElement | null>(null);

  // Chunking state resets when a different show summary loads.
  let loadedSeasonChunks = $state(0);
  let loadedStripCount = $state(STRIP_CHUNK_EPISODES);
  let prevSummaryRef: TrajectorySummary | null = null;
  let prevSelectedSeason: number | null = null;

  // Non-reactive imperative crosshair state (O(R+C), zero Svelte grid re-renders).
  let hlRow: number | null = null;
  let hlCol: number | null = null;
  let cachedRowEls: HTMLButtonElement[][] = [];
  let cachedColEls: HTMLButtonElement[][] = [];
  let cachedRowHeaders: (HTMLElement | null)[] = [];
  let cachedColHeaders: (HTMLElement | null)[] = [];

  $effect(() => {
    if (prevSummaryRef !== summary) {
      prevSummaryRef = summary;
      const maxEp = Math.max(1, summary.maxEpisodeNumber);
      loadedSeasonChunks = Math.max(1, Math.min(10, Math.floor(MAX_INITIAL_CELLS / maxEp)));
      loadedStripCount = STRIP_CHUNK_EPISODES;
      focusRow = 0;
      focusCol = 0;
      focusStripIdx = 0;
      focusedEpisodeKey = null;
    }
  });

  const allActiveSeasons = $derived(
    selectedSeason !== null ? summary.seasons.filter((s) => s.season === selectedSeason) : summary.seasons,
  );

  const isSingleSeasonStrip = $derived(allActiveSeasons.length === 1);

  const needsSeasonChunking = $derived(
    selectedSeason === null && !isSingleSeasonStrip && summary.totalCells > MAX_INITIAL_CELLS,
  );

  const displayedSeasons = $derived(
    needsSeasonChunking
      ? allActiveSeasons.slice(0, Math.max(1, loadedSeasonChunks))
      : allActiveSeasons,
  );

  const remainingSeasonCount = $derived(Math.max(0, allActiveSeasons.length - displayedSeasons.length));

  const gridSummary = $derived<TrajectorySummary>(
    needsSeasonChunking && displayedSeasons.length < allActiveSeasons.length
      ? { ...summary, seasons: displayedSeasons }
      : summary,
  );

  const grid = $derived(
    isSingleSeasonStrip || viewMode !== 'matrix'
      ? { columnHeaders: [], rowHeaders: [], cells: [] }
      : buildHeatmapGrid(gridSummary, orientation, selectedSeason),
  );

  const isHybridBoxed = $derived(grid.rowHeaders.length > 25);

  const emptyRows = $derived(
    grid.cells.map((row) => row.every((ep) => !isRenderedCell(ep))),
  );

  // Single-season strip preserves episode numbers (gaps rendered blank, never renumbered).
  const singleSeason = $derived(isSingleSeasonStrip ? allActiveSeasons[0] ?? null : null);

  const stripMaxEp = $derived.by(() => {
    if (!singleSeason) return 0;
    return singleSeason.episodes.reduce((m, ep) => (ep.episode > m ? ep.episode : m), 0);
  });

  const stripEpisodeMap = $derived.by(() => {
    const map = new Map<number, SeriesGraphEpisode>();
    if (singleSeason) {
      for (const ep of singleSeason.episodes) map.set(ep.episode, ep);
    }
    return map;
  });

  const displayedStripMax = $derived(
    stripMaxEp > MAX_INITIAL_CELLS ? Math.min(stripMaxEp, loadedStripCount) : stripMaxEp,
  );

  const remainingStripCount = $derived(Math.max(0, stripMaxEp - displayedStripMax));

  const stripItems = $derived.by(() => {
    if (!singleSeason) return [] as { epNum: number; ep: SeriesGraphEpisode | null }[];
    const items: { epNum: number; ep: SeriesGraphEpisode | null }[] = [];
    for (let epNum = 1; epNum <= displayedStripMax; epNum++) {
      items.push({ epNum, ep: stripEpisodeMap.get(epNum) ?? null });
    }
    return items;
  });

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

  const rovingStripIdx = $derived.by(() => {
    const direct = stripItems[focusStripIdx]?.ep ?? null;
    if (isRenderedCell(direct)) return focusStripIdx;
    const hit = stripItems.findIndex((it) => isRenderedCell(it.ep));
    return hit >= 0 ? hit : 0;
  });

  const seasonByNum = $derived.by(() => {
    const map = new Map<number, number | null>();
    for (const s of summary.seasons) map.set(s.season, s.average);
    return map;
  });

  // Cache row/col DOM button & header references whenever the rendered grid updates.
  $effect(() => {
    // Depend on tableEl, grid, and orientation so cache rebuilds cleanly.
    const table = tableEl;
    const rowCount = grid.cells.length;
    const colCount = grid.columnHeaders.length;
    void orientation;
    hlRow = null;
    hlCol = null;
    cachedRowEls = Array.from({ length: rowCount }, () => []);
    cachedColEls = Array.from({ length: colCount }, () => []);
    cachedRowHeaders = Array.from({ length: rowCount }, () => null);
    cachedColHeaders = Array.from({ length: colCount }, () => null);
    if (!table || viewMode !== 'matrix' || isSingleSeasonStrip) return;

    const topHeaders = table.querySelectorAll<HTMLElement>('thead th.ep-col-hdr');
    for (let c = 0; c < topHeaders.length && c < colCount; c++) {
      cachedColHeaders[c] = topHeaders[c] ?? null;
    }
    const leftHeaders = table.querySelectorAll<HTMLElement>('tbody th.ep-sticky-left');
    for (let r = 0; r < leftHeaders.length && r < rowCount; r++) {
      cachedRowHeaders[r] = leftHeaders[r] ?? null;
    }
    const btns = table.querySelectorAll<HTMLButtonElement>('button.ep-cell[data-r][data-c]');
    for (const btn of btns) {
      const r = Number(btn.dataset.r);
      const c = Number(btn.dataset.c);
      if (Number.isInteger(r) && Number.isInteger(c)) {
        cachedRowEls[r]?.push(btn);
        cachedColEls[c]?.push(btn);
      }
    }
    table.dataset.crosshairActive = 'false';
  });

  // Keep focus sane if filtering hides a previously focused episode cell.
  $effect(() => {
    const nextSeason = selectedSeason;
    const wasFiltered = prevSelectedSeason !== nextSeason;
    prevSelectedSeason = nextSeason;
    if (!wasFiltered || typeof document === 'undefined') return;
    const active = document.activeElement;
    if (active && active !== document.body && !gridEl?.contains(active)) return;
    if (focusedEpisodeKey) {
      const inCurrent =
        nextSeason === null ||
        summary.seasons.some(
          (s) => s.season === nextSeason && s.episodes.some((ep) => episodeKey(ep) === focusedEpisodeKey),
        );
      if (!inCurrent) {
        queueMicrotask(() => {
          const targetChip = chipsEl?.querySelector<HTMLButtonElement>('.ep-chip.active');
          targetChip?.focus();
        });
      }
    }
  });

  function applyCrosshair(nextRow: number | null, nextCol: number | null) {
    if (nextRow === hlRow && nextCol === hlCol) return;
    if (hlRow !== null) {
      cachedRowHeaders[hlRow]?.classList.remove('ep-axis-active');
      const prevCells = cachedRowEls[hlRow];
      if (prevCells) for (const el of prevCells) el.classList.remove('ep-cell-cross');
    }
    if (hlCol !== null) {
      cachedColHeaders[hlCol]?.classList.remove('ep-axis-active');
      const prevCells = cachedColEls[hlCol];
      if (prevCells) for (const el of prevCells) el.classList.remove('ep-cell-cross');
    }
    hlRow = nextRow;
    hlCol = nextCol;
    if (hlRow !== null) {
      cachedRowHeaders[hlRow]?.classList.add('ep-axis-active');
      const cells = cachedRowEls[hlRow];
      if (cells) for (const el of cells) el.classList.add('ep-cell-cross');
    }
    if (hlCol !== null) {
      cachedColHeaders[hlCol]?.classList.add('ep-axis-active');
      const cells = cachedColEls[hlCol];
      if (cells) for (const el of cells) el.classList.add('ep-cell-cross');
    }
    if (tableEl) {
      tableEl.dataset.crosshairActive = hlRow !== null && hlCol !== null ? 'true' : 'false';
    }
  }

  function clearCrosshair() {
    applyCrosshair(null, null);
  }

  function cellCoords(target: EventTarget | null): { r: number; c: number; btn: HTMLButtonElement } | null {
    if (!(target instanceof Element)) return null;
    const btn = target.closest<HTMLButtonElement>('button.ep-cell[data-r][data-c]');
    if (!btn || !tableEl?.contains(btn)) return null;
    const r = Number(btn.dataset.r);
    const c = Number(btn.dataset.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return null;
    return { r, c, btn };
  }

  function handleTablePointerOver(e: PointerEvent) {
    const hit = cellCoords(e.target);
    if (!hit) return;
    applyCrosshair(hit.r, hit.c);
  }

  function handleTableFocusIn(e: FocusEvent) {
    const hit = cellCoords(e.target);
    if (!hit) return;
    applyCrosshair(hit.r, hit.c);
  }

  function handleTableFocusOut(e: FocusEvent) {
    const next = e.relatedTarget as Node | null;
    if (!tableEl || !next || !tableEl.contains(next)) clearCrosshair();
  }

  function handleTableClick(e: MouseEvent) {
    const hit = cellCoords(e.target);
    if (!hit) return;
    const ep = grid.cells[hit.r]?.[hit.c] ?? null;
    if (!isRenderedCell(ep)) return;
    focusRow = hit.r;
    focusCol = hit.c;
    focusedEpisodeKey = episodeKey(ep);
    onSelectEpisode(ep, hit.btn);
  }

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
        if (isRenderedCell(grid.cells[nr]?.[nc] ?? null)) break;
        nr += dr;
        nc += dc;
      }
      if (nr < 0 || nr >= rowCount || nc < 0 || nc >= colCount) return;
    }

    const ep = grid.cells[nr]?.[nc] ?? null;
    if (!isRenderedCell(ep)) return;
    const btn = tableEl?.querySelector<HTMLButtonElement>(`button.ep-cell[data-r="${nr}"][data-c="${nc}"]`);
    if (!btn) return;
    focusRow = nr;
    focusCol = nc;
    focusedEpisodeKey = episodeKey(ep);
    btn.focus();
  }

  function handleTableKeydown(e: KeyboardEvent) {
    const hit = cellCoords(e.target);
    if (!hit) return;
    const ep = grid.cells[hit.r]?.[hit.c] ?? null;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusCell(hit.r, hit.c + 1, 0, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCell(hit.r, hit.c - 1, 0, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusCell(hit.r + 1, hit.c, 1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusCell(hit.r - 1, hit.c, -1, 0);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusCell(hit.r, 0, 0, 1);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusCell(hit.r, grid.columnHeaders.length - 1, 0, -1);
    } else if ((e.key === 'Enter' || e.key === ' ') && isRenderedCell(ep)) {
      e.preventDefault();
      onSelectEpisode(ep, hit.btn);
    }
  }

  function handleStripKeydown(e: KeyboardEvent) {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest<HTMLButtonElement>('button.ep-strip-cell[data-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    if (!Number.isInteger(idx)) return;
    let delta = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') delta = 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') delta = -1;
    else if (e.key === 'Home') {
      e.preventDefault();
      const first = stripItems.findIndex((it) => isRenderedCell(it.ep));
      if (first >= 0) focusStripBtn(first);
      return;
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let i = stripItems.length - 1; i >= 0; i--) {
        if (isRenderedCell(stripItems[i]?.ep ?? null)) {
          focusStripBtn(i);
          break;
        }
      }
      return;
    } else if ((e.key === 'Enter' || e.key === ' ') && isRenderedCell(stripItems[idx]?.ep ?? null)) {
      e.preventDefault();
      onSelectEpisode(stripItems[idx]!.ep!, btn);
      return;
    } else {
      return;
    }
    e.preventDefault();
    let ni = idx + delta;
    while (ni >= 0 && ni < stripItems.length && !isRenderedCell(stripItems[ni]?.ep ?? null)) {
      ni += delta;
    }
    if (ni >= 0 && ni < stripItems.length) focusStripBtn(ni);
  }

  function focusStripBtn(idx: number) {
    const btn = gridEl?.querySelector<HTMLButtonElement>(`button.ep-strip-cell[data-idx="${idx}"]`);
    const ep = stripItems[idx]?.ep ?? null;
    if (!btn || !isRenderedCell(ep)) return;
    focusStripIdx = idx;
    focusedEpisodeKey = episodeKey(ep);
    btn.focus();
  }

  function handleStripClick(e: MouseEvent) {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest<HTMLButtonElement>('button.ep-strip-cell[data-idx]');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const ep = stripItems[idx]?.ep ?? null;
    if (!isRenderedCell(ep)) return;
    focusStripIdx = idx;
    focusedEpisodeKey = episodeKey(ep);
    onSelectEpisode(ep, btn);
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
    const sNum = displayedSeasons[cIdx]?.season;
    return sNum !== undefined ? (seasonByNum.get(sNum) ?? null) : null;
  }

  function rowSeasonAvg(rIdx: number): number | null {
    return displayedSeasons[rIdx]?.average ?? null;
  }

  function cellBand(ep: SeriesGraphEpisode | null): string {
    return ep ? classifyBand(ep) : 'missing';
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

  let seasonMoreBtnEl = $state<HTMLButtonElement | null>(null);
  let stripMoreBtnEl = $state<HTMLButtonElement | null>(null);

  function focusAfterExpand(target: HTMLButtonElement | null) {
    queueMicrotask(() => {
      if (target) {
        target.focus();
        return;
      }
      const fallback = chipsEl?.querySelector<HTMLButtonElement>('.ep-chip.active');
      fallback?.focus();
    });
  }

  function showMoreSeasons(ev: MouseEvent) {
    const trigger = ev.currentTarget as HTMLElement | null;
    const hadFocus = typeof document !== 'undefined' && document.activeElement === trigger;
    const prevCount = displayedSeasons.length;
    const maxEp = Math.max(1, summary.maxEpisodeNumber);
    const step = Math.max(1, Math.min(10, Math.floor(MAX_INITIAL_CELLS / maxEp)));
    const isFinalExpand = prevCount + step >= allActiveSeasons.length;
    const prevTableBtns =
      hadFocus && isFinalExpand && viewMode === 'table'
        ? (gridEl?.querySelectorAll('button.ep-table-open').length ?? 0)
        : 0;
    loadedSeasonChunks += step;
    if (hadFocus && isFinalExpand) {
      queueMicrotask(() => {
        const nextBtn =
          viewMode === 'matrix'
            ? tableEl?.querySelector<HTMLButtonElement>(`button.ep-cell[data-c="${prevCount}"]`)
            : gridEl?.querySelectorAll<HTMLButtonElement>('button.ep-table-open')[prevTableBtns] ??
              null;
        focusAfterExpand(nextBtn ?? null);
      });
    } else if (hadFocus) {
      queueMicrotask(() => seasonMoreBtnEl?.focus());
    }
  }

  function showMoreStripEpisodes(ev: MouseEvent) {
    const trigger = ev.currentTarget as HTMLElement | null;
    const hadFocus = typeof document !== 'undefined' && document.activeElement === trigger;
    const prevCount = displayedStripMax;
    loadedStripCount += STRIP_CHUNK_EPISODES;
    if (hadFocus && prevCount + STRIP_CHUNK_EPISODES >= stripMaxEp) {
      queueMicrotask(() => {
        const btns = gridEl?.querySelectorAll<HTMLButtonElement>('button.ep-strip-cell[data-idx]');
        let target: HTMLButtonElement | null = null;
        if (btns) {
          for (const b of btns) {
            if (Number(b.dataset.idx) >= prevCount) {
              target = b;
              break;
            }
          }
        }
        focusAfterExpand(target);
      });
    } else if (hadFocus) {
      queueMicrotask(() => stripMoreBtnEl?.focus());
    }
  }
</script>

<section class="ep-section ep-heatmap-section" aria-label="Episode ratings heatmap">
  <div class="ep-section-head ep-heatmap-toolbar">
    <div>
      <h2>Episode heatmap</h2>
      <p class="ep-section-note">
        {#if isSingleSeasonStrip && singleSeason}
          Season {singleSeason.season} episode strip
        {:else if orientation === 'seasons-columns'}
          Seasons across top, episodes down
        {:else}
          Seasons as rows, watch order left-to-right
        {/if}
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

      {#if !isSingleSeasonStrip || summary.seasons.length > 1}
        <button
          type="button"
          class="btn btn-ghost ep-control-btn"
          disabled={isSingleSeasonStrip}
          title={isSingleSeasonStrip ? 'Axis toggle applies when viewing multiple seasons' : undefined}
          onclick={() =>
            onChangeOrientation(orientation === 'seasons-columns' ? 'seasons-rows' : 'seasons-columns')}
        >
          Invert axis
        </button>
      {/if}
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
    <div class="ep-season-chips" role="group" aria-label="Filter by season" bind:this={chipsEl}>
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
    {#if isSingleSeasonStrip && singleSeason}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="ep-strip-grid"
        role="group"
        aria-label={`Season ${singleSeason.season} episode ratings`}
        bind:this={gridEl}
        onclick={handleStripClick}
        onkeydown={handleStripKeydown}
      >
        {#each stripItems as item, idx (item.epNum)}
          {#if item.ep && item.ep.rating !== null && item.ep.votes > 0}
            <button
              type="button"
              data-idx={idx}
              tabindex={idx === rovingStripIdx ? 0 : -1}
              class={[
                'ep-cell',
                'ep-strip-cell',
                `ep-band-${cellBand(item.ep)}`,
                cellBand(item.ep) === 'peak' && 'ep-cell-peak',
                isThinEpisode(item.ep) && 'ep-cell-thin',
                isSelected(item.ep) && 'ep-cell-selected',
              ]}
              aria-label={`Season ${item.ep.season} episode ${item.ep.episode}, ${item.ep.rating.toFixed(1)} out of 10, ${item.ep.votes} votes, ${bandText(item.ep)}`}
            >
              <span class="ep-strip-code">E{item.epNum}</span>
              <span class="ep-cell-num">{item.ep.rating.toFixed(1)}</span>
              {#if isThinEpisode(item.ep)}
                <span class="ep-thin-dot" aria-hidden="true"></span>
              {/if}
            </button>
          {:else}
            <span
              class="ep-cell ep-strip-cell ep-cell-empty ep-strip-empty"
              aria-label={`Season ${singleSeason.season} episode ${item.epNum} unrated`}
            >
              <span class="ep-strip-code ep-strip-code-muted">E{item.epNum}</span>
            </span>
          {/if}
        {/each}

        {#if singleSeason.average !== null}
          <div class="ep-strip-avg" aria-label={`Season ${singleSeason.season} average ${singleSeason.average.toFixed(1)}`}>
            <span class="ep-strip-code">AVG.</span>
            <span class="ep-strip-avg-num">{singleSeason.average.toFixed(1)}</span>
            <span class={['ep-avg-bar', `ep-band-${classifyRatingValue(singleSeason.average)}`]} aria-hidden="true"></span>
          </div>
        {/if}
      </div>

      {#if remainingStripCount > 0}
        <div class="ep-more-wrap">
          <button
            bind:this={stripMoreBtnEl}
            type="button"
            class="btn btn-ghost ep-more-btn"
            onclick={showMoreStripEpisodes}
          >
            Show more episodes ({remainingStripCount} remaining)
          </button>
        </div>
      {/if}
    {:else}
      <div
        class={['ep-matrix-scroll', isHybridBoxed && 'ep-matrix-scroll-boxed']}
        data-hybrid-boxed={isHybridBoxed ? 'true' : 'false'}
        data-row-count={grid.rowHeaders.length}
        bind:this={gridEl}
        style={`--ep-col-count: ${grid.columnHeaders.length};`}
      >
        <table
          class="ep-matrix"
          role="grid"
          aria-label="Community episode ratings matrix"
          data-crosshair-active="false"
          bind:this={tableEl}
          onpointerover={handleTablePointerOver}
          onpointerleave={clearCrosshair}
          onfocusin={handleTableFocusIn}
          onfocusout={handleTableFocusOut}
          onclick={handleTableClick}
          onkeydown={handleTableKeydown}
        >
          <thead>
            <tr>
              <th scope="col" class="ep-sticky-corner">
                {orientation === 'seasons-columns' ? 'Ep' : 'Season'}
              </th>
              {#each grid.columnHeaders as col (col)}
                <th scope="col" class="ep-sticky-top ep-col-hdr">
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
                <th scope="row" class={['ep-sticky-left', emptyRows[rIdx] && 'ep-axis-muted']}>
                  {grid.rowHeaders[rIdx]}
                </th>
                {#each row as ep, cIdx (`cell-${rIdx}-${cIdx}`)}
                  <td class="ep-td">
                    {#if ep && ep.rating !== null && ep.votes > 0}
                      <button
                        type="button"
                        data-r={rIdx}
                        data-c={cIdx}
                        data-cell={`${rIdx}-${cIdx}`}
                        tabindex={rIdx === rovingCell.row && cIdx === rovingCell.col ? 0 : -1}
                        class={[
                          'ep-cell',
                          `ep-band-${cellBand(ep)}`,
                          cellBand(ep) === 'peak' && 'ep-cell-peak',
                          isThinEpisode(ep) && 'ep-cell-thin',
                          isSelected(ep) && 'ep-cell-selected',
                        ]}
                        aria-label={`Season ${ep.season} episode ${ep.episode}, ${ep.rating.toFixed(1)} out of 10, ${ep.votes} votes, ${bandText(ep)}`}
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

      {#if remainingSeasonCount > 0}
        <div class="ep-more-wrap">
          <button
            bind:this={seasonMoreBtnEl}
            type="button"
            class="btn btn-ghost ep-more-btn"
            onclick={showMoreSeasons}
          >
            Show more seasons ({remainingSeasonCount} remaining)
          </button>
        </div>
      {/if}
    {/if}
  {:else}
    <div class="ep-table-scroll" bind:this={gridEl}>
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
          {#each displayedSeasons as s (s.season)}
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

    {#if remainingSeasonCount > 0}
      <div class="ep-more-wrap">
        <button
          bind:this={seasonMoreBtnEl}
          type="button"
          class="btn btn-ghost ep-more-btn"
          onclick={showMoreSeasons}
        >
          Show more seasons ({remainingSeasonCount} remaining)
        </button>
      </div>
    {/if}
  {/if}
</section>
