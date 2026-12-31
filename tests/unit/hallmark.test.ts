// Architectural & anti-slop compliance gate (adapted from CompressZ's hallmark.test.ts).
// Runs in milliseconds on both Node 26 (`node --test`) and Bun (`bun test`).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { APP_VERSION } from '../../src/lib/app-version.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

function stripJsoncTrailingCommas(jsonc: string): string {
  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < jsonc.length; i++) {
    const ch = jsonc[i]!;
    if (inStr) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < jsonc.length && /\s/.test(jsonc[j]!)) j++;
      if (jsonc[j] === '}' || jsonc[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function walkFiles(dir: string, matcher: RegExp): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, matcher));
    else if (matcher.test(entry.name)) out.push(full);
  }
  return out;
}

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

test('bun.lock parity: specs and resolved direct versions match package.json and package-lock.json', () => {
  const syncHint = 'Re-sync with: Remove-Item bun.lock; bun install --lockfile-only --save-text-lockfile --offline';
  assert.equal(existsSync(resolve(ROOT, 'bun.lock')), true, 'bun.lock must be committed');

  const pkg = JSON.parse(read('package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    overrides?: Record<string, string>;
  };
  const npmLock = JSON.parse(read('package-lock.json')) as {
    packages?: Record<string, { version?: string; integrity?: string }>;
  };
  const bunLock = JSON.parse(stripJsoncTrailingCommas(read('bun.lock'))) as {
    workspaces?: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
    overrides?: Record<string, string>;
    packages?: Record<string, unknown[]>;
  };

  const bunRoot = bunLock.workspaces?.[''] ?? {};
  const npmPkgs = npmLock.packages ?? {};
  const bunPkgs = bunLock.packages ?? {};

  for (const section of ['dependencies', 'devDependencies'] as const) {
    const pkgEntries = Object.entries(pkg[section] ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const bunEntries = Object.entries(bunRoot[section] ?? {}).sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(bunEntries, pkgEntries, `bun.lock ${section} specs drifted from package.json. ${syncHint}`);

    for (const [dep] of pkgEntries) {
      const npmMeta = npmPkgs[`node_modules/${dep}`];
      const bunEntry = bunPkgs[dep];
      assert.ok(npmMeta?.version, `package-lock.json missing resolved version for ${dep}`);
      assert.ok(Array.isArray(bunEntry) && typeof bunEntry[0] === 'string', `bun.lock missing resolved package for ${dep}. ${syncHint}`);
      const expectedSpec = `${dep}@${npmMeta.version}`;
      assert.equal(bunEntry[0], expectedSpec, `Version mismatch for ${dep}: bun.lock has ${String(bunEntry[0])}, package-lock.json has ${expectedSpec}. ${syncHint}`);
    }
  }

  const pkgOverrides = Object.entries(pkg.overrides ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const bunOverrides = Object.entries(bunLock.overrides ?? {}).sort(([a], [b]) => a.localeCompare(b));
  assert.deepEqual(bunOverrides, pkgOverrides, `bun.lock overrides drifted from package.json. ${syncHint}`);
});

test('runtime portability: zero Bun.* APIs in src/ or tests/ and guarded scripts/*.mjs', () => {
  const bunApiRe = /\bBun\.(?:serve|file|write|spawn|spawnSync|hash|password|gzipSync|test|env|main|version)\b/;
  for (const file of [
    ...walkFiles(resolve(ROOT, 'src'), /\.(ts|svelte)$/),
    ...walkFiles(resolve(ROOT, 'tests'), /\.ts$/),
    ...walkFiles(resolve(ROOT, 'scripts'), /\.mjs$/),
  ]) {
    const text = readFileSync(file, 'utf8');
    assert.equal(bunApiRe.test(text), false, `Found Bun-only API in ${file}`);
  }
});

test('dead legacy cleanup: src/screens removed and no stale Cinematch GitHub URLs', () => {
  assert.equal(existsSync(resolve(ROOT, 'src/screens')), false, 'legacy src/screens/ must be deleted');
  for (const file of walkFiles(resolve(ROOT, 'src'), /\.(svelte|ts|css|html)$/)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('github.com/ADJ189/Cinematch'), `Stale Cinematch URL found in ${file}`);
  }
});

test('CSS floor compliance: focus-visible, reduced-motion, no transition: all', () => {
  const styleDir = resolve(ROOT, 'src/styles');
  const combined = walkFiles(styleDir, /\.css$/)
    .map((full) => readFileSync(full, 'utf8'))
    .join('\n');

  assert.ok(combined.includes(':focus-visible'), 'CSS must define :focus-visible rings');
  assert.ok(combined.includes('textarea:focus-visible'), 'global CSS must style textarea:focus-visible');
  assert.ok(combined.includes('prefers-reduced-motion: reduce'), 'CSS must respect prefers-reduced-motion');
  assert.ok(!combined.includes('transition: all'), 'CSS must never use transition: all');

  const searchCss = read('src/styles/search.css');
  for (const dead of ['.search-bar', '.search-field', '.search-box-wrap', '.search-panel', '.search-hero-inner', '.search-similar-section']) {
    assert.equal(searchCss.includes(dead), false, `dead selector "${dead}" must stay removed from src/styles/search.css`);
  }
});

test('worker hygiene: /api/recommend removed, proxy routes & COOP/COEP headers preserved', () => {
  const workerSrc = read('worker/index.ts');
  assert.ok(!workerSrc.includes("'/api/recommend'"), 'dead recommend route must stay deleted');
  assert.ok(workerSrc.includes('Cross-Origin-Opener-Policy'), 'COOP header required');
  assert.ok(workerSrc.includes('Cross-Origin-Embedder-Policy'), 'COEP header required');
  assert.ok(workerSrc.includes('TMDB_PREFIX'), 'TMDB Worker relay required');
  assert.ok(workerSrc.includes('OMDB_PATH'), 'OMDb Worker relay required');
  assert.ok(workerSrc.includes('SERIES_GRAPH_PREFIX'), 'Series/Films Graph Worker relay required');
  assert.ok(workerSrc.includes('IMAGE_PREFIX'), 'Image Worker relay required');
});

test('TMDB attribution: text-only disclaimer in Settings About only, absent from Landing, zero logo SVG', () => {
  const notice = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
  assert.equal(read('src/components/landing/LandingScreen.svelte').includes(notice), false, 'Landing must not show TMDB notice (moved to Settings -> About)');
  assert.equal(read('src/components/landing/LandingScreen.svelte').includes('data-tmdb-attribution'), false, 'Landing must not render data-tmdb-attribution');
  assert.ok(read('src/components/settings/SettingsSectionView.svelte').includes(notice), 'Settings About must include TMDB wording');
  assert.equal(existsSync(resolve(ROOT, 'public/tmdb-logo.svg')), false, 'TMDB logo SVG must not be shipped (text-only decision)');
});

test('deferred Jellyfin routes stay absent from router', () => {
  const routerSrc = read('src/lib/router.ts');
  assert.equal(routerSrc.includes("'/library'"), false, '/library route must remain removed');
  assert.equal(routerSrc.includes("'/collections'"), false, '/collections route must remain removed');
});

test('CI & schema hygiene: duplicate matrix spec absent, graphite default in schema', () => {
  assert.equal(existsSync(resolve(ROOT, 'tests/local-ai-matrix.spec.ts')), false, 'duplicate local-ai-matrix.spec.ts must stay deleted');
  const schemaSrc = read('src/lib/settings-schema.ts');
  assert.ok(schemaSrc.includes("defaultValue: 'graphite'"), 'settings-schema palette default must match Cinema Graphite');
});

test('v1.15.0 legacy removal gate: lz-string, theme facade, PosterShelf, SIMD wasm, and LEGACY_MAP absent', () => {
  const pkg = JSON.parse(read('package.json')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal({ ...pkg.dependencies, ...pkg.devDependencies }['lz-string'], undefined, 'lz-string must be removed');
  assert.equal(existsSync(resolve(ROOT, 'src/lib/theme.ts')), false, 'src/lib/theme.ts facade must be deleted');
  assert.equal(existsSync(resolve(ROOT, 'src/components/cards/PosterShelf.svelte')), false, 'orphaned PosterShelf.svelte must be deleted');
  assert.equal(existsSync(resolve(ROOT, 'public/wasm/moodsift_core_simd.wasm')), false, 'duplicate SIMD wasm must be deleted');
  assert.equal(read('src/state/ui.svelte.ts').includes('LEGACY_MAP'), false, 'LEGACY_MAP must stay removed from ui.svelte.ts');
});

test('CSS cascade & naming hygiene: touch.css imported last and index-cards.css renamed to nav.css', () => {
  assert.equal(existsSync(resolve(ROOT, 'src/styles/settings/index-cards.css')), false, 'index-cards.css must stay renamed to nav.css');
  assert.equal(existsSync(resolve(ROOT, 'src/styles/settings/nav.css')), true, 'settings/nav.css must exist');
  const mainSrc = read('src/main.ts');
  const cssImports = [...mainSrc.matchAll(/import\s+'\.\/styles\/([^']+\.css)';/g)].map((m) => m[1]);
  assert.equal(cssImports[cssImports.length - 1], 'touch.css', 'touch.css must be the last stylesheet import so coarse-pointer rules win');
  assert.equal(cssImports.includes('settings/nav.css'), true, 'main.ts must import settings/nav.css');
});

test('CSP boot-script hash matches index.html inline script and script-src avoids unsafe-inline', () => {
  const html = read('index.html').replace(/\r\n/g, '\n');
  const lowerHtml = html.toLowerCase();
  const openTag = '<script>';
  const openStart = lowerHtml.indexOf(openTag);
  const closeStart = openStart >= 0 ? lowerHtml.indexOf('</script>', openStart + openTag.length) : -1;
  assert.ok(openStart >= 0 && closeStart > openStart, 'index.html must contain the inline boot script');
  const scriptBody = html.slice(openStart + openTag.length, closeStart);
  const expectedHash = `'sha256-${createHash('sha256').update(scriptBody, 'utf8').digest('base64')}'`;
  const workerSrc = read('worker/index.ts');
  assert.ok(workerSrc.includes(expectedHash), `worker/index.ts CSP must include ${expectedHash}`);
  const scriptSrcLine = workerSrc.split(/\r?\n/).find((line) => line.includes('script-src ')) ?? '';
  assert.ok(scriptSrcLine.length > 0, 'worker/index.ts must define script-src');
  assert.equal(scriptSrcLine.includes("'unsafe-inline'"), false, 'script-src must not allow unsafe-inline');
});

test('safeHttpsUrl invariant: WatchProviders link is sanitized to https-only in tmdb.ts', () => {
  const tmdbSrc = read('src/lib/tmdb.ts');
  assert.ok(tmdbSrc.includes('export function safeHttpsUrl'), 'tmdb.ts must export safeHttpsUrl');
  assert.ok(tmdbSrc.includes('link: safeHttpsUrl(entry.link)'), 'watch provider links must pass through safeHttpsUrl');
});

test('Series/Films Graph attribution badges are bundled locally and never hotlinked', () => {
  assert.equal(existsSync(resolve(ROOT, 'public/badges/series-graph-light.svg')), true, 'local light badge SVG required');
  assert.equal(existsSync(resolve(ROOT, 'public/badges/series-graph-dark.svg')), true, 'local dark badge SVG required');
  for (const file of walkFiles(resolve(ROOT, 'src'), /\.(svelte|ts|css)$/)) {
    const text = readFileSync(file, 'utf8');
    assert.equal(text.includes('seriesgraph.com/brand/'), false, `Hotlinked Series Graph badge found in ${file}`);
  }
});
