// Unit & property tests for src/lib/series-trend-math.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SeriesGraphEpisode } from '../../src/lib/series-graph.ts';
import type { SeasonStats } from '../../src/lib/series-trajectory.ts';
import {
  buildLinearPath,
  buildMonotoneCubicPath,
  computeAxisDomain,
  computeTrendLayout,
  computeVisibleLabelIndices,
} from '../../src/lib/series-trend-math.ts';

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleCubicY(
  p0y: number,
  c1y: number,
  c2y: number,
  p1y: number,
  t: number,
): number {
  const u = 1 - t;
  return u * u * u * p0y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p1y;
}

function makeSeason(season: number, avg: number, minR = avg - 0.5, maxR = avg + 0.5): SeasonStats {
  const ep = (episode: number, rating: number): SeriesGraphEpisode => ({
    season,
    episode,
    rating,
    votes: 200,
    confidence: 'settled',
  });
  return {
    season,
    average: avg,
    totalVotes: 2000,
    ratedCount: 10,
    usableCount: 10,
    minEpisode: ep(1, Math.max(0.1, minR)),
    maxEpisode: ep(10, Math.min(10, maxR)),
    episodes: [],
  };
}

test('buildMonotoneCubicPath passes through every point with zero overshoot and zero NaN', () => {
  const rng = mulberry32(421337);
  for (let trial = 0; trial < 25; trial++) {
    const count = 2 + Math.floor(rng() * 18);
    const pts = Array.from({ length: count }, (_, i) => ({
      x: 40 + i * 32,
      y: 20 + rng() * 180,
    }));

    const path = buildMonotoneCubicPath(pts);
    assert.ok(!path.includes('NaN') && !path.includes('Infinity'), `bad path: ${path}`);
    assert.ok(path.startsWith(`M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`));

    if (count === 2) {
      assert.ok(path.includes(`L ${pts[1]!.x.toFixed(1)} ${pts[1]!.y.toFixed(1)}`));
      continue;
    }

    const segs = [...path.matchAll(/C ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+)/g)];
    assert.equal(segs.length, count - 1);

    for (let i = 0; i < segs.length; i++) {
      const [, , c1yS, , c2yS, p1xS, p1yS] = segs[i]!;
      const c1y = Number(c1yS);
      const c2y = Number(c2yS);
      const p1x = Number(p1xS);
      const p1y = Number(p1yS);
      assert.ok(Math.abs(p1x - pts[i + 1]!.x) <= 0.11, 'endpoint x mismatch');
      assert.ok(Math.abs(p1y - pts[i + 1]!.y) <= 0.11, 'endpoint y mismatch');

      const lo = Math.min(pts[i]!.y, pts[i + 1]!.y) - 0.5;
      const hi = Math.max(pts[i]!.y, pts[i + 1]!.y) + 0.5;
      for (let k = 1; k < 10; k++) {
        const sy = sampleCubicY(pts[i]!.y, c1y, c2y, pts[i + 1]!.y, k / 10);
        assert.ok(sy >= lo && sy <= hi, `overshoot on seg ${i}: ${sy} not in [${lo}, ${hi}]`);
      }
    }
  }

  // Filters non-finite inputs safely
  assert.equal(buildMonotoneCubicPath([]), '');
  assert.equal(buildMonotoneCubicPath([{ x: Number.NaN, y: 10 }, { x: 20, y: 30 }]), 'M 20.0 30.0');
});

test('buildLinearPath emits M/L segments and skips non-finite points', () => {
  const path = buildLinearPath([
    { x: 10, y: 20 },
    { x: Number.POSITIVE_INFINITY, y: 50 },
    { x: 50, y: 80 },
  ]);
  assert.equal(path, 'M 10.0 20.0 L 50.0 80.0');
  assert.equal(buildLinearPath([]), '');
});

test('computeAxisDomain snaps to 0.5, enforces >= 2pt span, and clamps [0, 10]', () => {
  const flat = computeAxisDomain([8.1, 8.2, 8.15], 8.15);
  assert.ok(flat.ceil - flat.floor >= 2);
  assert.ok(flat.floor >= 0 && flat.ceil <= 10);
  assert.equal((flat.floor * 2) % 1, 0);
  assert.equal((flat.ceil * 2) % 1, 0);

  const high = computeAxisDomain([9.8, 10.0], 9.9);
  assert.equal(high.ceil, 10);
  assert.equal(high.floor, 8);

  const hostile = computeAxisDomain([Number.NaN, Number.POSITIVE_INFINITY, -5, 12], null);
  assert.deepEqual(hostile, { floor: 0, ceil: 10, range: 10, ticks: [0, 5, 10] });
});

test('computeVisibleLabelIndices guarantees zero overlap even at 200 seasons on 320px width', () => {
  for (const width of [240, 320, 520, 820]) {
    for (const count of [2, 5, 15, 50, 200]) {
      const kept = [...computeVisibleLabelIndices(count, width, 42)].sort((a, b) => a - b);
      assert.ok(kept.length >= 2, `need >= 2 labels for count=${count}, w=${width}`);
      assert.equal(kept[0], 0);
      assert.equal(kept[kept.length - 1], count - 1);
      const spacing = width / (count - 1);
      for (let i = 1; i < kept.length; i++) {
        const pxGap = (kept[i]! - kept[i - 1]!) * spacing;
        assert.ok(pxGap >= 42 - 1e-9, `overlap detected for count=${count}, w=${width}: gap=${pxGap.toFixed(1)}px`);
      }
    }
  }
});

test('computeTrendLayout strictly increases x and switches height for mobile vs desktop', () => {
  const seasons = Array.from({ length: 15 }, (_, i) => makeSeason(i + 1, 7 + (i % 3) * 0.6));
  const desk = computeTrendLayout(seasons, 7.6, 880, false);
  const mob = computeTrendLayout(seasons, 7.6, 320, true);
  assert.ok(desk && mob);
  assert.equal(desk.height, 240);
  assert.equal(mob.height, 220);
  assert.equal(desk.width, 880);
  assert.equal(mob.width, 320);
  assert.equal(desk.nodes.length, 15);
  assert.equal(mob.nodes.length, 15);
  for (const layout of [desk, mob]) {
    for (let i = 1; i < layout.nodes.length; i++) {
      assert.ok(layout.nodes[i]!.x > layout.nodes[i - 1]!.x);
    }
  }
  assert.ok(!desk.curvePath.includes('NaN'));
  assert.ok(!desk.linePath.includes('NaN'));
  assert.ok(!desk.areaPath.includes('NaN'));
  assert.equal(computeTrendLayout([makeSeason(1, 8.0)], 8.0, 600), null);
});
