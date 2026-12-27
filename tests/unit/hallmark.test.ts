// Architectural & anti-slop compliance gate (adapted from CompressZ's hallmark.test.ts).
// Runs in milliseconds on both Node 26 (`node --test`) and Bun (`bun test`).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { APP_VERSION } from '../../src/lib/app-version.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

test('manifest hygiene: Svelte 5 present, zero React, zero Deno, version parity', () => {
  const pkg = JSON.parse(read('package.json')) as {
    version: string;
    description: string;
    scripts: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };

  assert.equal(pkg.version, APP_VERSION, 'APP_VERSION must equal package.json version');
  assert.ok(allDeps['svelte'], 'svelte must be installed');
  assert.ok(allDeps['@sentry/svelte'], '@sentry/svelte must be installed');
  assert.equal(allDeps['react'], undefined, 'React must not be present');
  assert.equal(allDeps['react-dom'], undefined, 'react-dom must not be present');
  assert.equal(allDeps['deno'], undefined, 'Deno must not be a dependency');
  assert.ok(!pkg.description.toLowerCase().includes('framework-free'), 'description must reflect Svelte 5');

  for (const [name, cmd] of Object.entries(pkg.scripts)) {
    assert.ok(!name.includes('deno') && !cmd.includes('deno'), `script "${name}" must not reference deno`);
  }
  assert.equal(existsSync(resolve(ROOT, 'deno.json')), false, 'deno.json must be absent');
  assert.equal(existsSync(resolve(ROOT, 'deno.lock')), false, 'deno.lock must be absent');
  assert.equal(existsSync(resolve(ROOT, 'tests/deno')), false, 'tests/deno must be absent');
});

test('bun.lock parity: every package.json dependency exists in bun.lock', () => {
  const lockPath = resolve(ROOT, 'bun.lock');
  assert.equal(existsSync(lockPath), true, 'bun.lock must be committed');
  const lockText = read('bun.lock');
  const pkg = JSON.parse(read('package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  for (const dep of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]) {
    assert.ok(lockText.includes(`"${dep}"`), `bun.lock is missing dependency "${dep}" — run bun install --lockfile-only --save-text-lockfile --offline`);
  }
});

test('dead legacy cleanup: src/screens removed and no stale Cinematch GitHub URLs', () => {
  assert.equal(existsSync(resolve(ROOT, 'src/screens')), false, 'legacy src/screens/ must be deleted');
  const walk = (dir: string): string[] => {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(svelte|ts|css|html)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  for (const file of walk(resolve(ROOT, 'src'))) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('github.com/ADJ189/Cinematch'), `Stale Cinematch URL found in ${file}`);
  }
});

test('CSS floor compliance: focus-visible, reduced-motion, no transition: all', () => {
  const styleDir = resolve(ROOT, 'src/styles');
  const combined = readdirSync(styleDir)
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(resolve(styleDir, f), 'utf8'))
    .join('\n');

  assert.ok(combined.includes(':focus-visible'), 'CSS must define :focus-visible rings');
  assert.ok(combined.includes('prefers-reduced-motion: reduce'), 'CSS must respect prefers-reduced-motion');
  assert.ok(!combined.includes('transition: all'), 'CSS must never use transition: all');
});

test('worker hygiene: /api/recommend removed and COOP/COEP headers preserved', () => {
  const workerSrc = read('worker/index.ts');
  assert.ok(!workerSrc.includes("'/api/recommend'"), 'dead recommend route must stay deleted');
  assert.ok(workerSrc.includes('Cross-Origin-Opener-Policy'), 'COOP header required');
  assert.ok(workerSrc.includes('Cross-Origin-Embedder-Policy'), 'COEP header required');
});
