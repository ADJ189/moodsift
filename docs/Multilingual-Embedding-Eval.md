# Multilingual Embedding Model Bundling & Feasibility Evaluation

Date: `2027-01-02`
Harness: [scripts/eval-multilingual-models.mjs](../scripts/eval-multilingual-models.mjs)

## 1. Question

Should Moodsift bundle inside `dist/` or relay through `/models/` a multilingual embedding model so non-English users get native-language semantic similarity in Taste Engine v3?

## 2. Candidate Comparison (Quantized ONNX Estimates vs. Baseline)

| Model | Languages | Dims | Weights (`q8`) | Tokenizer | Total Download | vs. Baseline | Fits CF Static 25 MiB/file? | IDB Cache / 1,000 titles (`f32`) | License |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |
| **`Xenova/bge-small-en-v1.5`** *(baseline)* | English only (1) | 384 | ~33.4 MB | ~0.7 MB | **~34.1 MB** | 1.00× | **NO** (relayed via `/models/`) | ~1,500 KB | MIT |
| `Xenova/multilingual-e5-small` | 100 languages | 384 | ~118.0 MB | ~17.1 MB | **~135.1 MB** | **3.96×** | **NO** | ~1,500 KB | MIT |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | 50+ languages | 384 | ~118.0 MB | ~17.1 MB | **~135.1 MB** | **3.96×** | **NO** | ~1,500 KB | Apache-2.0 |
| `BAAI/bge-m3` *(q8 est.)* | 100+ languages | 1024 | ~570.0 MB | ~17.1 MB | **~587.1 MB** | **17.22×** | **NO** | ~4,000 KB | MIT |

*Note: Even the baseline English model (`33.4 MB`) exceeds Cloudflare Workers Static Assets' `25 MiB` single-file limit — none of these models can be bundled directly inside `dist/` without splitting or using `/models/` (`worker/model-proxy.ts`) Range streaming.*

## 3. Key Trade-Offs

- **Tokenizer tax:** XLM-RoBERTa SentencePiece tokenizers add **~17.1 MB** on top of the ONNX weights — nearly 25× larger than `bge-small-en-v1.5`'s ~0.7 MB BERT WordPiece tokenizer.
- **Mobile 4G / Data Saver:** Downloading ~135 MB once on a mobile device is **~4× heavier** than the current opt-in English model (`~34 MB`) and strains memory during WASM/WebGPU initialization on constrained Android/iOS WebKit devices.
- **Zero-bloat alternative already works:** TMDB provides English `overview`/`title` metadata for the vast majority of global movies and TV shows. In Wave 7.1 we wired `getEnglishEmbeddingSource()` + language-tagged IndexedDB fingerprints (`en-US:full:...`), so users browsing in Hindi, Spanish, Japanese, Arabic, etc. read localized UI/titles while `bge-small-en-v1.5` stays accurate and unpoisoned at ~34 MB.
- **Manifest & Worker security impact:** Adding a multilingual model requires pinning a 40-char commit SHA in `worker/model-proxy.ts`, extending `src/data/ai-manifest.json` with SHA-256 digests + byte sizes, and gating behind explicit opt-in + non-Data-Saver checks.
- **Cross-lingual benchmark fixture status:** Live HF downloads were offline during this evaluation turn; exact pinned commit SHA sizes and live bilingual retrieval recall (EN query vs. HI/ES/JA/AR/KO TMDB synopses) must be verified before enabling Option (B).

## 4. Decision Matrix

| Option | Summary | Verdict |
| --- | --- | --- |
| **(A) Keep English-locked `bge-small-en-v1.5`** | Fetch English TMDB source text for embeddings via `getEnglishEmbeddingSource()`; display localized TMDB text & UI to users | **SELECTED (Default)** — Zero extra download bloat, zero risk to mobile RAM, protects IndexedDB cache integrity. |
| **(B) Opt-in `/models/`-relayed `multilingual-e5-small`** | Separate opt-in download (~135 MB) only for non-English locales on Wi-Fi / non-Data-Saver | **Deferred / Future** — Revisit only after real multilingual user demand justifies ~4× download cost and live SHA-256 / bilingual recall benchmarking. |
| **(C) Replace default with multilingual model** | Ship `multilingual-e5-small` or `bge-m3` to everyone | **NO-GO** — Penalizes every English and mobile user with 4–17× download & startup cost. |
