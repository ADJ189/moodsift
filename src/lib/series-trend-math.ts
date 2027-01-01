// src/lib/series-trend-math.ts
//
// Pure deterministic layout and SVG path builders for SeasonTrendChart.
// Supports smooth (Fritsch-Carlson monotone cubic), range (min-max bar + avg),
// and straight line (<path>, never <polyline>).
// Zero Svelte imports, explicit .ts imports, Node 26 strip-only safe.

import { classifyRatingValue, type RatingBand, type SeasonStats } from './series-trajectory.ts';

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface AxisDomain {
  readonly floor: number;
  readonly ceil: number;
  readonly range: number;
  readonly ticks: readonly number[];
}

export interface TrendNode {
  readonly season: number;
  readonly avg: number;
  readonly votes: number;
  readonly band: RatingBand;
  readonly minVal: number | null;
  readonly maxVal: number | null;
  readonly minLabel: string | null;
  readonly maxLabel: string | null;
  readonly x: number;
  readonly y: number;
  readonly yMin: number | null;
  readonly yMax: number | null;
  readonly showLabel: boolean;
  readonly showValue: boolean;
}

export interface TrendTick {
  readonly val: number;
  readonly y: number;
}

export interface TrendLayout {
  readonly width: number;
  readonly height: number;
  readonly padLeft: number;
  readonly padRight: number;
  readonly padTop: number;
  readonly padBottom: number;
  readonly innerW: number;
  readonly innerH: number;
  readonly colWidth: number;
  readonly baselineY: number;
  readonly domain: AxisDomain;
  readonly nodes: readonly TrendNode[];
  readonly ticks: readonly TrendTick[];
  readonly meanY: number | null;
  readonly curvePath: string;
  readonly linePath: string;
  readonly areaPath: string;
  readonly topBand: RatingBand;
  readonly ariaSummary: string;
}

function isFinitePoint(p: Point2D): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y);
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(1) : '0.0';
}

/** Fritsch-Carlson monotone cubic Bezier path. Passes through every point and
 * never overshoots adjacent y values. */
export function buildMonotoneCubicPath(rawPts: readonly Point2D[]): string {
  const pts = rawPts.filter(isFinitePoint);
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)}`;
  if (n === 2) {
    return `M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)} L ${fmt(pts[1]!.x)} ${fmt(pts[1]!.y)}`;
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

  let d = `M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i]!;
    const p1 = pts[i + 1]!;
    const seg = dx[i]! / 3;
    const c1x = p0.x + seg;
    const c1y = p0.y + t[i]! * seg;
    const c2x = p1.x - seg;
    const c2y = p1.y - t[i + 1]! * seg;
    d += ` C ${fmt(c1x)} ${fmt(c1y)}, ${fmt(c2x)} ${fmt(c2y)}, ${fmt(p1.x)} ${fmt(p1.y)}`;
  }
  return d;
}

/** Straight-line SVG path (keeps <polyline> count at 0). */
export function buildLinearPath(rawPts: readonly Point2D[]): string {
  const pts = rawPts.filter(isFinitePoint);
  if (pts.length === 0) return '';
  let d = `M ${fmt(pts[0]!.x)} ${fmt(pts[0]!.y)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${fmt(pts[i]!.x)} ${fmt(pts[i]!.y)}`;
  }
  return d;
}

/** Snaps rating domain to whole/half points with at least a 2.0-point span
 * clamped strictly within [0, 10]. */
export function computeAxisDomain(
  values: readonly number[],
  overallAverage: number | null = null,
): AxisDomain {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0 && v <= 10);
  if (overallAverage !== null && Number.isFinite(overallAverage) && overallAverage >= 0 && overallAverage <= 10) {
    clean.push(overallAverage);
  }
  if (clean.length === 0) {
    return { floor: 0, ceil: 10, range: 10, ticks: [0, 5, 10] };
  }

  let lo = Math.min(...clean);
  let hi = Math.max(...clean);

  let floor = Math.max(0, Math.floor((lo - 0.3) * 2) / 2);
  let ceil = Math.min(10, Math.ceil((hi + 0.3) * 2) / 2);

  if (ceil - floor < 2) {
    const mid = (floor + ceil) / 2;
    floor = Math.max(0, Math.floor((mid - 1) * 2) / 2);
    ceil = Math.min(10, floor + 2);
    if (ceil - floor < 2) {
      floor = Math.max(0, ceil - 2);
    }
  }

  const range = Math.max(1, ceil - floor);
  const midTick = Number(((floor + ceil) / 2).toFixed(1));
  return {
    floor,
    ceil,
    range,
    ticks: [floor, midTick, ceil],
  };
}

/** Computes a subset of x-axis indices guaranteed to keep >= minSpacingPx
 * between every pair of consecutive visible labels (works cleanly up to 200+
 * seasons on 320px viewports). */
