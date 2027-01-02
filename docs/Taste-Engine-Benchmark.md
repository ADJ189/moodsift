# Taste Engine Benchmark & Evaluation Results

Date: `2026-12-30`
Harness: [scripts/taste-eval.mjs](../scripts/taste-eval.mjs) (`npm run taste:eval`)
Model target: `Xenova/bge-small-en-v1.5` (`q8`, 384-d, ~34 MB, MIT, pinned rev `ea104dacec62c0de699686887e3f920caeb4f3e3`)

> **Important caveat:** Every number in this document is **synthetic** (either
> synthetic embeddings/personas or the committed synthetic fixture catalog with
> real model embeddings). These results verify the ranking math,
> profile-catalog fix, adaptive weighting, decay, diversity, and calibration
> mechanics. They do **not** prove real-world accuracy of `bge-small-en-v1.5`
> on live TMDB overviews or real human ratings. Synthetic data can never satisfy
> the real-data promotion gate. Run `--mode=dataset` with a real personal
> ratings export (gitignored) before relying on accuracy claims.

---

## 0. Metric Names & Denominators

Two evaluators coexist and must not be mixed:

| Prefix | Evaluator | Pool | Precision denominator | Recall denominator | NDCG ideal |
| --- | --- | --- | --- | --- | --- |
| `H-` | `evaluateHoldoutWith()` (existing) | Holdout titles only, after filtering the ranked list to holdout keys (**within-holdout**) | `/ k` (stable `k`, e.g. `H-P@10`) even if fewer than `k` holdout titles exist | n/a | Ideal DCG over holdout ratings only, up to `k` |
| `F-` | `evaluateFullPoolWith()` (additive, full-pool discovery) | Full candidate pool incl. unrated negatives; train titles excluded defensively; duplicate keys dropped first-seen | `/ k` (`F-P@10`), so a short pool cannot exceed `poolSize / k` | `/ count(holdout ratings >= 3.5)` (`F-R@10`) | Ideal DCG over holdout ratings only, truncated at `k`; unrated negatives count as 0 |

- `H-NDCG@10`, `H-P@10`: within-holdout ranking of held-out rated titles. Useful
  for comparing rankers on the rated slice, but **not** a discovery metric.
- `F-NDCG@10`, `F-NDCG@24`, `F-P@10`, `F-R@10`: full-pool discovery metrics.
  These are the pre-registered gate metrics (`F-NDCG@10`, `F-P@10`).
- `MAE (stars)`: maps `matchPct [1..99]` to `1 + matchPct/100 * 4` and averages
  absolute error against holdout ratings. Within-holdout uses all ranked
  holdout titles; full-pool uses the same over ranked holdout titles that
  appear anywhere in the full pool ranking.
- `PairAcc`: fraction of ordered pairs of ranked holdout titles whose predicted
  order agrees with actual rating order (`0.5` when no pairs).
- `ILD`: `1 - mean pairwise cosine similarity` of top-k item vectors.
- `Coverage`: distinct top-k keys divided by unique ranked pool size.
- `evaluateHoldoutWith` behavior and existing `H-` numbers are unchanged; the
  full-pool evaluator is additive in `src/lib/taste/eval.ts`.

---

## 1. Benchmark Design

### 1a. Persona benchmark (`--mode=personas`, synthetic embeddings)

