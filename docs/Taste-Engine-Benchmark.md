# Taste Engine Benchmark & Evaluation Results

Date: `2026-12-30`
Harness: [scripts/taste-eval.mjs](../scripts/taste-eval.mjs) (`npm run taste:eval`)
Model target: `Xenova/bge-small-en-v1.5` (`q8`, 384-d, ~34 MB, MIT, pinned rev `ea104dacec62c0de699686887e3f920caeb4f3e3`)

> **Important caveat:** Every number below comes from **synthetic 384-d embeddings and synthetic personas**. These results verify the ranking math, profile-catalog fix, adaptive weighting, decay, diversity, and calibration mechanics. They do **not** prove real-world accuracy of `bge-small-en-v1.5` on live TMDB overviews or real human ratings. Run `--mode=dataset` with a real personal ratings export (gitignored) before relying on accuracy claims.

---

## 1. Benchmark Design

- **Catalog:** 240 titles across 12 expanded genres (`scifi`, `thriller`, `crime`, `drama`, `comedy`, `romance`, `horror`, `mystery`, `documentary`, `animation`, `family`, `fantasy`), 3 eras (`classic`, `mid`, `recent`), movie + TV (with colliding numeric IDs to enforce composite media keys).
- **Hidden semantic themes:** 8 latent themes encoded inside overview/keyword embeddings (`slow-burn-heist`, `found-family`, `winter-dread`, `workplace-satire`, `time-loop`, `cozy-mystery`, `courtroom-tension`, `cosmic-awe`) — invisible to genre-only engines (`v1` and `v2`).
- **Embedding geometry:** Unit-normalized 384-d vectors with anisotropic shared baseline (`0.48`), theme signal (`0.62`), primary genre (`0.28`), and marketing-copy noise (`0.032` per dim).
- **6 personas × 5 random seeds (30 runs total):**
  1. `genre-loyal` — loves sci-fi & thriller, dislikes horror & comedy
  2. `theme-subtle` — eclectic across genres, loves `slow-burn-heist` + `time-loop`, dislikes `winter-dread` & `courtroom-tension`
  3. `era-bound-classic` — strictly classic pre-2000 crime/mystery/drama
  4. `family-safe` — family/animation/found-family, strongly dislikes horror/crime
  5. `recency-shift` — loved horror/thriller > 180 days ago, shifted to cozy-mystery/documentary/romance within the last 180 days
  6. `polarized-critic` — gives both 1★ and 5★ inside `thriller`, separated by theme & craft quality
- **Split:** Temporal 75/25 holdout (60 rated titles spanning 560 days: oldest 45 train, newest 15 test; 180 unrated negative candidates in pool).

---

## 2. Current Engine Results (`node scripts/taste-eval.mjs --mode=personas`)

| Engine | Pairwise Acc | H-NDCG@10 | H-P@10 | MAE (stars) | Diversity (ILD) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `v1-fixed` | 61.3% | 0.655 | 0.463 | 1.573 | 0.692 |
| `v2-fixed` | 68.7% | 0.698 | 0.500 | 1.001 | 0.728 |
| `v3-pure` *(cosine only)* | 63.0% | 0.665 | 0.480 | 1.094 | 0.494 |
| **`v3-adaptive-z`** | **72.9%** | **0.761** | **0.537** | **0.950** | **0.693** |
| **`v3-adaptive-rank`** | **73.2%** | **0.759** | **0.530** | **0.901** | **0.687** |
| `v3-fixed-0.40-z` | 71.6% | 0.762 | 0.543 | 0.981 | 0.682 |

- **Determinism:** `PASS` (identical inputs produce identical top-K keys and order).
- **Projected IndexedDB cache size / 1,000 titles (384-d `f32`):** ~1,500 KB.
- **Synthetic promotion gate (`v3-adaptive-z` vs `v2-fixed`):** `ΔNDCG@10 = +0.063` (gate `>= +0.030`), `ΔP@10 = +0.037` (gate `>= 0.000`).

---

## 3. Pre-Fix Starved Baseline & Full-Pool Comparison

Measured prior to the `profileCatalog` fix (separate read-only run using identical 240-title catalog & 6 personas × 5 seeds):

| Engine | Pairwise Acc | H-NDCG@10 | F-NDCG@10 *(195-item pool)* | F-P@10 | F-R@10 | MAE | ILD |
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

*Note:* `F-NDCG@10` is low (`0.04–0.08`) because only ~6–8 relevant holdout items exist among 195 unrated candidates in the synthetic pool (chance `F-P@10 ≈ 0.035`).

---

## 4. Per-Persona Pairwise Accuracy (%)

| Persona | `v1-starved` | `v1-fixed` | `v2-fixed` | `v3-pure` | `v2+v3-z(0.40)` | `v3-psych(blend0.5)` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `genre-loyal` | 71.6% | 76.1% | **87.4%** | 52.0% | 76.1% | 66.2% |
| `theme-subtle` | 49.9% | 46.3% | 47.2% | **77.6%** | 61.1% | 72.7% |
| `era-bound-classic` | 55.9% | 86.0% | **87.5%** | 59.8% | 84.9% | 82.2% |
| `family-safe` | 80.8% | 82.8% | **88.6%** | 64.8% | 87.4% | 78.5% |
| `recency-shift` | 47.1% | 23.4% | 46.7% | **57.2%** | 53.4% | 53.6% |
| `polarized-critic` | 58.7% | 58.0% | 62.7% | 63.3% | 70.2% | **75.3%** |

### Key Conclusions

1. **Profile-catalog fix matters for every engine:** `v2-fixed` gained `+8.4` pp pairwise accuracy and `+0.082` H-NDCG@10 over `v2-starved`.
2. **Adaptive blending beats both extremes:** `v3-pure` collapses diversity to `0.494` (filter bubble) and loses to `v2` on `genre-loyal`/`family-safe`, while `v2` is near coin-flip on `theme-subtle` (`47.2%`). `v3-adaptive-z` / `v3-adaptive-rank` combine structured genre rules with semantic nuance, negative-centroid asymmetry, multi-interest soft max-sim, and MMR to keep diversity at **`0.687–0.693`** and lower MAE to **`0.901`**.
3. **Recency decay is essential:** `v1-fixed` dropped to `23.4%` after a taste shift, whereas `v2`/`v3` remained resilient.

---

## 5. How to Reproduce & Run on Real Ratings

```powershell
# Reproducible synthetic persona benchmark (zero network)
npm run taste:eval
# or:
node scripts/taste-eval.mjs --mode=personas

# Local real-data run (keep files gitignored outside version control)
node scripts/taste-eval.mjs --mode=dataset --ratings=<ratings.csv|backup.json> --catalog=<snapshot.json>
```

See also: [Moodsift-Taste-Memory.md](./Moodsift-Taste-Memory.md), [Moodsift-Local-AI-Engine-Policy.md](./Moodsift-Local-AI-Engine-Policy.md), and [device-engine-test-matrix.md](./device-engine-test-matrix.md).
