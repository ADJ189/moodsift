#!/usr/bin/env node
// scripts/sentry-worker-sourcemaps.mjs
//
// Bundles the Cloudflare Worker and manages Sentry source map verification or upload:
//
//   node scripts/sentry-worker-sourcemaps.mjs --check   # dry-run bundle + verify .map linkage
//   node scripts/sentry-worker-sourcemaps.mjs           # dry-run bundle + upload source maps to Sentry
//   node scripts/sentry-worker-sourcemaps.mjs --deploy  # wrangler deploy + upload source maps if SENTRY_AUTH_TOKEN is set
//
// Expects SENTRY_AUTH_TOKEN (or an active `sentry` CLI login) when uploading.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const OUT_DIR = '.wrangler/worker-dist';

const WRANGLER_BIN = resolve(ROOT, 'node_modules/wrangler/bin/wrangler.js');
const SENTRY_BIN = resolve(ROOT, 'node_modules/sentry/dist/bin.cjs');
const SAFE_RELEASE_RE = /^[A-Za-z0-9][A-Za-z0-9._@+/-]{0,199}$/;

export function validateRelease(raw) {
  const value = String(raw ?? '').trim();
  if (!SAFE_RELEASE_RE.test(value) || value.includes('..')) {
    throw new Error(`Invalid SENTRY_RELEASE value: "${value}". Use only [A-Za-z0-9._@+/-] without "..".`);
  }
  return value;
}

function runLocalNode(scriptPath, label, binArgs, extraEnv = {}) {
  if (!existsSync(scriptPath)) {
    throw new Error(`Local ${label} binary not found at ${scriptPath}. Run npm ci first.`);
  }
  const res = spawnSync(process.execPath, [scriptPath, ...binArgs], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, ...extraEnv },
  });
  if (res.error) throw res.error;
  if (res.status !== 0) process.exit(res.status ?? 1);
}

function main() {
  const args = new Set(process.argv.slice(2));
  const isCheck = args.has('--check');
  const isDeploy = args.has('--deploy');
  const release = validateRelease(process.env.SENTRY_RELEASE?.trim() || `moodsift@${PKG.version}`);

  if (isDeploy) {
    runLocalNode(WRANGLER_BIN, 'wrangler', [
      'deploy',
      '--outdir',
      OUT_DIR,
      '--upload-source-maps',
      '--var',
      `SENTRY_RELEASE:${release}`,
    ]);
    if (!process.env.SENTRY_AUTH_TOKEN?.trim()) {
      console.log('Skipping Sentry Worker source map upload (SENTRY_AUTH_TOKEN not set).');
      process.exit(0);
    }
  } else {
    runLocalNode(WRANGLER_BIN, 'wrangler', ['deploy', '--dry-run', '--outdir', OUT_DIR]);
  }

  const sentryEnv = {
    SENTRY_ORG: process.env.SENTRY_ORG || 'adj189',
    SENTRY_PROJECT: process.env.SENTRY_PROJECT || 'moodsift',
  };

  if (isCheck) {
    runLocalNode(SENTRY_BIN, 'sentry', ['sourcemaps', 'resolve', OUT_DIR], sentryEnv);
  } else {
    runLocalNode(SENTRY_BIN, 'sentry', ['sourcemaps', 'upload', OUT_DIR, '--release', release], sentryEnv);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
