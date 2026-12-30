# Moodsift Local AI Engine Policy

**Applies to:** Moodsift v1.15.0  
**Cloudflare Workers AI:** removed (the former unused `/api/recommend` route was deleted; ranking is 100% deterministic client-side).

## Product decision

Moodsift's recommendation ranking remains deterministic. Local AI is an optional
explanation writer that may only rephrase supplied quiz/search signals. It does
not choose or rerank titles. If local AI is disabled, unready, too slow,
unavailable, or fails output validation, the original rule-based explanation
remains unchanged.

Optimization must never cut loading, initialization, smoke-check, or
output-validation steps just to appear faster. Responsiveness comes from
running in a Web Worker, serializing generation, updating cards in order,
caching successful outputs, and reporting progress.

## Settings modes & pinned lineup

**Settings → AI & Performance** exposes four modes, stored in
`cinematch-local-ai:v1` independently of appearance preferences:

| Mode | Priority policy | Candidate set |
|---|---|---|
| **Best quality** | Prefer the strongest eligible model. | `Qwen3-0.6B` (`q4f16` WebGPU; `q8` WASM on high-resource devices), then `LFM2.5-350M`. Low-resource, mobile, or unknown-memory devices skip `Qwen3-0.6B`. |
| **Balanced** (default) | Best accuracy per MB for strict fact rewording. | `LFM2.5-350M` (`q4f16` WebGPU / `q8` WASM fallback if WebGPU fails). |
| **Fastest** | Smallest viable download first. | `LFM2.5-350M` first, then `Qwen3-0.6B` only if eligible and needed as fallback. |
| **Lightweight / data saver** | Zero downloads and zero inference. | Empty candidate list; keeps deterministic rule-based reasons. |

Earlier `Qwen2.5-0.5B`, `SmolLM2-360M`, `SmolLM2-135M`, and `Gemma-3-270M` tiers
were removed (`SmolLM2-135M` hallucinated; `Gemma-3-270M` trailed `LFM2.5-350M`
on instruction-following while shipping larger weight files).

Model sizes below are **approximate ONNX weight-file sizes only** (not peak RAM
or supporting files):

| Model family | Repository | Pinned commit SHA | WebGPU (`q4f16`) | WASM (`q8`) | License |
|---|---|---|---|---|---|
| `qwen3-0.6b` | `onnx-community/Qwen3-0.6B-ONNX` | `79346d370dfae34801d26993fda9ae2372900fd0` | ~570 MB | ~618 MB | Apache 2.0 |
| `lfm2.5-350m` | `onnx-community/LFM2.5-350M-ONNX` | `7dd4999565b0342c381ba90a3d8fc467d6df19c4` | ~255 MB | ~510 MB | `other` (Liquid Open License — review before commercial use) |

### Taste v3 embedding model (WebGPU-first, selectable `Auto / v3 / v2 / v1`)

`src/lib/taste/embeddings.ts` pins an optional content-embedding model wired
into `src/lib/taste/embedding-worker.ts` and `src/lib/taste/v3-client.ts`
(allowlisted in `worker/model-proxy.ts`, verified against
`src/data/ai-manifest.json`, and cached in bounded IndexedDB via
`src/lib/taste/embedding-cache.ts`, keyed by `revision:textVersion:mediaKey` and
cleared on Erase Taste Memory):

| Model family | Repository | Pinned commit SHA | Dtype / size | Dims / ctx | License |
|---|---|---|---|---|---|
| `bge-small-en-v1.5` | `Xenova/bge-small-en-v1.5` | `ea104dacec62c0de699686887e3f920caeb4f3e3` | `q8` ~34.0 MB | 384-d / 512 | MIT |

Auto-downloads in **Balanced / Best** AI modes (never in **Lightweight / data
saver** mode) with a subtle status banner, probes `navigator.gpu?.requestAdapter()`
(`shader-f16` aware) before falling back to WASM (`wasmMaxThreads` bounded via
`browser-profile.ts`), shares `defaultResourceGuard` (`heavy` / `ai`) with
`llm.ts`, unloads after `60 s` idle, and computes ranking math via **Rust/WASM
ABI v5** (`cosine`, `zscore`, `rank_norm`, `rocchio_centroid`,
`multi_interest_max_sim`, `mmr_select`) with pure-TS fallbacks. See
[Taste-Engine-Benchmark.md](./Taste-Engine-Benchmark.md) for synthetic metrics.

## Required decision and execution order