- **Catalog:** 240 titles across 12 expanded genres (`scifi`, `thriller`, `crime`, `drama`, `comedy`, `romance`, `horror`, `mystery`, `documentary`, `animation`, `family`, `fantasy`), 3 eras (`classic`, `mid`, `recent`), movie + TV (with colliding numeric IDs to enforce composite media keys).
- **Hidden semantic themes:** 8 latent themes encoded inside overview/keyword embeddings (`slow-burn-heist`, `found-family`, `winter-dread`, `workplace-satire`, `time-loop`, `cozy-mystery`, `courtroom-tension`, `cosmic-awe`) — invisible to genre-only engines (`v1` and `v2`).
- **Embedding geometry:** Unit-normalized 384-d vectors with anisotropic shared baseline (`0.48`), theme signal (`0.62`), primary genre (`0.28`), and marketing-copy noise (`0.032` per dim). These vectors are synthetic, not model output.
- **6 personas × 5 random seeds (30 runs total):**
  1. `genre-loyal` — loves sci-fi & thriller, dislikes horror & comedy
  2. `theme-subtle` — eclectic across genres, loves `slow-burn-heist` + `time-loop`, dislikes `winter-dread` & `courtroom-tension`
  3. `era-bound-classic` — strictly classic pre-2000 crime/mystery/drama
  4. `family-safe` — family/animation/found-family, strongly dislikes horror/crime
  5. `recency-shift` — loved horror/thriller > 180 days ago, shifted to cozy-mystery/documentary/romance within the last 180 days
  6. `polarized-critic` — gives both 1★ and 5★ inside `thriller`, separated by theme & craft quality
- **Split:** Temporal 75/25 holdout (60 rated titles spanning 560 days: oldest 45 train, newest 15 test; 180 unrated negative candidates in pool).

### 1b. Frozen fixture dataset (`--mode=dataset`, real embeddings)

- **Fixtures:** committed synthetic `tests/fixtures/taste-catalog.json` (240 titles, 21 genres, 3 eras, movie/TV ID collisions) and `tests/fixtures/taste-ratings.synthetic.json` (216 ratings across 6 personas, 36 each; explicitly `synthetic: true`).
- **Fixture hashes:** catalog `aee1c67b4d280e7188325fd098451755938be02197c2c81b0cea554ecabff9e1`; ratings wrapper file (`ratingsFileHash`) `053bc6b7d3c51cbd73ab4ba1b2c01abf1fd81f6958761217a2ac61c9346a5749`; normalized ratings array (`ratingsHash`) `b2ff9a2b18a2ab4a510bbf5d95790a63429605bef93708a13abefe23483ba3d6`.
- **Embeddings:** real `bge-small-en-v1.5` q8 vectors generated in Node with `scripts/taste-embed.mjs` (not committed; gitignored under `data-private/`), verified against `src/data/ai-manifest.json`.
- **Frozen config:** `tests/fixtures/taste-eval-config.json`, canonical JSON SHA-256 `f92d64a7fba021884df5588c94f3f70c21402bb449fb6657da0073c9ff4b83a0` (emitted in every JSON report as `configHash`). Updated from `4a611b1c…` after replacing duplicate `profile-cutoff-3.5` ablation with `profile-centered`.
- **Determinism check:** two runs produce byte-identical JSON except `generatedAt` (and `git` provenance).

Reproduce locally (model download ~34 MB on first run, then cached):

```powershell
node scripts/taste-embed.mjs --catalog=tests/fixtures/taste-catalog.json --out-dir=data-private/taste-vectors.fixture --templates=full,overview-only,genres-overview,no-title --cache-dir=data-private/model-cache
node scripts/taste-eval.mjs --mode=dataset --ratings=tests/fixtures/taste-ratings.synthetic.json --catalog=tests/fixtures/taste-catalog.json --vectors-dir=data-private/taste-vectors.fixture --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/fixture-synthetic-run1.json
```

---

## 2. Persona Benchmark Results (`node scripts/taste-eval.mjs --mode=personas`)

**[SYNTHETIC embeddings + personas]**

