// src/lib/wasm/verifiedWasm.ts
//
// Integrity-verified loader for self-hosted Moodsift WASM binaries
// (adapted from CompressZ's verifiedWasm.ts).
// Validates WebAssembly magic/version header and SHA-256 allowlist digest
// before calling `WebAssembly.instantiate`.

import { sha256Hex } from '../sha256.ts';
import { WASM_SHA256, type TrustedWasmUrl } from './wasmChecksums.ts';

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00] as const;

export function hasValidWasmHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== WASM_MAGIC[i]) return false;
  }
  return true;
}

export function verifyWasmBytes(url: TrustedWasmUrl, bytes: Uint8Array): boolean {
  if (!hasValidWasmHeader(bytes)) return false;
  const expected = WASM_SHA256[url];
  if (!expected || expected.length !== 64) return false;
  return sha256Hex(bytes) === expected;
}

export async function loadVerifiedWasm(
  url: TrustedWasmUrl,
  fetchImpl: typeof fetch = fetch
): Promise<WebAssembly.WebAssemblyInstantiatedSource | null> {
  try {
    const res = await fetchImpl(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!verifyWasmBytes(url, bytes)) return null;
    return await WebAssembly.instantiate(bytes, {});
  } catch {
    return null;
  }
}

export async function loadMoodsiftCoreAbi5<T extends { moodsift_abi_version(): number }>(
  url: TrustedWasmUrl,
  requiredFns: readonly (keyof T & string)[],
  requireMemory = false
): Promise<T | null> {
  const inst = await loadVerifiedWasm(url);
  if (!inst) return null;
  const ex = inst.instance.exports as Record<string, unknown>;
  if (requireMemory && !(ex.memory instanceof WebAssembly.Memory)) return null;
  if (typeof ex.moodsift_abi_version !== 'function' || (ex.moodsift_abi_version as () => number)() !== 5) {
    return null;
  }
  for (const name of requiredFns) {
    if (typeof ex[name] !== 'function') return null;
  }
  return ex as unknown as T;
}
