# Taste Engine v3 Test & Benchmark Report

Date: `2026-12-30`
Recommendation: **Keep Taste v3 shadow-only. Do not promote to visible ranking.**

Every accuracy evaluation in this report uses **synthetic** ratings (either synthetic persona embeddings or real `bge-small-en-v1.5` embeddings over synthetic catalogs/personas). Synthetic data can **never** satisfy the real-data promotion gate.

---

## 1. Environment & Git Baseline

| Item | Value |
| --- | --- |
| Branch / `HEAD` | `Quadro` @ `d99adbd` (27 commits ahead of `origin/main` `74238bf`) |
| `origin/main` | `74238bf` (`Merge pull request #102 from ADJ189/Quadro`) |
| Plan base commit `1d4ac00` | Absent in clone; current dirty working tree used as baseline |
| Commits created | None (per maintainer instruction: left uncommitted for review) |
| Toolchain | Node `v26.15.1`, npm `11.21.3`, Bun `1.5.0`, Playwright `1.66.1`, Windows PowerShell 5.1 |
| Model pinned | `Xenova/bge-small-en-v1.5` (`q8`, 384-d, ~34 MB, MIT, rev `ea104dacec62c0de699686887e3f920caeb4f3e3`) |
| Frozen eval config | `tests/fixtures/taste-eval-config.json` SHA-256 `f92d64a7fba021884df5588c94f3f70c21402bb449fb6657da0073c9ff4b83a0` |
| Private ignores | `data-private/`, `*.ratings.csv`, `taste-vectors*.json`, `.cache/taste/` ignored; `tests/fixtures/taste-golden-vectors.json` tracked |

---

## 2. Flaws Found & Fixes Applied

### Track A (tests / harness / docs) — Applied

1. **Duplicate `profile-cutoff-3.5` ablation** ([taste-eval.mjs](../scripts/taste-eval.mjs), [taste-eval-config.json](../tests/fixtures/taste-eval-config.json), [taste-eval-harness.test.ts](../tests/unit/taste-eval-harness.test.ts)): default `p` already used `r.value >= 3.5`, so `cutoff-3.5` only disabled negative weights — identical to `negative-centroid-off` (`+0.051` for both). Replaced with `profile-centered` (`(r - 3.0) / 2.0`, matching `v3-client.ts`).
2. **Sign inversion in benchmark doc** ([Taste-Engine-Benchmark.md](./Taste-Engine-Benchmark.md)): `recency-shift` was written as `+0.184` instead of **`-0.184` F-NDCG@10** (a regression of `0.184`).
3. **Ratings hash clarification** ([taste-eval.mjs](../scripts/taste-eval.mjs), [Taste-Catalog-Schema.md](./Taste-Catalog-Schema.md)): report now emits both `ratingsFileHash` (`053bc6b7…`, whole wrapper file) and `ratingsHash` (`b2ff9a2b…`, normalized signal array).
4. **CSV gate caveats**: Letterboxd CSV rows lack `timestampMs` (falling back to stratified k-fold), and real datasets without slice/persona labels automatically fail `slice-regressions`.

### Track B (product code, maintainer-approved) — Applied

1. **Holdout split parity** ([shadow.ts](../src/lib/taste/shadow.ts), [v3-client.ts](../src/lib/taste/v3-client.ts)): `evaluateV1Holdout()` now accepts `strategy: HoldoutSplitStrategy = 'stride'`, and `evaluateV3Shadow()` passes `strategy` so v1, v2, and v3 use identical holdout splits.
2. **Model integrity enforcement & reporting** ([embedding-worker.ts](../src/lib/taste/embedding-worker.ts), [v3-client.ts](../src/lib/taste/v3-client.ts)): added `discardCached` callback and best-effort `tracker.preflight()` over `transformers` caches; integrity mismatches now emit `error: 'integrity-failed'` → `fallbackReason: 'integrity-failed'` instead of masking as `'model-unavailable'`. Verified live in Chromium (`Using Taste v2 fallback (integrity-failed).`).

---

## 3. Additional Product Bugs Found & Fixed (Second Pass)

All four issues discovered during the live run were fixed with maintainer approval:

| Severity | Location | Before | After (Verified Live) |
| --- | --- | --- | --- |
| **High** | [profile.ts](../src/lib/profile.ts) `GENRE_VALUES` (`L178`) | Filtered to 9 v1 genres; stripped `family, western, crime`, etc. (`tv:1`: `full:199:9ebc45f6440f8e39` / `0.9918–0.9939`, `movie:5`: `full:223:c54f41356102f0e8` / `0.9778–0.9828`). | Imports `EXPANDED_GENRES` (all 21 genres) from `src/lib/taste/spec.ts`. Exact byte-for-byte golden text fingerprint match: `tv:1` `full:216:18e581a2fa1b2b04` (**`0.997261`**), `movie:5` `full:239:468574459974f784` (**`0.997452`**). Remaining ~0.0025 delta is cross-runtime `q8` rounding (`onnxruntime-web` WASM vs `onnxruntime-node` CPU). |
| **Medium** | [v3-client.ts](../src/lib/taste/v3-client.ts) worker status handler | Emitted `state: 'ready'` as soon as model loaded; `lastSummary` arrived **2,561 ms** (desktop) / **2,584 ms** (mobile) later. | Stays in `'embedding'` on worker `'ready'` until `runV3ShadowEvaluation` publishes `lastSummary`. Measured gap dropped to **187 ms** (desktop) / **135 ms** (mobile) (Settings open animation + DOM render). |
| **Medium** | [v3-client.ts](../src/lib/taste/v3-client.ts) `evaluateV3Shadow` | Browser export emitted `meetsPromotionGate: true` from 9 within-holdout ratings alone. | Always `false` in browser client (documented: offline `scripts/taste-eval.mjs --gate` owns the frozen full-pool promotion gate). Verified in unit test + live export JSON. |
| **Low/Med** | [v3-client.ts](../src/lib/taste/v3-client.ts) `runV3ShadowEvaluation` | 4 calibration seeds with empty `profileCatalog` still embedded 12 candidates (`0` matched). | Short-circuits with `fallbackReason: 'insufficient-ratings'` and `0` candidates embedded when `< 4` rated titles match `uniqueItems`. |

---

## 4. Verification Results

| Gate / Command | Result | Notes |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | `tsc --noEmit --runExternalCode && svelte-check` → 0 errors, 0 warnings (required unsandboxed IPC on Windows) |
| `npm run lint` | **PASS** | `oxlint` → 0 warnings, 0 errors (195 files, 96 rules, 205 ms) |
| `npm run test:unit` (Node 26) | **PASS** | 148/148 pass across 25 files (1.5 s) |
| `npm run test:unit:bun` (Bun 1.5) | **PASS** | 148/148 pass across 25 files (1.4 s) |
| `npm run test:logic` | **PASS** | 94/94 pass (1.9 s, zero browser launch) |
| `npm run build:e2e` & `build:e2e:nokey` | **PASS** | Built cleanly after Track B fixes; reused via `PLAYWRIGHT_SKIP_BUILD=1` |
| `tests/taste-shadow-ui.spec.ts` (desktop + mobile) | **PASS** | 8/8 pass incl. new seeded lightweight zero-`/models/` test |
| `tests/taste-v3-live.spec.ts` default skip | **PASS** | 5 skipped, zero model download without `TASTE_LIVE=1` |
| `tests/taste-v3-live.spec.ts` (`TASTE_LIVE=1`, desktop cheap tests) | **PASS** | 4/4 pass: 404 fallback, corrupted ONNX (`integrity-failed`, not cached), abort mid-batch, v1+Balanced download gating |
| `tests/taste-v3-live.spec.ts` (`TASTE_LIVE=1`, happy path, post-fix) | **PASS** | 2/2 pass (desktop 57.0 s, mobile 59.7 s): exact golden text fingerprints, cross-runtime `q8` parity `> 0.995` (`0.997261` / `0.997452`), `41 hit / 0 computed` reload, identical metrics, `meetsPromotionGate: false`, clear-recompute, staleness, privacy, 0 page errors |
| `npm test` (full Chromium desktop + mobile) | **PASS** | 254 passed, 19 skipped (pre-second-pass; unit + live re-verified after second-pass fixes) |

---

## 5. Benchmark Results (All Synthetic — Separated by Dataset)