| Engine | Pairwise Acc | H-NDCG@10 | H-P@10 | MAE (stars) | Diversity (ILD) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 61.3% | 0.655 | 0.463 | 1.573 | 0.692 |
| `v2-prev` *(pre-ABI v6, no kw/role)* | 68.7% | 0.698 | 0.500 | 1.001 | 0.728 |
| `v2-abi6` *(keywords + director > actor)* | 72.0% | 0.749 | 0.517 | 1.028 | 0.713 |
| `v2-abi6-meta` *(+decade/runtime/popularity)* | 72.3% | 0.745 | 0.513 | 1.072 | 0.714 |
| `v3-pure` *(cosine only)* | 63.0% | 0.665 | 0.480 | 1.094 | 0.494 |
| `v3-fixed-0.15-z` | 73.2% | 0.765 | 0.517 | 0.912 | 0.689 |
| `v3-fixed-0.25-z` | 72.9% | 0.773 | 0.520 | 0.916 | 0.678 |
| `v3-fixed-0.40-z` | 71.4% | 0.765 | 0.520 | 0.931 | 0.653 |
| **`v3-adaptive-z`** | **74.3%** | **0.785** | **0.523** | **0.898** | **0.671** |
| **`v3-adaptive-rank`** | **73.3%** | **0.776** | **0.527** | **0.874** | **0.674** |

- **Determinism:** `PASS` (identical inputs produce identical top-K keys and order).
- **ABI v6 signal ablation takeaway `[SYNTHETIC]`:** Adding keyword overlap (`0.22`) + role-weighted people (`director 0.28 > actor 0.14`) lifted `v2` from `0.698 → 0.749` H-NDCG@10 (`+0.051`) and `68.7% → 72.0%` PairAcc. Adding `decadeNorm`/`runtimeNorm`/`popularityNorm` (`v2-abi6-meta`) slightly hurt H-NDCG@10 (`0.745`) and MAE (`1.072`), so those metadata weights remain `0` by default in `DEFAULT_V2_WEIGHTS` until real-dataset evidence says otherwise.
- **Projected IndexedDB cache size / 1,000 titles (384-d `f32`):** ~1,500 KB.
- **Synthetic promotion gate check (`v3-adaptive-z` vs `v2-abi6`, H-metrics only):** `ΔH-NDCG@10 = +0.036`, `ΔH-P@10 = +0.007`. **This cannot satisfy the real gate** — the pre-registered gate uses full-pool `F-` metrics, real ratings, a 500–1,000 title catalog, bootstrap CI, slice regressions, MAE, and required live checks.

### 2b. Taste v1 Retention Decision (Wave 6 Gate)

- **Decision (2027-01-02): KEEP `src/lib/engine.ts` (`v1-fixed`).**
- **Reason:** No real-world dataset (`[REAL: MovieLens]` or personal Letterboxd/IMDb CSV with `>= 100` matched ratings and `500–1,000` catalog titles) has been executed in this repo yet. Synthetic personas alone cannot retire Taste v1.
- **Re-entry trigger:** Download MovieLens `ml-latest-small` locally into `data-private/`, convert with `scripts/prepare-movielens-eval.mjs`, and run `scripts/taste-eval.mjs --mode=dataset --gate`. Only consider removing `src/lib/engine.ts` if `v2-abi6` strictly beats `v1-fixed` on real `F-NDCG@10` with non-negative `F-P@10` and a bootstrap 95% CI consistent with improvement.

---

## 3. Pre-Fix Starved Baseline & Full-Pool Comparison (Synthetic Embeddings)

Measured prior to the `profileCatalog` fix (separate read-only run using identical 240-title catalog & 6 personas × 5 seeds): **[SYNTHETIC]**