1. **Read the user's mode.** Data saver returns immediately with zero imports, cache opens, hashes, or network requests.
2. **Detect resources.** `navigator.deviceMemory` (when present), `navigator.hardwareConcurrency`, mobile hints, `crossOriginIsolated`, and real `navigator.gpu.requestAdapter()` with `shader-f16` (heuristics only, not exact free RAM/VRAM).
3. **Build an eligible candidate list.** Skip ineligible models before attempting downloads.
4. **Prepare the runtime.** Load `@huggingface/transformers` v4 from CDN fallbacks (`esm.sh`, `cdn.jsdelivr.net`, `unpkg.com`). **Do not override `wasmPaths`.** Use multi-threaded WASM only when `self.crossOriginIsolated`.
5. **Load one candidate at a time** through the same-origin `/models/` relay.
6. **Wait for full initialization + smoke check.** Run `SMOKE_MESSAGES` deterministically before reporting `ready`.
7. **Generate serially** inside the Worker queue with deterministic decoding.
8. **Strict output checks (`validateExplanation`).**
   - Append Qwen3's documented `/no_think` soft switch when `family === 'qwen3-0.6b'`.
   - Reject `<think>` / `</think>` leakage, empty/multi-line/multi-sentence output, lists/markdown, preambles/refusals, lengths outside 3–20 words or >200 chars, and hallucinated 4-digit years not matching `source.year`.
   - Format checks are **not** a full semantic fact-check.
9. **Fall back safely.** On failure, timeout, or invalid output, keep the original rule-based reasons.

## Same-origin `/models/` relay

`worker/model-proxy.ts` (production Worker before `ASSETS`, mirrored in Vite
dev/preview via `worker/dev-proxy.ts`) serves:

```ts
env.remoteHost = `${origin}/models/`;
env.remotePathTemplate = '{model}/resolve/{revision}/';
```

Security rules:
- Allows only exact repos and 40-char lowercase SHAs from `src/lib/ai-policy.ts` and `src/lib/taste/embeddings.ts` (`main`, branches, tags, and shortened SHAs are rejected).
- `GET` and `HEAD` (plus `Range`) only; client credentials, cookies, and query strings are never forwarded.
- Manual redirect validation (max 5 hops), HTTPS only on `huggingface.co`, `*.huggingface.co`, or `*.hf.co`, no credentials, no non-443 ports.
- Streamed response bodies, `206` / `416` preserved, upstream cookies/CORS headers stripped.
- `pinModelRequestUrl()` in `src/lib/ai-integrity.ts` rewrites any Transformers.js 4.x `resolve/main/...` discovery requests to the active candidate's exact 40-char pinned SHA before fetching (defense-in-depth).

## Hybrid compute: `ort-web` vs. Rust WASM

- **Neural inference** stays in `@huggingface/transformers` / `ort-web` (automatic WebGPU `shader-f16` → WASM SIMD multi-threaded → single-threaded fallback, zero main-bundle bloat).
- **Deterministic math** stays in `crates/moodsift-core` (Rust WASM ABI v4: 27,035 B raw / 13,127 B gz baseline, 26,048 B raw / 12,710 B gz SIMD) for scoring calibration, Bayesian quality, MMR diversity, fuzzy search, CSV parsing, and `moodsift_cosine_batch`.

## Manifest & checksums

`src/data/ai-manifest.json` contains **26 generated SHA-256 + byte-size
entries** across `qwen3-0.6b` (`q4f16`: 5, `q8`: 5), `lfm2.5-350m` (`q4f16`: 6,
`q8`: 6), and `bge-small-en-v1.5` (`q8`: 4). Regenerate with `npm run
ai:manifest`; verify with `npm run ai:manifest:check`. Never hand-edit hashes.
Checksum mismatches fail closed, purge the cached copy, and fall through to the
next eligible candidate.

## Diagnostics & verification status

- **Pure-logic unit tests:** `tests/unit/ai-policy.test.ts`, `tests/unit/local-ai-matrix.test.ts`, `tests/unit/model-proxy.test.ts`, `tests/unit/sha256.test.ts` (run on both Node 26 and Bun). The former duplicate `tests/local-ai-matrix.spec.ts` was deleted.
- **Browser-free Playwright `logic` specs (`npm run test:logic`):** `ai-manifest-script`, `local-ai-diagnostics`, `local-ai-engine`, `local-ai-integrity`, `local-ai-policy`, `model-proxy`.
- **Browser UI spec:** `tests/local-ai-settings.spec.ts`.
- **Not yet run:** real model downloads or live WebGPU/WASM hardware benchmarks (`node scripts/eval-ai-models.mjs --mode=live`). Offline policy checks run via `npm run ai:eval` (`--mode=dry-run`). Do not label any model/backend as hardware-benchmarked until real-device diagnostics run.
