// src/lib/ai-runtime-integrity.ts
//
// Integrity verification for CDN-loaded on-device AI runtime JS
// (`@huggingface/transformers`) and ONNX Runtime Web WASM/loader assets.
// Every remote byte is bounded, streamed through SHA-256, and verified against
// `src/data/ai-runtime-manifest.json` BEFORE being turned into a `blob:` URL
// for `import()` or ORT WASM initialization.
//
// Pure & Node 26 strip-only safe (explicit `.ts` extensions, zero DOM imports).

import { Sha256 } from './sha256.ts';

export interface PinnedFileEntry {
  size: number;
  sha256: string;
}

export interface RuntimeManifestShape {
  schema: number;
  transformers: {
    package: string;
    version: string;
    file: string;
    size: number;
    sha256: string;
    urls: string[];
  };
  onnxruntimeWeb: {
    package: string;
    version: string;
    baseUrls: string[];
    files: Record<string, PinnedFileEntry>;
  };
}

export interface RuntimeSourceFailure {
  url: string;
  message: string;
}

export class RuntimeIntegrityError extends Error {
  readonly url: string;
  readonly reason: 'size-mismatch' | 'sha256-mismatch' | 'bad-status' | 'invalid-manifest';

  constructor(
    url: string,
    reason: 'size-mismatch' | 'sha256-mismatch' | 'bad-status' | 'invalid-manifest',
    message: string,
  ) {
    super(message);
    this.name = 'RuntimeIntegrityError';
    this.url = url;
    this.reason = reason;
  }
}

const HEX64 = /^[0-9a-f]{64}$/;

export function isValidPinnedFile(entry: unknown): entry is PinnedFileEntry {
  if (typeof entry !== 'object' || entry === null) return false;
  const rec = entry as Record<string, unknown>;
  return (
    typeof rec.size === 'number' &&
    Number.isSafeInteger(rec.size) &&
    rec.size > 0 &&
    typeof rec.sha256 === 'string' &&
    HEX64.test(rec.sha256)
  );
}