### 5a. Synthetic Personas (`npm run taste:eval`, synthetic embeddings, 6 personas × 5 seeds, H-metrics)

| Engine | PairAcc | H-NDCG@10 | H-P@10 | MAE | ILD |
| --- | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 61.3% | 0.655 | 0.463 | 1.573 | 0.692 |
| `v2-fixed` | 68.7% | 0.698 | 0.500 | 1.001 | 0.728 |
| `v3-pure` | 63.0% | 0.665 | 0.480 | 1.094 | 0.494 |
| `v3-fixed-0.15-z` | 71.2% | 0.731 | 0.517 | 0.973 | 0.703 |
| `v3-fixed-0.25-z` | 71.8% | 0.738 | 0.513 | 0.967 | 0.692 |
| `v3-fixed-0.40-z` | 71.0% | 0.748 | 0.530 | 0.965 | 0.664 |
| `v3-adaptive-z` | **73.6%** | **0.763** | **0.533** | 0.934 | 0.680 |
| `v3-adaptive-rank` | 73.2% | 0.759 | 0.530 | **0.901** | 0.687 |

Determinism: `PASS`. Projected cache / 1,000 titles: ~`1,500 KB`.

### 5b. 240-Title Frozen Fixture (Real `bge-small-en-v1.5` Vectors, Synthetic Ratings, Full-Pool F-Metrics)

| Runner | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 | MAE | PairAcc | ILD | Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 0.035 | 0.086 | 0.033 | 0.075 | 1.419 | 52.7% | 0.345 | 0.047 |
| `v2-fixed` *(baseline)* | 0.120 | 0.132 | 0.050 | 0.108 | **0.912** | **59.4%** | **0.407** | 0.047 |
| `v3-pure` | 0.036 | 0.063 | 0.033 | 0.067 | 1.066 | 55.8% | 0.211 | 0.047 |
| `v3-fixed-0.15-z` | **0.147** | **0.158** | **0.067** | **0.136** | 0.973 | 58.0% | 0.381 | 0.047 |
| `v3-fixed-0.25-z` | 0.118 | 0.130 | 0.067 | 0.136 | 0.967 | 56.9% | 0.374 | 0.047 |
| `v3-fixed-0.40-z` | 0.085 | 0.107 | 0.050 | 0.108 | 0.983 | 54.6% | 0.352 | 0.047 |
| `v3-adaptive-z` *(primary)* | 0.103 | 0.127 | 0.050 | 0.108 | 0.976 | 56.3% | 0.368 | 0.047 |
| `v3-adaptive-rank` | 0.115 | 0.127 | 0.050 | 0.108 | 1.085 | 56.7% | 0.352 | 0.047 |

Ablations vs `v3-adaptive-z` (`ΔF-NDCG@10`): `mmr-off +0.008`, `negative-centroid-off +0.051`, `recency-decay-off +0.025`, `multi-interest-off +0.007`, **`profile-centered +0.007`** (fixed from duplicate `+0.051`), `template-overview-only -0.005`, `template-genres-overview -0.001`, `template-no-title -0.000`.

### 5c. 600-Title Synthetic Stress Dataset (`data-private/phase7-synthetic/`, Real `bge-small-en-v1.5` Vectors)

Embedded in **3,289 ms** total on warm Node CPU (`p50 = 553.1 ms`, `p95 = 675.0 ms` per 150-title pool).

| Runner | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 | MAE | PairAcc | ILD | Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | **0.052** | **0.065** | **0.033** | **0.063** | 1.324 | **68.5%** | 0.313 | 0.018 |
| `v2-fixed` *(baseline)* | 0.008 | 0.014 | 0.017 | 0.028 | 0.956 | 58.6% | **0.379** | 0.018 |
| `v3-pure` | 0.023 | 0.031 | 0.017 | 0.021 | 1.008 | 56.9% | 0.183 | 0.018 |
| `v3-fixed-0.15-z` | 0.005 | 0.005 | 0.017 | 0.028 | 0.979 | 62.8% | 0.364 | 0.018 |
| `v3-fixed-0.25-z` | 0.000 | 0.028 | 0.000 | 0.000 | 0.956 | 64.6% | 0.351 | 0.018 |
| `v3-fixed-0.40-z` | 0.000 | 0.020 | 0.000 | 0.000 | **0.926** | 66.2% | 0.331 | 0.018 |
| `v3-adaptive-z` *(primary)* | 0.000 | 0.028 | 0.000 | 0.000 | 0.953 | 64.9% | 0.346 | 0.018 |
| `v3-adaptive-rank` | 0.007 | 0.029 | 0.017 | 0.021 | 0.996 | 64.4% | 0.336 | 0.018 |

