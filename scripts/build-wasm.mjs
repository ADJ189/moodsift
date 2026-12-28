#!/usr/bin/env node
/**
 * scripts/build-wasm.mjs — Pure-Cargo Rust/WASM build pipeline (no wasm-pack),
 * adapted from CompressZ. Compiles `crates/moodsift-core` to:
 *   - public/wasm/moodsift_core.wasm
 *   - public/wasm/moodsift_core_simd.wasm (+simd128)
 * Verifies gzipped size stays under the 150 KB budget, and generates
 * `src/lib/wasm/wasmChecksums.ts` with SHA-256 allowlist digests.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CRATES_DIR = join(ROOT, 'crates');
const MANIFEST = join(CRATES_DIR, 'Cargo.toml');
const OUT_DIR = join(ROOT, 'public', 'wasm');
const CHECKSUM_FILE = join(ROOT, 'src', 'lib', 'wasm', 'wasmChecksums.ts');
const MAX_GZIP_BYTES = 150 * 1024;

const cargoCandidates = [
  join(homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo'),
  'cargo',
];
const cargoBin = cargoCandidates.find((p) => p === 'cargo' || existsSync(p)) ?? 'cargo';

function resolveWindowsMsvcEnv(baseEnv) {
  if (process.platform !== 'win32') return baseEnv;
  const env = { ...baseEnv };
  const vsRoots = [
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Tools\\MSVC',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC',
    'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC',
  ];
  let msvcVerDir = '';
  for (const root of vsRoots) {
    if (!existsSync(root)) continue;
    const versions = readdirSync(root).sort().reverse();
    if (versions.length > 0) {
      msvcVerDir = join(root, versions[0]);
      break;
    }
  }
  if (msvcVerDir) {
    const linkDir = join(msvcVerDir, 'bin', 'Hostx64', 'x64');
    const msvcLib = join(msvcVerDir, 'lib', 'x64');
    const msvcInc = join(msvcVerDir, 'include');
    if (existsSync(join(linkDir, 'link.exe'))) {
      env.PATH = `${linkDir};${env.PATH || ''}`;
      const libParts = [msvcLib];
      const incParts = [msvcInc];
      const wkLibBase = 'C:\\Program Files (x86)\\Windows Kits\\10\\Lib';
      if (existsSync(wkLibBase)) {
        const sdkVersions = readdirSync(wkLibBase).filter((d) => /^\d+\./.test(d)).sort().reverse();
        if (sdkVersions.length > 0) {
          libParts.push(join(wkLibBase, sdkVersions[0], 'um', 'x64'));
          libParts.push(join(wkLibBase, sdkVersions[0], 'ucrt', 'x64'));
        }
      }
      const wkIncBase = 'C:\\Program Files (x86)\\Windows Kits\\10\\Include';
      if (existsSync(wkIncBase)) {
        const sdkVersions = readdirSync(wkIncBase).filter((d) => /^\d+\./.test(d)).sort().reverse();
        if (sdkVersions.length > 0) {
          incParts.push(join(wkIncBase, sdkVersions[0], 'ucrt'));
          incParts.push(join(wkIncBase, sdkVersions[0], 'um'));
          incParts.push(join(wkIncBase, sdkVersions[0], 'shared'));
        }
      }
      env.LIB = [env.LIB, ...libParts].filter(Boolean).join(';');
      env.INCLUDE = [env.INCLUDE, ...incParts].filter(Boolean).join(';');
    }
  }
  return env;
}

const baseEnv = resolveWindowsMsvcEnv(process.env);
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(join(ROOT, 'src', 'lib', 'wasm'), { recursive: true });

if (process.argv.includes('--test')) {
  execFileSync(cargoBin, ['test', '--manifest-path', MANIFEST, '--workspace'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: baseEnv,
  });
  execFileSync(
    cargoBin,
    ['clippy', '--manifest-path', MANIFEST, '--workspace', '--target', 'wasm32-unknown-unknown', '--', '-D', 'warnings'],
    { cwd: ROOT, stdio: 'inherit', env: baseEnv }
  );
  process.exit(0);
}

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

const checksums = {};
for (const simd of [false, true]) {
  const targetDir = simd ? join(CRATES_DIR, 'target-simd') : join(CRATES_DIR, 'target');
  const env = { ...baseEnv };
  if (simd) env.RUSTFLAGS = [env.RUSTFLAGS, '-C target-feature=+simd128'].filter(Boolean).join(' ');

  execFileSync(
    cargoBin,
    ['build', '--manifest-path', MANIFEST, '-p', 'moodsift-core', '--target', 'wasm32-unknown-unknown', '--target-dir', targetDir, '--release'],
    { cwd: ROOT, stdio: 'inherit', env }
  );

  const builtPath = join(targetDir, 'wasm32-unknown-unknown', 'release', 'moodsift_core.wasm');
  const outName = simd ? 'moodsift_core_simd.wasm' : 'moodsift_core.wasm';
  const outPath = join(OUT_DIR, outName);
  const bytes = readFileSync(builtPath);
  const gzBytes = gzipSync(bytes);
  if (gzBytes.byteLength > MAX_GZIP_BYTES) {
    throw new Error(`${outName} exceeded 150 KB gz budget (${gzBytes.byteLength} bytes)`);
  }
  writeFileSync(outPath, bytes);
  checksums[`/wasm/${outName}`] = sha256Hex(bytes);
  console.log(`Built ${outName}: ${bytes.byteLength} B raw / ${gzBytes.byteLength} B gz`);
}

const lines = [
  '// Auto-generated by scripts/build-wasm.mjs — do not edit manually.',
  'export const WASM_SHA256 = {',
  ...Object.entries(checksums).map(([k, v]) => `  "${k}": "${v}",`),
  '} as const;',
  '',
  'export type TrustedWasmUrl = keyof typeof WASM_SHA256;',
  '',
];
writeFileSync(CHECKSUM_FILE, lines.join('\n'), 'utf8');
console.log(`Updated ${CHECKSUM_FILE}`);
