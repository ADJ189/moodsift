// Automated WCAG AA contrast gate across ALL 8 palettes x dark/light
// plus zero hardcoded #0a0714 foreground regression check.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '..', '..');

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test('all 8 palettes (dark & light) meet WCAG AA contrast ratios', () => {
  const src =
    readFileSync(resolve(ROOT, 'src/styles/tokens.css'), 'utf8') +
    '\n' +
    readFileSync(resolve(ROOT, 'src/styles/palettes.css'), 'utf8');
  const re = /(:root\[data-palette='([^']+)'\]\[data-theme='([^']+)'\]|:root\[data-theme='light'\]|:root)\s*\{([^}]+)\}/g;
  const failures: string[] = [];
  let checkedThemes = 0;

  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[2] ? `${m[2]}-${m[3]}` : m[1]!.includes('light') ? 'aurora-light' : 'aurora-dark';
    const body = m[4]!;
    const get = (k: string) => body.match(new RegExp(`--${k}:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? null;
    const surf = get('surface');
    const sh = get('surface-hover');
    const tp = get('text-primary');
    const ts = get('text-secondary');
    const tm = get('text-muted');
    const vio = get('violet');
    const oa = get('on-accent');
    if (!surf || !tm) continue;
    checkedThemes++;

    const pairs: [string, string | null, string | null, number][] = [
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
  assert.ok(checkedThemes >= 16, `expected >= 16 theme blocks, checked ${checkedThemes}`);
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('CSS uses semantic --on-accent instead of hardcoded #0a0714 foregrounds', () => {
  const styleDir = resolve(ROOT, 'src/styles');
  const offenders: string[] = [];
  for (const file of readdirSync(styleDir).filter((f) => f.endsWith('.css'))) {
    const content = readFileSync(resolve(styleDir, file), 'utf8');
    if (/color:\s*#0a0714\b/i.test(content)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `hardcoded #0a0714 foreground in: ${offenders.join(', ')}`);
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