*Analytical takeaway:* On 560+ unrated negatives with ~6–8 relevant holdout items per persona, `F-NDCG@10` is sparse/high-variance (a single hit shifts NDCG by `~0.05–0.15`). `v3-adaptive-z` improved `PairAcc` over `v2-fixed` (`58.6% → 64.9%`, `+6.3 pp`) and lowered `MAE` slightly (`-0.003`), while `v2-fixed` kept higher `ILD` (`0.379` vs `0.346`).

---

## 6. Pre-Registered Promotion Gate Verdict

| Criterion | Threshold | 240-Title Fixture | 600-Title Synthetic |
| --- | --- | --- | --- |
| `real-data` | real ratings only | FAIL (`synthetic`) | FAIL (`synthetic`) |
| `min-ratings` | `>= 100` | PASS (`216`) | PASS (`300`) |
| `catalog-size` | `500..1000` | FAIL (`240`) | PASS (`600`) |
| `delta-ndcg@10` | `>= 0.03` | FAIL (`-0.017`) | FAIL (`-0.008`) |
| `bootstrap-ci-lower` | `> 0` | FAIL (`-0.092`) | FAIL (`-0.025`) |
| `delta-precision@10` | `>= 0` | PASS (`0.000`) | FAIL (`-0.017`) |
| `slice-regressions` | `<= 0.02` | FAIL (`recency-shift`: `0.184`) | FAIL (`genre-loyal`: `0.049`) |
| `mae-regression` | `<= 0.05` stars | FAIL (`+0.064`) | PASS (`-0.003`) |
| `cost-cache` | `<= 2048 KB/1000` | PASS (`1500`) | PASS (`1500`) |
| `cost-download` | `<= 40 MB` | PASS (`34`) | PASS (`34`) |
| `cost-embed-recorded` | recorded | PASS (`20367.8 ms` cold) | PASS (`675.0 ms` warm) |
| **Verdict** | all PASS | **FAIL (synthetic blocked)** | **FAIL (synthetic blocked)** |

---

## 7. Phase 5 Live Browser Evidence (`TASTE_LIVE=1`, Post-Fix Verified)

| Metric | `chromium-desktop` | `chromium-mobile` |
| --- | --- | --- |
| Backend | `WASM (CPU fallback)`, `shaderF16: false` | `WASM (CPU fallback)`, `shaderF16: false` |
| Banner ready wall time | `30,722 ms` | `29,234 ms` |
| Summary ready wall time | `30,909 ms` | `29,369 ms` |
| Banner-to-summary gap | **`187 ms`** *(was 2,561 ms)* | **`135 ms`** *(was 2,584 ms)* |
| `/models/` requests | 8 requests, all pinned to `ea104dac…`, ~34.7 MB total, 0 direct HF hosts | 8 requests, identical |
| Coverage (first & reload) | `32 / 40 matched (32 embedded)` | `32 / 40 matched (32 embedded)` |
| First run cache | `0 hit, 41 computed` | `0 hit, 41 computed` |
| Reload cache | **`41 hit, 0 computed`** | **`41 hit, 0 computed`** |
| Holdout NDCG@10 (first = reload) | `0.919 / 0.951 / 0.945` | `0.919 / 0.951 / 0.945` |
| After clear cache | `0 hit, 41 computed` | `0 hit, 41 computed` |
| Staleness check (after rating) | Unchanged (`32 / 40`, `0 hit, 41 computed`) | Unchanged (`32 / 40`, `0 hit, 41 computed`) |
| Export JSON privacy & gate | 23 aggregate fields only, `meetsPromotionGate: false`, 0 leaks | 23 aggregate fields only, `meetsPromotionGate: false`, 0 leaks |
| Golden parity `tv:1` | **`0.997261`** (`full:216:18e581a2fa1b2b04`, exact text match) | **`0.997261`** (`full:216:18e581a2fa1b2b04`, exact text match) |
| Golden parity `movie:5` | **`0.997452`** (`full:239:468574459974f784`, exact text match) | **`0.997452`** (`full:239:468574459974f784`, exact text match) |
| Page errors / disallowed hosts | `0` / `0` | `0` / `0` |

