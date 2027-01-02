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
import { contrastRatio, parseColor } from './color-contrast-helper.ts';
import {
  mockLocalStorage,
  mockThrowingLocalStorage,
  restoreLocalStorage,
} from './storage-mock-helper.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const BANDS = ['peak', 'awesome', 'great', 'good', 'average', 'bad', 'weak'] as const;

function extractVars(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm');
  const m = re.exec(css);
  assert.ok(m, `Missing CSS block for ${selector}`);
  const vars: Record<string, string> = {};
  const body = m[1]!.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const decl of body.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const key = decl.slice(0, idx).trim();
    const val = decl.slice(idx + 1).trim();
    if (key.startsWith('--')) vars[key] = val;
  }
  return vars;
}

afterEach(() => {
  restoreLocalStorage();
});

test('heatmap theme persistence validates ids and falls back to classic', () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);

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
  mockThrowingLocalStorage('blocked');
  assert.equal(getHeatmapTheme(), 'classic');
  assert.equal(setHeatmapTheme('aurora'), false);
});

test('all 8 heatmap themes x dark/light x 7 bands meet WCAG AA >= 4.5:1 contrast', () => {
  const css = [
    readFileSync(resolve(ROOT, 'src/styles/episodes/heatmap.css'), 'utf8'),
    readFileSync(resolve(ROOT, 'src/styles/episodes/shell.css'), 'utf8'),
  ].join('\n');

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

  // Crosshair state must never dim rating cell text below full opacity (AA)
  const crosshairBlocks = css.match(/\[data-crosshair-active='true'\][^{]*\{[^}]*\}/g) ?? [];
  for (const block of crosshairBlocks) {
    assert.ok(!/opacity\s*:\s*(?:0(?:\.\d+)?|\.\d+)/.test(block), `Crosshair rule dims cell opacity: ${block}`);
  }

  // Peak cells use a crisp ring (no blur shadow cost on dense grids)
  const peakRule = /\.ep-cell-peak\s*\{([^}]*)\}/.exec(css);
  assert.ok(peakRule, 'Missing .ep-cell-peak rule');
  assert.equal(/0\s+0\s+14px/.test(peakRule[1]!), false, 'Blurred peak shadow should be removed');

  // Trend marks (incl. composited .ep-trend-range-bar opacity) must maintain >= 3:1 non-text contrast
  const rangeBarRule = /\.ep-trend-range-bar\s*\{([^}]*)\}/.exec(css);
  assert.ok(rangeBarRule, 'Missing .ep-trend-range-bar rule');
  const opacityMatch = /opacity\s*:\s*([\d.]+)/.exec(rangeBarRule[1]!);
  const rangeAlpha = opacityMatch ? Number(opacityMatch[1]) : 1;
  const fillMatch = /fill\s*:\s*var\((--[^)]+)\)/.exec(rangeBarRule[1]!);
  const rangeToken = fillMatch?.[1] ?? '--text-secondary';

  const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const fromSrgb = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const compositeOver = (fg: [number, number, number], bg: [number, number, number], a: number): [number, number, number] => [
    fromSrgb(toSrgb(fg[0]) * a + toSrgb(bg[0]) * (1 - a)),
    fromSrgb(toSrgb(fg[1]) * a + toSrgb(bg[1]) * (1 - a)),
    fromSrgb(toSrgb(fg[2]) * a + toSrgb(bg[2]) * (1 - a)),
  ];

  const tokensCss = readFileSync(resolve(ROOT, 'src/styles/tokens.css'), 'utf8');
  for (const [label, selector] of [
    ['dark', ':root'],
    ['light', ":root[data-theme='light']"],
  ] as const) {
    const tVars = extractVars(tokensCss, selector);
    const bg = parseColor(tVars['--bg-1'] ?? '');
    const fg = parseColor(tVars[rangeToken] ?? '');
    const prim = parseColor(tVars['--text-primary'] ?? '');
    assert.ok(bg && fg && prim, `Missing tokens for ${label} trend contrast check`);
    const compositedBar = compositeOver(fg, bg, rangeAlpha);
    assert.ok(
      contrastRatio(bg, compositedBar) >= 3.0,
      `${label} composited .ep-trend-range-bar (opacity ${rangeAlpha}) on --bg-1 was ${contrastRatio(bg, compositedBar).toFixed(2)}:1 < 3.0`,
    );
    assert.ok(contrastRatio(bg, prim) >= 4.5, `${label} --text-primary on --bg-1 must be >= 4.5:1`);
  }
});