/** Reads a response body up to `expectedSize` bytes and checks SHA-256 + length. */
export async function fetchVerifiedBytes(
  url: string,
  expected: PinnedFileEntry,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  timeoutMs = 30_000,
): Promise<Uint8Array> {
  if (!isValidPinnedFile(expected)) {
    throw new RuntimeIntegrityError(url, 'invalid-manifest', 'Invalid runtime integrity manifest entry.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'default',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
  try {
    if (!res.ok) {
      throw new RuntimeIntegrityError(url, 'bad-status', `HTTP ${res.status}`);
    }
    const declared = Number(res.headers.get('content-length'));
    const hasEncoding = Boolean(res.headers.get('content-encoding'));
    if (!hasEncoding && Number.isFinite(declared) && declared > expected.size) {
      await res.body?.cancel().catch(() => {});
      throw new RuntimeIntegrityError(url, 'size-mismatch', `Declared size ${declared} exceeds expected ${expected.size}.`);
    }
    if (!res.body) {
      throw new RuntimeIntegrityError(url, 'size-mismatch', 'Empty response body.');
    }

    const reader = res.body.getReader();
    const hasher = new Sha256();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > expected.size) {
          await reader.cancel().catch(() => {});
          throw new RuntimeIntegrityError(url, 'size-mismatch', `Response exceeded expected ${expected.size} bytes.`);
        }
        hasher.update(value);
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    if (total !== expected.size) {
      throw new RuntimeIntegrityError(url, 'size-mismatch', `Expected ${expected.size} bytes, got ${total}.`);
    }
    const digest = hasher.digestHex();
    if (digest !== expected.sha256) {
      throw new RuntimeIntegrityError(url, 'sha256-mismatch', `SHA-256 mismatch (got ${digest.slice(0, 12)}...).`);
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

export interface VerifiedImportDeps {
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (url: string) => void;
  importModule: (blobUrl: string) => Promise<unknown>;
  timeoutMs?: number;
}

/** Downloads the pinned self-contained Transformers.js bundle from the first
 * mirror whose bytes match SHA-256 + size, executes it via a temporary `blob:`
 * URL, and revokes the URL immediately after import completes. The pinned
 * artifact must have zero bare module imports so `import(blobUrl)` links
 * without external specifiers. Returns `{ mod, sourceUrl }` or `{ ok: false, failures }`. */
export async function importVerifiedRuntime(
  manifest: RuntimeManifestShape,
  deps: VerifiedImportDeps,
): Promise<{ ok: true; mod: unknown; sourceUrl: string } | { ok: false; failures: RuntimeSourceFailure[] }> {
  const spec = manifest.transformers;
  const failures: RuntimeSourceFailure[] = [];
  if (!isValidPinnedFile(spec) || !Array.isArray(spec.urls) || spec.urls.length === 0) {
    return { ok: false, failures: [{ url: '', message: 'Invalid AI runtime manifest.' }] };
  }

  for (const url of spec.urls) {
    let blobUrl: string | null = null;
    try {
      const bytes = await fetchVerifiedBytes(url, { size: spec.size, sha256: spec.sha256 }, deps.fetchImpl, deps.timeoutMs);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      blobUrl = deps.createObjectUrl(new Blob([copy], { type: 'text/javascript' }));
      const mod = await deps.importModule(blobUrl);
      return { ok: true, mod, sourceUrl: url };
    } catch (err) {
      failures.push({ url, message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (blobUrl) {
        try {
          deps.revokeObjectUrl(blobUrl);
        } catch {
          // Best-effort revocation
        }
      }
    }
  }
  return { ok: false, failures };
}

function fileBaseName(rawUrl: string): string | null {
  try {
    const pathname = new URL(rawUrl).pathname;
    const idx = pathname.lastIndexOf('/');
    return idx >= 0 ? pathname.slice(idx + 1) : null;
  } catch {
    return null;
  }
}

export interface VerifiedWasmDeps {
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (url: string) => void;
  timeoutMs?: number;
}

/** Downloads and SHA-256 verifies a pinned pair of ONNX Runtime Web loader
 * (`.mjs`) and binary (`.wasm`) files, returning verified `blob:` URLs.
 * Fails closed when `wasmPaths` refers to a version not listed in the runtime
 * manifest, when an asset is unpinned, or when verification fails on all mirrors. */
export async function resolveVerifiedWasmUrls(
  wasmPaths: { mjs: string; wasm: string },
  manifest: RuntimeManifestShape,
  deps: VerifiedWasmDeps,
): Promise<
  | { matched: false; failures: RuntimeSourceFailure[] }
  | { matched: true; ok: true; mjsUrl: string; wasmUrl: string; sourceHost: string; release: () => void }
  | { matched: true; ok: false; failures: RuntimeSourceFailure[] }
> {
  const ort = manifest.onnxruntimeWeb;
  const versionToken = `onnxruntime-web@${ort.version}/`;
  if (!wasmPaths.wasm.includes(versionToken) && !wasmPaths.mjs.includes(versionToken)) {
    return {
      matched: false,
      failures: [
        {
          url: wasmPaths.wasm,
          message: `ONNX Runtime Web version mismatch (expected ${ort.version}).`,
        },
      ],
    };
  }
  const mjsFile = fileBaseName(wasmPaths.mjs);
  const wasmFile = fileBaseName(wasmPaths.wasm);
  const mjsExpected = mjsFile ? ort.files[mjsFile] : undefined;
  const wasmExpected = wasmFile ? ort.files[wasmFile] : undefined;
  if (!mjsFile || !wasmFile || !isValidPinnedFile(mjsExpected) || !isValidPinnedFile(wasmExpected)) {
    return {
      matched: true,
      ok: false,
      failures: [{ url: wasmPaths.wasm, message: 'ONNX WASM asset is not pinned in ai-runtime-manifest.json.' }],
    };
  }

  const failures: RuntimeSourceFailure[] = [];
  for (const base of ort.baseUrls) {
    const mjsSrc = `${base}${mjsFile}`;
    const wasmSrc = `${base}${wasmFile}`;
    let mjsUrl: string | null = null;
    let wasmUrl: string | null = null;
    try {
      const mjsBytes = await fetchVerifiedBytes(mjsSrc, mjsExpected, deps.fetchImpl, deps.timeoutMs ?? 30_000);
      const wasmBytes = await fetchVerifiedBytes(wasmSrc, wasmExpected, deps.fetchImpl, deps.timeoutMs ?? 60_000);
      const mjsBuf = new Uint8Array(mjsBytes.byteLength);
      mjsBuf.set(mjsBytes);
      const wasmBuf = new Uint8Array(wasmBytes.byteLength);
      wasmBuf.set(wasmBytes);
      mjsUrl = deps.createObjectUrl(new Blob([mjsBuf], { type: 'text/javascript' }));
      wasmUrl = deps.createObjectUrl(new Blob([wasmBuf], { type: 'application/wasm' }));
      const createdMjs = mjsUrl;
      const createdWasm = wasmUrl;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        try {
          deps.revokeObjectUrl(createdMjs);
        } catch {
          // Best-effort revocation
        }
        try {
          deps.revokeObjectUrl(createdWasm);
        } catch {
          // Best-effort revocation
        }
      };
      return {
        matched: true,
        ok: true,
        mjsUrl: createdMjs,
        wasmUrl: createdWasm,
        sourceHost: new URL(base).host,
        release,
      };
    } catch (err) {
      if (mjsUrl) deps.revokeObjectUrl(mjsUrl);
      if (wasmUrl) deps.revokeObjectUrl(wasmUrl);
      failures.push({ url: mjsSrc, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { matched: true, ok: false, failures };
}
