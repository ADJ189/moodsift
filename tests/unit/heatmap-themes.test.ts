// Automated tests for heatmap theme persistence and WCAG AA (>= 4.5:1)
// contrast across ALL 8 themes x dark/light modes x 7 rating bands (112 pairs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, test } from 'node:test';
import {
  DEFAULT_HEATMAP_THEME,
  getHeatmapTheme,
  HEATMAP_THEME_KEY,
  HEATMAP_THEMES,
  isHeatmapThemeId,
  setHeatmapTheme,
  type HeatmapThemeId,
} from '../../src/lib/heatmap-theme.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const BANDS = ['peak', 'awesome', 'great', 'good', 'average', 'bad', 'weak'] as const;

type LinearRgb = [number, number, number];

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function oklchToLinearRgb(L: number, C: number, hDeg: number): LinearRgb {
  const hRad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

function parseColor(raw: string): LinearRgb | null {
  const trimmed = raw.trim();
  const hex = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (hex) {
    const clean = hex[1]!;
    return [
      srgbToLinear(parseInt(clean.slice(0, 2), 16) / 255),
      srgbToLinear(parseInt(clean.slice(2, 4), 16) / 255),
      srgbToLinear(parseInt(clean.slice(4, 6), 16) / 255),
    ];
  }
  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(trimmed);
  if (oklch) return oklchToLinearRgb(Number(oklch[1]), Number(oklch[2]), Number(oklch[3]));
  return null;
}

function luminance(rgb: LinearRgb): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(a: LinearRgb, b: LinearRgb): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function extractVars(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm');
  const m = re.exec(css);
  assert.ok(m, `Missing CSS block for ${selector}`);
  const vars: Record<string, string> = {};
  for (const decl of m[1]!.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const key = decl.slice(0, idx).trim();
    const val = decl.slice(idx + 1).trim();
    if (key.startsWith('--')) vars[key] = val;
  }
  return vars;
}

const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function mockStorage(store: Map<string, string>) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

afterEach(() => {
  if (origDesc) Object.defineProperty(globalThis, 'localStorage', origDesc);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('heatmap theme persistence validates ids and falls back to classic', () => {
  const store = new Map<string, string>();
  mockStorage(store);

  assert.equal(DEFAULT_HEATMAP_THEME, 'classic');
  assert.equal(HEATMAP_THEMES.length, 8);
  assert.equal(getHeatmapTheme(), 'classic');

  assert.equal(setHeatmapTheme('cinema'), true);
  assert.equal(store.get(HEATMAP_THEME_KEY), 'cinema');
  assert.equal(getHeatmapTheme(), 'cinema');

  store.set(HEATMAP_THEME_KEY, 'neon-invalid');
  assert.equal(getHeatmapTheme(), 'classic');
  assert.equal(isHeatmapThemeId('unknown'), false);
  assert.equal(setHeatmapTheme('unknown' as HeatmapThemeId), false);

  // Thrown storage access degrades silently
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked');
    },
  });
  assert.equal(getHeatmapTheme(), 'classic');
  assert.equal(setHeatmapTheme('aurora'), false);
});

test('all 8 heatmap themes x dark/light x 7 bands meet WCAG AA >= 4.5:1 contrast', () => {
  const css = readFileSync(resolve(ROOT, 'src/styles/episodes.css'), 'utf8');

  // Verify Classic dark matches locked hex palette + accessible white fg on awesome & weak
  const classicDark = extractVars(css, "[data-heatmap-theme='classic']");
  assert.equal(classicDark['--sg-band-peak-bg'], '#1da1f2');
  assert.equal(classicDark['--sg-band-awesome-bg'], '#186a3b');
  assert.equal(classicDark['--sg-band-great-bg'], '#28b463');
  assert.equal(classicDark['--sg-band-good-bg'], '#f4d03f');
  assert.equal(classicDark['--sg-band-average-bg'], '#f39c12');
  assert.equal(classicDark['--sg-band-bad-bg'], '#e74c3c');
  assert.equal(classicDark['--sg-band-weak-bg'], '#633974');
  assert.equal(classicDark['--sg-band-awesome-fg'], '#ffffff');
  assert.equal(classicDark['--sg-band-weak-fg'], '#ffffff');

  for (const theme of HEATMAP_THEMES) {
    for (const mode of ['dark', 'light'] as const) {
      const selector =
        mode === 'dark'
          ? `[data-heatmap-theme='${theme.id}']`
          : `:root[data-theme='light'] [data-heatmap-theme='${theme.id}']`;
      const vars = extractVars(css, selector);
      for (const band of BANDS) {
        const bgRaw = vars[`--sg-band-${band}-bg`];
        const fgRaw = vars[`--sg-band-${band}-fg`];
        assert.ok(bgRaw, `Missing --sg-band-${band}-bg in ${selector}`);
        assert.ok(fgRaw, `Missing --sg-band-${band}-fg in ${selector}`);
        const bg = parseColor(bgRaw);
        const fg = parseColor(fgRaw);
        assert.ok(bg && fg, `Unparseable colour in ${selector} (${band}): ${bgRaw} / ${fgRaw}`);
        const ratio = contrastRatio(bg, fg);
        assert.ok(
          ratio >= 4.5,
          `Contrast ${ratio.toFixed(2)}:1 < 4.5 in ${selector} band=${band} (${fgRaw} on ${bgRaw})`,
        );
      }
    }
  }
});
