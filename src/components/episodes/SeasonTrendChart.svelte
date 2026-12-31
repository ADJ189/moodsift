<script lang="ts">
  import { classifyRatingValue, formatBandLabel, type RatingBand, type SeasonStats } from '../../lib/series-trajectory';

  interface Props {
    seasons: readonly SeasonStats[];
    overallAverage?: number | null;
    selectedSeason?: number | null;
    onSelectSeason?: (season: number) => void;
  }

  let { seasons, overallAverage = null, selectedSeason = null, onSelectSeason }: Props = $props();

  let activeSeason = $state<number | null>(null);

  interface ChartNode {
    season: number;
    avg: number;
    votes: number;
    band: RatingBand;
    minVal: number | null;
    maxVal: number | null;
    minLabel: string | null;
    maxLabel: string | null;
    x: number;
    y: number;
    yMin: number | null;
    yMax: number | null;
  }

  /** Fritsch–Carlson monotone cubic Bezier path so curves stay silky smooth
   * without overshooting real season averages. */
  function buildMonotonePath(pts: readonly { x: number; y: number }[]): string {
    const n = pts.length;
    if (n === 0) return '';
    if (n === 1) return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
    if (n === 2) {
      return `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)} L ${pts[1]!.x.toFixed(1)} ${pts[1]!.y.toFixed(1)}`;
    }

    const dx: number[] = [];
    const m: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const d = pts[i + 1]!.x - pts[i]!.x;
      dx.push(d);
      m.push(d !== 0 ? (pts[i + 1]!.y - pts[i]!.y) / d : 0);
    }

    const t: number[] = Array.from({ length: n }, () => 0);
    t[0] = m[0]!;
    t[n - 1] = m[n - 2]!;
    for (let i = 1; i < n - 1; i++) {
      const prev = m[i - 1]!;
      const next = m[i]!;
      t[i] = prev * next <= 0 ? 0 : (prev + next) / 2;
    }

    for (let i = 0; i < n - 1; i++) {
      const slope = m[i]!;
      if (slope === 0) {
        t[i] = 0;
        t[i + 1] = 0;
        continue;
      }
      const a = t[i]! / slope;
      const b = t[i + 1]! / slope;
      const mag = a * a + b * b;
      if (mag > 9) {
        const tau = 3 / Math.sqrt(mag);
        t[i] = tau * a * slope;
        t[i + 1] = tau * b * slope;
      }
    }

    let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[i]!;
      const p1 = pts[i + 1]!;
      const seg = dx[i]! / 3;
      const c1x = p0.x + seg;
      const c1y = p0.y + t[i]! * seg;
      const c2x = p1.x - seg;
      const c2y = p1.y - t[i + 1]! * seg;
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    return d;
  }

  function bandFill(band: RatingBand): string {
    return band === 'missing' ? 'var(--text-muted)' : `var(--sg-band-${band}-bg)`;
  }

  const chart = $derived.by(() => {
    const pts = seasons.filter((s) => s.average !== null);
    if (pts.length < 2) return null;

    const height = 228;
    const padLeft = 40;
    const padRight = 22;
    const padTop = 24;
    const padBottom = 34;
    const width = Math.max(540, padLeft + padRight + (pts.length - 1) * 44);

    const extValues: number[] = [];
    for (const p of pts) {
      extValues.push(p.average as number);
      if (p.minEpisode?.rating !== null && p.minEpisode?.rating !== undefined) extValues.push(p.minEpisode.rating);
      if (p.maxEpisode?.rating !== null && p.maxEpisode?.rating !== undefined) extValues.push(p.maxEpisode.rating);
    }
    if (overallAverage !== null) extValues.push(overallAverage);

    const floor = Math.max(0, Math.floor(Math.min(...extValues) - 0.35));
    const ceil = Math.min(10, Math.ceil(Math.max(...extValues) + 0.35));
    const range = Math.max(1, ceil - floor);
    const innerW = width - padLeft - padRight;
    const innerH = height - padTop - padBottom;
    const yOf = (val: number) => padTop + (1 - (val - floor) / range) * innerH;

    const nodes: ChartNode[] = pts.map((p, idx) => {
      const avg = p.average as number;
      const minVal = p.minEpisode?.rating ?? null;
      const maxVal = p.maxEpisode?.rating ?? null;
      return {
        season: p.season,
        avg,
        votes: p.totalVotes,
        band: classifyRatingValue(avg),
        minVal,
        maxVal,
        minLabel: p.minEpisode ? `S${p.minEpisode.season}E${p.minEpisode.episode} (${p.minEpisode.rating?.toFixed(1)})` : null,
        maxLabel: p.maxEpisode ? `S${p.maxEpisode.season}E${p.maxEpisode.episode} (${p.maxEpisode.rating?.toFixed(1)})` : null,
        x: padLeft + (idx / (pts.length - 1)) * innerW,
        y: yOf(avg),
        yMin: minVal !== null ? yOf(minVal) : null,
        yMax: maxVal !== null ? yOf(maxVal) : null,
      };
    });

    const curvePath = buildMonotonePath(nodes);
    const baselineY = padTop + innerH;
    const areaPath = `${curvePath} L ${nodes[nodes.length - 1]!.x.toFixed(1)} ${baselineY.toFixed(1)} L ${nodes[0]!.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

    const ticks = [floor, (floor + ceil) / 2, ceil].map((val) => ({
      val: Number(val.toFixed(1)),
      y: yOf(val),
    }));

    const meanY = overallAverage !== null ? yOf(overallAverage) : null;
    const topBand = classifyRatingValue(Math.max(...pts.map((p) => p.average as number)));
    const labelStep = pts.length > 10 ? 2 : 1;

    return {
      width,
      height,
      padLeft,
      padRight,
      floor,
      ceil,
      nodes,
      ticks,
      meanY,
      areaColor: bandFill(topBand),
      curvePath,
      areaPath,
      labelStep,
      ariaSummary: `Season average trend from season ${pts[0]!.season} (${pts[0]!.average?.toFixed(2)}) to season ${pts[pts.length - 1]!.season} (${pts[pts.length - 1]!.average?.toFixed(2)}), with episode spread whiskers, axis ${floor} to ${ceil}`,
    };
  });

  const readoutNode = $derived.by(() => {
    if (!chart) return null;
    const target = activeSeason ?? selectedSeason;
    if (target !== null) {
      const hit = chart.nodes.find((n) => n.season === target);
      if (hit) return hit;
    }
    return [...chart.nodes].sort((a, b) => b.avg - a.avg)[0] ?? null;
  });
</script>

{#if chart}
  <section class="ep-section ep-trend-section" aria-label="Season average trend">
    <div class="ep-section-head">
      <h2>Season trend</h2>
      <p class="ep-section-note">
        Smooth average curve with episode spread ({chart.floor}–{chart.ceil}/10)
      </p>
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

      <div class="ep-trend-scroll">
        <svg
          class="ep-trend-svg"
          style={`--trend-min-w: ${chart.width}px;`}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          role="img"
          aria-label={chart.ariaSummary}
        >
        <defs>
          <linearGradient id="ep-trend-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color={chart.areaColor} stop-opacity="0.34" />
            <stop offset="100%" stop-color={chart.areaColor} stop-opacity="0.02" />
          </linearGradient>
        </defs>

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

        {#if chart.meanY !== null && overallAverage !== null}
          <line
            x1={chart.padLeft}
            x2={chart.width - chart.padRight}
            y1={chart.meanY}
            y2={chart.meanY}
            class="ep-trend-mean"
          />
          <text
            x={chart.width - chart.padRight}
            y={chart.meanY - 5}
            text-anchor="end"
            class="ep-trend-axis"
          >
            avg {overallAverage.toFixed(2)}
          </text>
        {/if}

        <path d={chart.areaPath} fill="url(#ep-trend-area-grad)" />
        <path d={chart.curvePath} class="ep-trend-line" fill="none" />

        {#each chart.nodes as node, idx (node.season)}
          {#if node.yMin !== null && node.yMax !== null && Math.abs(node.yMin - node.yMax) > 2}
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
            tabindex="0"
            aria-label={`Season ${node.season} average ${node.avg.toFixed(2)}, ${formatBandLabel(node.band)}, ${node.votes} votes`}
            onpointerenter={() => (activeSeason = node.season)}
            onfocus={() => (activeSeason = node.season)}
            onblur={() => (activeSeason = null)}
            onpointerleave={() => (activeSeason = null)}
            onclick={() => onSelectSeason?.(node.season)}
            onkeydown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                onSelectSeason?.(node.season);
              }
            }}
          >
            <circle cx={node.x} cy={node.y} r="22" fill="transparent" class="ep-trend-hit" />
            <circle
              cx={node.x}
              cy={node.y}
              r={readoutNode?.season === node.season ? 7.5 : 5.5}
              fill={bandFill(node.band)}
              class="ep-trend-dot"
            />
            {#if idx % chart.labelStep === 0 || idx === chart.nodes.length - 1}
              <text x={node.x} y={chart.height - 10} text-anchor="middle" class="ep-trend-axis">
                S{node.season}
              </text>
            {/if}
          </g>
        {/each}
        </svg>
      </div>
    </div>
  </section>
{/if}
