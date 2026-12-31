// Automated WCAG AA contrast gate across ALL palettes x dark/light (supports
// both #RRGGBB hex and oklch(L C H) tokens) plus anti-slop gradient checks.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { contrastRatio, parseColor, type LinearRgb } from './color-contrast-helper.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');

test('all palettes (dark & light, hex & oklch) meet WCAG AA contrast ratios', () => {
  const src =
    readFileSync(resolve(ROOT, 'src/styles/tokens.css'), 'utf8') +
    '\n' +
    readFileSync(resolve(ROOT, 'src/styles/palettes.css'), 'utf8');
  const re = /(:root\[data-palette='([^']+)'\]\[data-theme='([^']+)'\]|:root\[data-theme='light'\]|:root)\s*\{([^}]+)\}/g;
  const failures: string[] = [];
  let checkedThemes = 0;

  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[2] ? `${m[2]}-${m[3]}` : m[1]!.includes('light') ? 'graphite-light' : 'graphite-dark';
    const body = m[4]!;
    const get = (k: string): LinearRgb | null => {
      const val = body.match(new RegExp(`--${k}:\\s*(#[0-9a-fA-F]{6}|oklch\\([^)]+\\))`))?.[1];
      return val ? parseColor(val) : null;
    };
    const surf = get('surface');
    const sh = get('surface-hover');
    const tp = get('text-primary');
    const ts = get('text-secondary');
    const tm = get('text-muted');
    const vio = get('violet');
    const oa = get('on-accent');
    if (!surf || !tm) continue;
    checkedThemes++;

    const pairs: [string, LinearRgb | null, LinearRgb | null, number][] = [
      ['text-primary/surface', tp, surf, 4.5],
      ['text-secondary/surface', ts, surf, 4.5],
      ['text-muted/surface', tm, surf, 4.5],
      ['text-muted/surface-hover', tm, sh, 4.5],
      ['on-accent/violet', oa, vio, 4.5],
      ['violet/surface', vio, surf, 3.0],
    ];
    for (const [label, fg, bg, min] of pairs) {
      if (!fg || !bg) continue;
      const ratio = contrastRatio(fg, bg);
      if (ratio < min) failures.push(`${name} ${label}: ${ratio.toFixed(2)} < ${min}`);
    }
  }
  assert.ok(checkedThemes >= 18, `expected >= 18 theme blocks (9 palettes x 2 modes), checked ${checkedThemes}`);
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('CSS uses semantic --on-accent instead of hardcoded #0a0714 foregrounds', () => {
  const styleDir = resolve(ROOT, 'src/styles');
  const offenders: string[] = [];
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, f.name);
      if (f.isDirectory()) out.push(...walk(full));
      else if (f.name.endsWith('.css')) out.push(full);
    }
    return out;
  };
  for (const full of walk(styleDir)) {
    const content = readFileSync(full, 'utf8');
    if (/color:\s*#0a0714\b/i.test(content)) offenders.push(full);
  }
  assert.deepEqual(offenders, [], `hardcoded #0a0714 foreground in: ${offenders.join(', ')}`);
});

test('tokens.css bans purple-blue linear gradients (--gradient-match / --gradient-warm flat)', () => {
  const tokens = readFileSync(resolve(ROOT, 'src/styles/tokens.css'), 'utf8');
  assert.equal(/--gradient-match:\s*linear-gradient/i.test(tokens), false, '--gradient-match must not use linear-gradient');
  assert.equal(/--gradient-warm:\s*linear-gradient/i.test(tokens), false, '--gradient-warm must not use linear-gradient');
});

test('poster card action pills carry zero backdrop-filter blur layers', () => {
  const resultsCss = readFileSync(resolve(ROOT, 'src/styles/results.css'), 'utf8');
  const cardsCss = readFileSync(resolve(ROOT, 'src/styles/cards.css'), 'utf8');
  const watchlistBlock = resultsCss.match(/\.watchlist-btn\s*\{[^}]*\}/)?.[0] ?? '';
  const badgeBlock = resultsCss.match(/\.poster-match-badge\s*\{[^}]*\}/)?.[0] ?? '';
  const quickBlock = cardsCss.match(/\.result-quick-btn\s*\{[^}]*\}/)?.[0] ?? '';
  assert.equal(/backdrop-filter/i.test(watchlistBlock), false, '.watchlist-btn must not use backdrop-filter');
  assert.equal(/backdrop-filter/i.test(badgeBlock), false, '.poster-match-badge must not use backdrop-filter');
  assert.equal(/backdrop-filter/i.test(quickBlock), false, '.result-quick-btn must not use backdrop-filter');
});