| Engine | Pairwise Acc | H-NDCG@10 | F-NDCG@10 *(195-item pool; divides / k=10)* | F-P@10 *(/ k=10)* | F-R@10 *(/ relevant)* | MAE | ILD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v1-starved` *(old bug)* | 60.7% | 0.637 | 0.078 | 0.060 | 0.100 | 1.226 | 0.728 |
| `v2-starved` *(old bug)* | 61.6% | 0.626 | 0.054 | 0.050 | 0.083 | 1.076 | 0.738 |
| `v1-fixed` | 62.1% | 0.664 | 0.079 | 0.050 | 0.088 | 1.563 | 0.681 |
| `v2-fixed` | 70.0% | 0.708 | 0.072 | 0.057 | 0.092 | 0.986 | 0.729 |
| `v3-pure` | 62.4% | 0.664 | 0.070 | 0.060 | 0.085 | 1.085 | 0.491 |
| `v2+v3-raw(0.25)` | 73.3% | 0.767 | 0.057 | 0.050 | 0.083 | 0.986 | 0.700 |
| `v2+v3-z(0.25)` | 73.1% | 0.770 | 0.040 | 0.037 | 0.065 | 0.948 | 0.679 |
| `v2+v3-z(0.40)` | 72.2% | 0.773 | 0.046 | 0.040 | 0.068 | 0.946 | 0.635 |
| `v2+v3-rank(0.35)` | 72.1% | 0.771 | 0.051 | 0.043 | 0.074 | 0.912 | 0.668 |
| `v3-psych(blend0.5)` | 71.4% | 0.756 | 0.044 | 0.040 | 0.064 | 0.947 | 0.634 |

*Note:* `F-NDCG@10` is low (`0.04–0.08`) because only ~6–8 relevant holdout items exist among 195 unrated candidates in the synthetic pool (chance `F-P@10 ≈ 0.035`). `F-P@10` divides by `k=10`; `H-P@10` is within-holdout and also divides by `k=10`.

---

## 4. Frozen Fixture Dataset Results (Real `bge-small-en-v1.5` Embeddings, Synthetic Ratings)

**[SYNTHETIC fixture ratings — real model vectors; NOT real accuracy evidence]**

240-title frozen fixture catalog, 216 synthetic persona ratings (36 × 6 personas), 4 text templates embedded locally, temporal 75/25 split per persona (aggregated across subjects/folds). `F-P@10` divides by `k=10`; `F-R@10` divides by holdout relevant count.

| Runner | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 | MAE | PairAcc | ILD | Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 0.035 | 0.086 | 0.033 | 0.075 | 1.419 | 52.7% | 0.345 | 0.047 |
| `v2-fixed` *(baseline)* | 0.120 | 0.132 | 0.050 | 0.108 | 0.912 | 59.4% | 0.407 | 0.047 |
| `v3-pure` | 0.036 | 0.063 | 0.033 | 0.067 | 1.066 | 55.8% | 0.211 | 0.047 |
| `v3-fixed-0.15-z` | 0.147 | 0.158 | 0.067 | 0.136 | 0.973 | 58.0% | 0.381 | 0.047 |
| `v3-fixed-0.25-z` | 0.118 | 0.130 | 0.067 | 0.136 | 0.967 | 56.9% | 0.374 | 0.047 |
| `v3-fixed-0.40-z` | 0.085 | 0.107 | 0.050 | 0.108 | 0.983 | 54.6% | 0.352 | 0.047 |
| `v3-adaptive-z` *(primary)* | 0.103 | 0.127 | 0.050 | 0.108 | 0.976 | 56.3% | 0.368 | 0.047 |
| `v3-adaptive-rank` | 0.115 | 0.127 | 0.050 | 0.108 | 1.085 | 56.7% | 0.352 | 0.047 |

- **Primary vs baseline** (`v3-adaptive-z` − `v2-fixed`): `ΔF-NDCG@10 = -0.017` (bootstrap 95% CI `-0.092..0.033`), `ΔF-P@10 = 0.000`, `ΔMAE = +0.064` stars; worst slice delta `recency-shift` **`-0.184` F-NDCG@10** (a regression of `0.184`, exceeding the `0.02` limit). Synthetic fixture fails the gate and is marked `synthetic blocked`.
- **Ablations vs primary** (`ΔF-NDCG@10`): `mmr-off +0.008`, `negative-centroid-off +0.051`, `recency-decay-off +0.025`, `multi-interest-off +0.007`, `profile-centered +0.007`, `template-overview-only -0.005`, `template-genres-overview -0.001`, `template-no-title -0.000`. These are synthetic noise/mechanics checks, not real component efficacy evidence.
- **Cost:** cache ~1,500 KB per 1,000 titles (384-d f32); download ~34 MB disclosed; Node CPU embed latency p50/p95 per 150-title pool `16.7 s / 20.4 s` on cold fixture run vs `0.55 s / 0.68 s` on warm 600-title run below (Node harness CPU estimate, **not** a mid-range phone measurement).
- **Required live check:** see [Taste-v3-Test-Report-2026-12-30.md](./Taste-v3-Test-Report-2026-12-30.md) for full `TASTE_LIVE=1` evidence.

### 4b. Larger 600-Title Synthetic Dataset (`data-private/phase7-synthetic/`, Real Embeddings)

**[SYNTHETIC 600-title / 300-rating dataset — inside 500–1,000 gate window; NOT real accuracy evidence]**

| Runner | F-NDCG@10 | F-NDCG@24 | F-P@10 | F-R@10 | MAE | PairAcc | ILD | Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 0.052 | 0.065 | 0.033 | 0.063 | 1.324 | 68.5% | 0.313 | 0.018 |
| `v2-fixed` *(baseline)* | 0.008 | 0.014 | 0.017 | 0.028 | 0.956 | 58.6% | 0.379 | 0.018 |
| `v3-pure` | 0.023 | 0.031 | 0.017 | 0.021 | 1.008 | 56.9% | 0.183 | 0.018 |
| `v3-fixed-0.15-z` | 0.005 | 0.005 | 0.017 | 0.028 | 0.979 | 62.8% | 0.364 | 0.018 |
| `v3-fixed-0.25-z` | 0.000 | 0.028 | 0.000 | 0.000 | 0.956 | 64.6% | 0.351 | 0.018 |
| `v3-fixed-0.40-z` | 0.000 | 0.020 | 0.000 | 0.000 | 0.926 | 66.2% | 0.331 | 0.018 |
| `v3-adaptive-z` *(primary)* | 0.000 | 0.028 | 0.000 | 0.000 | 0.953 | 64.9% | 0.346 | 0.018 |
| `v3-adaptive-rank` | 0.007 | 0.029 | 0.017 | 0.021 | 0.996 | 64.4% | 0.336 | 0.018 |

- **Primary vs baseline** (`v3-adaptive-z` − `v2-fixed`): `ΔF-NDCG@10 = -0.008` (95% CI `-0.025..0.000`), `ΔF-P@10 = -0.017`, `ΔMAE = -0.003` stars; worst slice `genre-loyal` regression `0.049`. Warm Node CPU embed latency: `553.1 / 675.0 ms` per 150-title pool (`3,289 ms` for all 600 titles). Gate verdict: **`FAIL (synthetic blocked)`**.

---

## 5. Per-Persona Pairwise Accuracy (%) — Persona Benchmark (Synthetic)

| Persona | `v1-starved` | `v1-fixed` | `v2-fixed` | `v3-pure` | `v2+v3-z(0.40)` | `v3-psych(blend0.5)` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `genre-loyal` | 71.6% | 76.1% | **87.4%** | 52.0% | 76.1% | 66.2% |
| `theme-subtle` | 49.9% | 46.3% | 47.2% | **77.6%** | 61.1% | 72.7% |
| `era-bound-classic` | 55.9% | 86.0% | **87.5%** | 59.8% | 84.9% | 82.2% |
| `family-safe` | 80.8% | 82.8% | **88.6%** | 64.8% | 87.4% | 78.5% |
| `recency-shift` | 47.1% | 23.4% | 46.7% | **57.2%** | 53.4% | 53.6% |
| `polarized-critic` | 58.7% | 58.0% | 62.7% | 63.3% | 70.2% | **75.3%** |

### Key Conclusions (Persona Benchmark, Synthetic Embeddings)

1. **Profile-catalog fix matters for every engine:** `v2-fixed` gained `+8.4` pp pairwise accuracy and `+0.082` H-NDCG@10 over `v2-starved` on the synthetic persona benchmark.
2. **Adaptive blending beats both extremes on H-metrics:** `v3-pure` collapses diversity to `0.494` (filter bubble) and loses to `v2` on `genre-loyal`/`family-safe`, while `v2` is near coin-flip on `theme-subtle` (`47.2%`). `v3-adaptive-z` / `v3-adaptive-rank` keep diversity at **`0.687–0.693`** and lower MAE to **`0.901`** on the persona benchmark.
3. **Recency decay is essential:** `v1-fixed` dropped to `23.4%` after a taste shift, whereas `v2`/`v3` remained resilient.
4. **Real-model fixture full-pool results do not automatically reproduce persona H-metric wins:** on the frozen synthetic catalog with real `bge-small-en-v1.5` vectors, `v2-fixed` beats `v3-adaptive-z` on `F-NDCG@10`/MAE. This is why real-ratings evaluation (Phase 7, maintainer-local) is required before any promotion; v3 remains shadow-only.

---

## 6. How to Reproduce & Run on Real Ratings

```powershell
# Reproducible synthetic persona benchmark (zero network)
npm run taste:eval
# or:
node scripts/taste-eval.mjs --mode=personas

