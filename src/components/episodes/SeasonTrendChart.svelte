<script lang="ts">
  import type { SeasonStats } from '../../lib/series-trajectory';

  interface Props {
    seasons: readonly SeasonStats[];
    onSelectSeason?: (season: number) => void;
  }

  let { seasons, onSelectSeason }: Props = $props();

  const chart = $derived.by(() => {
    const pts = seasons.filter((s) => s.average !== null);
    if (pts.length < 2) return null;

    const height = 190;
    const padLeft = 40;
    const padRight = 24;
    const padTop = 26;
    const padBottom = 34;
    const width = Math.max(560, padLeft + padRight + (pts.length - 1) * 56);

    const values = pts.map((p) => p.average as number);
    const minRaw = Math.min(...values);
    const maxRaw = Math.max(...values);
    const floor = Math.max(0, Math.floor(minRaw - 0.5));
    const ceil = Math.min(10, Math.ceil(maxRaw + 0.5));
    const range = Math.max(1, ceil - floor);

    const innerW = width - padLeft - padRight;
    const innerH = height - padTop - padBottom;

    const nodes = pts.map((p, idx) => {
      const x = padLeft + (idx / (pts.length - 1)) * innerW;
      const y = padTop + (1 - ((p.average as number) - floor) / range) * innerH;
      return {
        season: p.season,
        avg: p.average as number,
        votes: p.totalVotes,
        x,
        y,
      };
    });

    const ticks = [floor, (floor + ceil) / 2, ceil].map((val) => ({
      val: Number(val.toFixed(1)),
      y: padTop + (1 - (val - floor) / range) * innerH,
    }));

    return {
      width,
      height,
      padLeft,
      padRight,
      floor,
      ceil,
      nodes,
      ticks,
      polyline: nodes.map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`).join(' '),
      ariaSummary: `Season average trend from season ${pts[0]!.season} (${pts[0]!.average?.toFixed(2)}) to season ${pts[pts.length - 1]!.season} (${pts[pts.length - 1]!.average?.toFixed(2)}), axis floor ${floor} to ${ceil}`,
    };
  });
</script>

{#if chart}
  <section class="ep-section" aria-label="Season average trend">
    <div class="ep-section-head">
      <h2>Season trend</h2>
      <p class="ep-section-note">Axis range {chart.floor} to {chart.ceil} out of 10 (every point labelled)</p>
    </div>

    <div class="ep-trend-wrap">
      <svg
        class="ep-trend-svg"
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        style={`min-width: ${chart.width}px; max-width: ${Math.max(720, chart.width)}px;`}
        role="img"
        aria-label={chart.ariaSummary}
      >
        {#each chart.ticks as tick (tick.val)}
          <line
            x1={chart.padLeft}
            x2={chart.width - chart.padRight}
            y1={tick.y}
            y2={tick.y}
            class="ep-trend-grid"
          />
          <text x={chart.padLeft - 8} y={tick.y + 4} text-anchor="end" class="ep-trend-axis">
            {tick.val}
          </text>
        {/each}

        <polyline points={chart.polyline} class="ep-trend-line" fill="none" />

        {#each chart.nodes as node (node.season)}
          <g class="ep-trend-node" aria-hidden="true">
            <circle cx={node.x} cy={node.y} r="5" class="ep-trend-dot" />
            <text x={node.x} y={node.y - 10} text-anchor="middle" class="ep-trend-val">
              {node.avg.toFixed(1)}
            </text>
            <text x={node.x} y={chart.height - 10} text-anchor="middle" class="ep-trend-axis">
              S{node.season}
            </text>
          </g>
        {/each}
      </svg>
      {#if onSelectSeason}
        <div class="ep-season-chips" role="group" aria-label="Jump to season from trend chart">
          {#each chart.nodes as node (node.season)}
            <button
              type="button"
              class="ep-chip"
              onclick={() => onSelectSeason(node.season)}
            >
              S{node.season} ({node.avg.toFixed(1)})
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </section>
{/if}
