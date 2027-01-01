<script lang="ts">
  import {
    EPISODE_GRAPH_OPTIONS,
    type EpisodeGraphStyle,
  } from '../../lib/episode-graph-style';
  import {
    formatBandLabel,
    type RatingBand,
    type SeasonStats,
  } from '../../lib/series-trajectory';
  import { computeTrendLayout } from '../../lib/series-trend-math';

  interface Props {
    seasons: readonly SeasonStats[];
    overallAverage?: number | null;
    selectedSeason?: number | null;
    graphStyle: EpisodeGraphStyle;
    onChangeGraphStyle: (next: EpisodeGraphStyle) => void;
    onSelectSeason?: (season: number) => void;
  }

  let {
    seasons,
    overallAverage = null,
    selectedSeason = null,
    graphStyle,
    onChangeGraphStyle,
    onSelectSeason,
  }: Props = $props();

  const uid = $props.id();
  const gradId = `ep-trend-area-${uid}`;

  let activeSeason = $state<number | null>(null);
  let rovingIdx = $state(0);
  let scrollEl = $state<HTMLElement | null>(null);
  let svgEl = $state<SVGSVGElement | null>(null);
  let measuredWidth = $state(640);

  $effect(() => {
    const el = scrollEl;
    if (!el) return;
    const syncWidth = (w: number) => {
      if (Number.isFinite(w) && w > 0) {
        measuredWidth = Math.max(260, Math.min(880, Math.round(w)));
      }
    };
    syncWidth(el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 48 : 640));

    if (typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (!next || !Number.isFinite(next)) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => syncWidth(next));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  });

  function bandFill(band: RatingBand): string {
    return band === 'missing' ? 'var(--text-muted)' : `var(--sg-band-${band}-bg)`;
  }

  const isMobile = $derived(measuredWidth < 600);

  const layout = $derived(computeTrendLayout(seasons, overallAverage, measuredWidth, isMobile));

  // Keep rovingIdx within bounds when switching shows.
  $effect(() => {
    const len = layout?.nodes.length ?? 0;
    if (len === 0) return;
    if (rovingIdx >= len) rovingIdx = 0;
  });

  const readoutNode = $derived.by(() => {
    if (!layout) return null;
    const target = activeSeason ?? selectedSeason;
    if (target !== null) {
      const hit = layout.nodes.find((n) => n.season === target);
      if (hit) return hit;
    }
    return [...layout.nodes].sort((a, b) => b.avg - a.avg)[0] ?? null;
  });

  const subtitleText = $derived.by(() => {
    if (!layout) return '';
    const range = `(${layout.domain.floor}–${layout.domain.ceil}/10)`;
    if (graphStyle === 'range') return `Season range bars and average dot ${range}`;
    if (graphStyle === 'line') return `Straight season average line with episode spread ${range}`;
    return `Smooth average curve with episode spread ${range}`;
  });

  function focusNodeAt(idx: number) {
    if (!layout) return;
    const len = layout.nodes.length;
    if (len === 0) return;
    const nextIdx = Math.max(0, Math.min(len - 1, idx));
    const node = layout.nodes[nextIdx];
    if (!node) return;
    rovingIdx = nextIdx;
    activeSeason = node.season;
    const el = svgEl?.querySelector<SVGGElement>(`g.ep-trend-node[data-node-idx="${nextIdx}"]`);
    el?.focus();
  }

  function nearestNodeIndex(clientX: number): number {
    if (!layout || !svgEl || layout.nodes.length === 0) return -1;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width <= 0) return -1;
    const svgX = ((clientX - rect.left) / rect.width) * layout.width;
    let bestIdx = 0;
    let bestDist = Math.abs(layout.nodes[0]!.x - svgX);
    for (let i = 1; i < layout.nodes.length; i++) {
      const dist = Math.abs(layout.nodes[i]!.x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function handleNodeClick(ev: MouseEvent, fallbackIdx: number) {
    if (!layout) return;
    const resolvedIdx = ev.detail > 0 ? nearestNodeIndex(ev.clientX) : fallbackIdx;
    const node = layout.nodes[resolvedIdx >= 0 ? resolvedIdx : fallbackIdx];
    if (!node) return;
    rovingIdx = resolvedIdx >= 0 ? resolvedIdx : fallbackIdx;
    activeSeason = node.season;
    onSelectSeason?.(node.season);
  }

  function handleNodeKeydown(e: KeyboardEvent, idx: number, season: number) {
    if (!layout) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      focusNodeAt(idx + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusNodeAt(idx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusNodeAt(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusNodeAt(layout.nodes.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelectSeason?.(season);
    }
  }

  function handleStyleKeydown(e: KeyboardEvent, idx: number) {
    const len = EPISODE_GRAPH_OPTIONS.length;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = EPISODE_GRAPH_OPTIONS[nextIdx];
    if (!target) return;
    onChangeGraphStyle(target.id);
    const group = (e.currentTarget as HTMLElement).closest('[role="radiogroup"]');
    group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIdx]?.focus();
  }

  const barWidth = $derived(
    layout ? Math.max(4, Math.min(18, Math.floor(layout.colWidth * 0.42))) : 8,
  );

  /** Non-overlapping hit strip bounds between adjacent node midpoints so dense
   * flat trends always select the dot directly under the pointer. */
  const hitStrips = $derived.by(() => {
    if (!layout) return [] as { x: number; width: number }[];
    const nodes = layout.nodes;
    return nodes.map((node, idx) => {
      const prev = nodes[idx - 1];
      const next = nodes[idx + 1];
      const leftEdge = prev ? (prev.x + node.x) / 2 : Math.max(layout.padLeft, node.x - layout.colWidth / 2);
      const rightEdge = next
        ? (node.x + next.x) / 2
        : Math.min(layout.width - layout.padRight, node.x + layout.colWidth / 2);
      return { x: leftEdge, width: Math.max(1, rightEdge - leftEdge) };
    });
  });
</script>

{#if layout}
  <section class="ep-section ep-trend-section" aria-label="Season average trend" data-graph-style={graphStyle}>
    <div class="ep-section-head ep-trend-head-row">
      <div>
        <h2>Season trend</h2>
        <p class="ep-section-note">{subtitleText}</p>
      </div>

      <div class="ep-graph-switcher" role="radiogroup" aria-label="Season graph style">
        {#each EPISODE_GRAPH_OPTIONS as opt, idx (opt.id)}
          <button
            type="button"
            role="radio"
            class="ep-graph-seg-btn"
            aria-checked={graphStyle === opt.id ? 'true' : 'false'}
            tabindex={graphStyle === opt.id ? 0 : -1}
            onclick={() => onChangeGraphStyle(opt.id)}
            onkeydown={(ev) => handleStyleKeydown(ev, idx)}
          >
            {opt.shortLabel}
          </button>
        {/each}
      </div>
    </div>

    <div class="ep-trend-wrap">
      {#if readoutNode}
        <div class="ep-trend-readout" aria-live="polite">
          <strong>Season {readoutNode.season}</strong>
          <span class={['ep-trend-pill', `ep-band-${readoutNode.band}`]}>
            {readoutNode.avg.toFixed(2)} {formatBandLabel(readoutNode.band)}
          </span>
          {#if readoutNode.minLabel && readoutNode.maxLabel && readoutNode.minLabel !== readoutNode.maxLabel}
            <span>Range {readoutNode.minLabel} to {readoutNode.maxLabel}</span>
          {/if}
          <span>{readoutNode.votes.toLocaleString()} votes</span>
        </div>
      {/if}

      <div class="ep-trend-scroll" bind:this={scrollEl}>
        <svg
          bind:this={svgEl}
          class="ep-trend-svg"
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label={layout.ariaSummary}
        >
          {#if graphStyle === 'smooth'}
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color={bandFill(layout.topBand)} stop-opacity="0.34" />
                <stop offset="100%" stop-color={bandFill(layout.topBand)} stop-opacity="0.02" />
              </linearGradient>
            </defs>
          {/if}

          {#each layout.ticks as tick (tick.val)}
            <line
              x1={layout.padLeft}
              x2={layout.width - layout.padRight}
              y1={tick.y}
              y2={tick.y}
              class="ep-trend-grid"
            />
            <text x={layout.padLeft - 8} y={tick.y + 4} text-anchor="end" class="ep-trend-axis">
              {tick.val}
            </text>
          {/each}

          {#if layout.meanY !== null && overallAverage !== null}
            <line
              x1={layout.padLeft}
              x2={layout.width - layout.padRight}
              y1={layout.meanY}
              y2={layout.meanY}
              class="ep-trend-mean"
            />
            <text
              x={layout.width - layout.padRight}
              y={layout.meanY - 6}
              text-anchor="end"
              class="ep-trend-axis"
            >
              avg {overallAverage.toFixed(2)}
            </text>
          {/if}

          {#if graphStyle === 'smooth'}
            <path d={layout.areaPath} fill={`url(#${gradId})`} />
            <path d={layout.curvePath} class="ep-trend-line" fill="none" />
          {:else if graphStyle === 'line'}
            <path d={layout.linePath} class="ep-trend-line" fill="none" />
          {/if}

          <g class="ep-trend-nodes" role="group" aria-label="Seasons">
            {#each layout.nodes as node, idx (node.season)}
              {#if graphStyle === 'range'}
                {#if node.yMin !== null && node.yMax !== null && Math.abs(node.yMin - node.yMax) > 1}
                  <rect
                    x={node.x - barWidth / 2}
                    y={Math.min(node.yMax, node.yMin)}
                    width={barWidth}
                    height={Math.max(4, Math.abs(node.yMin - node.yMax))}
                    rx={Math.min(4, barWidth / 2)}
                    class="ep-trend-range-bar"
                  />
                {/if}
              {:else if node.yMin !== null && node.yMax !== null && Math.abs(node.yMin - node.yMax) > 2}
                <line
                  x1={node.x}
                  x2={node.x}
                  y1={node.yMax}
                  y2={node.yMin}
                  class="ep-trend-whisker"
                />
                <line x1={node.x - 4} x2={node.x + 4} y1={node.yMax} y2={node.yMax} class="ep-trend-whisker" />
                <line x1={node.x - 4} x2={node.x + 4} y1={node.yMin} y2={node.yMin} class="ep-trend-whisker" />
              {/if}

              <g
                class="ep-trend-node"
                role="button"
                data-node-idx={idx}
                tabindex={idx === rovingIdx ? 0 : -1}
                aria-label={`Season ${node.season} average ${node.avg.toFixed(2)}, ${formatBandLabel(node.band)}, ${node.votes} votes`}
                onpointerenter={() => {
                  activeSeason = node.season;
                  rovingIdx = idx;
                }}
                onpointerleave={() => (activeSeason = null)}
                onfocus={() => {
                  activeSeason = node.season;
                  rovingIdx = idx;
                }}
                onblur={() => (activeSeason = null)}
                onclick={(ev) => handleNodeClick(ev, idx)}
                onkeydown={(ev) => handleNodeKeydown(ev, idx, node.season)}
              >
                <rect
                  x={hitStrips[idx]?.x ?? node.x}
                  y={layout.padTop}
                  width={hitStrips[idx]?.width ?? 1}
                  height={Math.max(1, layout.baselineY - layout.padTop)}
                  fill="transparent"
                  class="ep-trend-hit"
                />
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={
                    graphStyle === 'range'
                      ? readoutNode?.season === node.season
                        ? 8.5
                        : 7
                      : readoutNode?.season === node.season
                        ? 7.5
                        : 5.5
                  }
                  fill={bandFill(node.band)}
                  class="ep-trend-dot"
                />
                {#if graphStyle === 'range' && node.showValue}
                  <text
                    x={node.x}
                    y={Math.max(14, (node.yMax !== null ? Math.min(node.yMax, node.y) : node.y) - 8)}
                    text-anchor="middle"
                    class="ep-trend-value"
                  >
                    {node.avg.toFixed(1)}
                  </text>
                {/if}
                {#if node.showLabel}
                  <text x={node.x} y={layout.height - 10} text-anchor="middle" class="ep-trend-axis">
                    S{node.season}
                  </text>
                {/if}
              </g>
            {/each}
          </g>
        </svg>
      </div>
    </div>
  </section>
{/if}