# Frozen fixture catalog with real model vectors (synthetic ratings; gitignored outputs)
node scripts/taste-embed.mjs --catalog=tests/fixtures/taste-catalog.json --out-dir=data-private/taste-vectors.fixture --templates=full,overview-only,genres-overview,no-title --cache-dir=data-private/model-cache
node scripts/taste-eval.mjs --mode=dataset --ratings=tests/fixtures/taste-ratings.synthetic.json --catalog=tests/fixtures/taste-catalog.json --vectors-dir=data-private/taste-vectors.fixture --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/fixture-synthetic.json

# Local real-data run via MovieLens (`[REAL: MovieLens]`, gitignored under data-private/)
node scripts/prepare-movielens-eval.mjs --ratings=data-private/ml-latest-small/ratings.csv --links=data-private/ml-latest-small/links.csv --movies=data-private/ml-latest-small/movies.csv --min-ratings=30 --max-users=20 --out-catalog=data-private/ml-catalog.json --out-ratings=data-private/ml-ratings.json
node scripts/taste-eval.mjs --mode=dataset --ratings=data-private/ml-ratings.json --catalog=data-private/ml-catalog.json --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/movielens-real.json

# Local real-data run (keep all data and outputs gitignored under data-private/)
node scripts/taste-embed.mjs --catalog=data-private/catalog.json --out=data-private/vectors.real.json --template=full --cache-dir=data-private/model-cache
node scripts/taste-eval.mjs --mode=dataset --ratings=data-private/ratings.csv --catalog=data-private/catalog.json --vectors=data-private/vectors.real.json --config=tests/fixtures/taste-eval-config.json --json=data-private/reports/real.json --gate
```

Real-data gate criteria are frozen in `tests/fixtures/taste-eval-config.json` and verified before real results: real ratings only (100+ matched ratings; 200+ comfortable), 500–1,000 title catalog, `v3-adaptive-z` vs `v2-fixed` `F-NDCG@10` mean delta `>= +0.03` with bootstrap 95% CI lower bound `> 0`, `F-P@10` not lower, no slice regression `> 0.02` F-NDCG@10, MAE regression `<= 0.05` stars, cache `<= 2,048 KB`/1,000 titles, download `<= 40 MB`, embed p50/p95 recorded for manual mid-range phone judgement, and `phase1Metrics` + `phase3Embedding` + `phase5LiveIntegrityPrivacy` checks true.

See also: [Moodsift-Taste-Memory.md](./Moodsift-Taste-Memory.md), [Moodsift-Local-AI-Engine-Policy.md](./Moodsift-Local-AI-Engine-Policy.md), [Taste-Catalog-Schema.md](./Taste-Catalog-Schema.md), and [device-engine-test-matrix.md](./device-engine-test-matrix.md).
