#!/usr/bin/env node
// scripts/generate-ai-runtime-manifest.mjs
//
// Generates (or verifies with --check) src/data/ai-runtime-manifest.json with
// exact SHA-256 hashes and byte sizes for the pinned on-device AI runtime JS
// (`@huggingface/transformers`) and ONNX Runtime Web WASM/loader assets
// (`onnxruntime-web`) from the lockfile-verified local `node_modules/` tree.
//
//   npm run ai:runtime:manifest   # regenerate src/data/ai-runtime-manifest.json
//   npm run ai:runtime:check      # fail if committed manifest drifts from node_modules/
//
// jsDelivr and unpkg serve npm tarball dist files verbatim without transpiling
// (unlike esm.sh). Always verify hashes against a clean `npm ci` install.

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST_PATH = resolve(ROOT, 'src/data/ai-runtime-manifest.json');

const RUNTIME_JS_REL = 'dist/transformers.web.min.js';
const ORT_FILES = [
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];

async function hashFile(absPath) {
  const bytes = await readFile(absPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { size: bytes.byteLength, sha256 };
}

export async function buildRuntimeManifest(root = ROOT) {
  const tfPkg = JSON.parse(await readFile(resolve(root, 'node_modules/@huggingface/transformers/package.json'), 'utf8'));
  const ortPkg = JSON.parse(await readFile(resolve(root, 'node_modules/onnxruntime-web/package.json'), 'utf8'));
  const tfVersion = String(tfPkg.version);
  const ortVersion = String(ortPkg.version);

  const jsHash = await hashFile(resolve(root, 'node_modules/@huggingface/transformers', RUNTIME_JS_REL));
  const wasm = {};
  for (const file of ORT_FILES) {
    wasm[file] = await hashFile(resolve(root, 'node_modules/onnxruntime-web/dist', file));
  }

  return {
    schema: 1,
    transformers: {
      package: '@huggingface/transformers',
      version: tfVersion,
      file: RUNTIME_JS_REL,
      size: jsHash.size,
      sha256: jsHash.sha256,
      urls: [
        `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${tfVersion}/${RUNTIME_JS_REL}`,
        `https://fastly.jsdelivr.net/npm/@huggingface/transformers@${tfVersion}/${RUNTIME_JS_REL}`,
        `https://unpkg.com/@huggingface/transformers@${tfVersion}/${RUNTIME_JS_REL}`,
      ],
    },
    onnxruntimeWeb: {
      package: 'onnxruntime-web',
      version: ortVersion,
      baseUrls: [
        `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`,
        `https://fastly.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/`,
        `https://unpkg.com/onnxruntime-web@${ortVersion}/dist/`,
      ],
      files: wasm,
    },
  };
}

async function main() {
  const check = process.argv.includes('--check');
  const next = await buildRuntimeManifest();
  const serialized = JSON.stringify(next, null, 2) + '\n';
  if (check) {
    const current = await readFile(MANIFEST_PATH, 'utf8');
    if (current.replace(/\r\n/g, '\n') !== serialized) {
      console.error('ai-runtime-manifest.json does not match installed packages. Run `npm run ai:runtime:manifest`.');
      process.exit(1);
    }
    console.log('ai-runtime-manifest.json matches installed packages.');
    return;
  }
  await writeFile(MANIFEST_PATH, serialized);
  console.log(`Wrote ${MANIFEST_PATH} (transformers@${next.transformers.version}, onnxruntime-web@${next.onnxruntimeWeb.version}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