export function computeVisibleLabelIndices(
  count: number,
  innerW: number,
  minSpacingPx = 42,
): Set<number> {
  const kept: number[] = [];
  if (count <= 0) return new Set();
  if (count === 1) return new Set([0]);
  if (innerW <= 0 || !Number.isFinite(innerW)) return new Set([0, count - 1]);

  const spacing = innerW / (count - 1);
  if (spacing >= minSpacingPx) {
    return new Set(Array.from({ length: count }, (_, i) => i));
  }

  kept.push(0);
  let lastIdx = 0;
  for (let i = 1; i < count - 1; i++) {
    if ((i - lastIdx) * spacing >= minSpacingPx) {
      kept.push(i);
      lastIdx = i;
    }
  }

  const last = count - 1;
  if ((last - lastIdx) * spacing >= minSpacingPx) {
    kept.push(last);
  } else if (kept.length > 1) {
    kept[kept.length - 1] = last;
  } else if (innerW >= minSpacingPx * 0.85) {
    kept.push(last);
  }

  return new Set(kept);
}

/** Computes full pixel-coordinate layout for all three season trend forms. */
export function computeTrendLayout(
  seasons: readonly SeasonStats[],
  overallAverage: number | null,
  containerWidth: number,
  isMobile = false,
): TrendLayout | null {
  const pts = seasons.filter((s) => s.average !== null && Number.isFinite(s.average));
  if (pts.length < 2) return null;

  const width = Math.max(260, Math.min(880, Math.round(Number.isFinite(containerWidth) ? containerWidth : 640)));
  const height = isMobile ? 220 : 240;
  const padLeft = 40;
  const padRight = 18;
  const padTop = 26;
  const padBottom = 34;
  const innerW = Math.max(120, width - padLeft - padRight);
  const innerH = Math.max(100, height - padTop - padBottom);
  const colWidth = innerW / pts.length;

  const extValues: number[] = [];
  for (const p of pts) {
    extValues.push(p.average as number);
    if (p.minEpisode?.rating !== null && p.minEpisode?.rating !== undefined) {
      extValues.push(p.minEpisode.rating);
    }
    if (p.maxEpisode?.rating !== null && p.maxEpisode?.rating !== undefined) {
      extValues.push(p.maxEpisode.rating);
    }
  }

  const domain = computeAxisDomain(extValues, overallAverage);
  const yOf = (val: number) => padTop + (1 - (val - domain.floor) / domain.range) * innerH;
  const baselineY = padTop + innerH;

  // Give end points gentle horizontal padding inside range bars while spanning
  // evenly across innerW so dots and labels never clip the SVG edges.
  const xPad = pts.length <= 20 ? Math.min(18, colWidth * 0.28) : 6;
  const plotW = Math.max(80, innerW - xPad * 2);
  const xOf = (idx: number) => padLeft + xPad + (idx / (pts.length - 1)) * plotW;

  const minLabelGap = pts.length >= 100 ? 50 : 40;
  const labelIndices = computeVisibleLabelIndices(pts.length, plotW, minLabelGap);
  const showValue = colWidth >= 40;

  const nodes: TrendNode[] = pts.map((p, idx) => {
    const avg = p.average as number;
    const minVal =
      p.minEpisode?.rating !== null && p.minEpisode?.rating !== undefined && Number.isFinite(p.minEpisode.rating)
        ? p.minEpisode.rating
        : null;
    const maxVal =
      p.maxEpisode?.rating !== null && p.maxEpisode?.rating !== undefined && Number.isFinite(p.maxEpisode.rating)
        ? p.maxEpisode.rating
        : null;
    return {
      season: p.season,
      avg,
      votes: p.totalVotes,
      band: classifyRatingValue(avg),
      minVal,
      maxVal,
      minLabel:
        p.minEpisode && minVal !== null
          ? `S${p.minEpisode.season}E${p.minEpisode.episode} (${minVal.toFixed(1)})`
          : null,
      maxLabel:
        p.maxEpisode && maxVal !== null
          ? `S${p.maxEpisode.season}E${p.maxEpisode.episode} (${maxVal.toFixed(1)})`
          : null,
      x: xOf(idx),
      y: yOf(avg),
      yMin: minVal !== null ? yOf(minVal) : null,
      yMax: maxVal !== null ? yOf(maxVal) : null,
      showLabel: labelIndices.has(idx),
      showValue,
    };
  });

  const curvePath = buildMonotoneCubicPath(nodes);
  const linePath = buildLinearPath(nodes);
  const areaPath = `${curvePath} L ${fmt(nodes[nodes.length - 1]!.x)} ${fmt(baselineY)} L ${fmt(nodes[0]!.x)} ${fmt(baselineY)} Z`;

  const ticks: TrendTick[] = domain.ticks.map((val) => ({ val, y: yOf(val) }));
  const meanY =
    overallAverage !== null && Number.isFinite(overallAverage) ? yOf(overallAverage) : null;
  const maxAvg = Math.max(...pts.map((p) => p.average as number));
  const topBand = classifyRatingValue(maxAvg);

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    innerW,
    innerH,
    colWidth,
    baselineY,
    domain,
    nodes,
    ticks,
    meanY,
    curvePath,
    linePath,
    areaPath,
    topBand,
    ariaSummary: `Season average trend from season ${pts[0]!.season} (${pts[0]!.average?.toFixed(2)}) to season ${pts[pts.length - 1]!.season} (${pts[pts.length - 1]!.average?.toFixed(2)}), with episode spread, axis ${domain.floor} to ${domain.ceil}`,
  };
}