*Evidence files (gitignored):* `data-private/reports/taste-v3-live-chromium-desktop.json`, `data-private/reports/taste-v3-live-chromium-mobile.json`.
*Cross-runtime note:* Same-runtime Node golden tolerance stays `0.999` (`1.000000`). Cross-runtime `q8` browser-WASM vs Node-CPU parity uses `0.995` in `tests/taste-v3-live.spec.ts` due to `~0.0025` INT8 dynamic-batch rounding difference.

---

## 8. Phase 6 Scale & Known-Gap Characterisation

| Gap | Current Measured Behavior | Desired Behavior / Track B Recommendation |
| --- | --- | --- |
| Profile scale (`200` ratings / `150` candidates) | `matched=32`, `embedded=32`, `batch=64`, `vectorFractionProfile=0.160`, `v2H_eval=50`, `v3H_eval=50`, `v2H_mae=1.700`, `v3H_mae=1.094` | Raise or paginate profile embedding cap with persistent IDB cache warming across sessions |
| Candidate slice (`50` candidates) | `embeddedTexts=40` (`8` profile + `32` head), `tailSeen=false` | Rank candidates with v2 before slicing or widen cap above 32 |
| Calibration seeds (`3` seeds) | `v3Summary=null`, `embedCalled=false`, `shadowActive=v1`, `matched=0` | Expected fallback; keep |
| Calibration seeds (`4` seeds, empty `profileCatalog`) | **Fixed:** `summary=null`, `embeddedCands=0` (short-circuits cleanly) | Keep |
| Staleness after rating | Diagnostics unchanged until remount (verified live on desktop & mobile) | Debounce re-evaluation or mark summary `"stale"` in diagnostics UI |
| Download gating | `engineVersion: 'v1'` + Balanced + 4+ ratings still attempts `/models/` (verified live) | Gate model downloads on `engineVersion !== 'v1'` if v1-only users shouldn't download |

---

## 9. Not Tested / Out of Scope

- Real human ratings export (none supplied; synthetic 600-title dataset substituted per maintainer request).
- Real-hardware WebGPU / `shader-f16` (headless Chromium used `WASM (CPU fallback)`).
- Live `TASTE_LIVE=1` runs on Firefox, WebKit, or real iOS Safari / Android hardware.
- Non-English real TMDB overviews.
- Git branch/commit creation (explicitly deferred by maintainer).

---

## 10. Reproduction Commands

```powershell
# Fast offline checks
npm run typecheck
npm run lint
npm run test:unit
npm run test:unit:bun
npm run test:logic

# Benchmarks
npm run taste:eval
node scripts/taste-eval.mjs --mode=dataset --ratings=tests/fixtures/taste-ratings.synthetic.json --catalog=tests/fixtures/taste-catalog.json --vectors-dir=data-private/taste-vectors.fixture --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/fixture-synthetic-fixed.json
node scripts/taste-eval.mjs --mode=dataset --ratings=data-private/phase7-synthetic/ratings-300.synthetic.json --catalog=data-private/phase7-synthetic/catalog-600.json --vectors=data-private/phase7-synthetic/vectors-600.full.json --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/phase7-synthetic-600.json --gate

# Live browser suite (opt-in ~34 MB download)
npm run build:e2e
npm run build:e2e:nokey
$env:PLAYWRIGHT_SKIP_BUILD='1'; $env:TASTE_LIVE='1'
npx playwright test tests/taste-v3-live.spec.ts --project=chromium-desktop --project=chromium-mobile --workers=1

# Maintainer-local real ratings (Phase 7 when real data is ready)
node scripts/taste-embed.mjs --catalog=data-private/catalog.json --out=data-private/vectors.real.json --template=full --cache-dir=data-private/model-cache
node scripts/taste-eval.mjs --mode=dataset --ratings=data-private/ratings.csv --catalog=data-private/catalog.json --vectors=data-private/vectors.real.json --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/real.json --gate
```
