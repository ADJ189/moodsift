# LIMITATIONS.md — Browser, Edge & API Limitations

Moodsift runs ranking, filtering, CSV parsing, and optional on-device AI
locally in the browser while routing catalog, image, WASM, and model requests
through its Cloudflare Worker origin.

| Area | Boundary / Constraint | Safe Handling in Moodsift |
| --- | --- | --- |
| **TMDB Free API** | Shared rate limits & metadata gaps (missing votes, runtime, or posters) | Worker edge caching + per-relay rate limits (`worker/rate-limit.ts`); votes displayed only when `voteCount > 0`. |
| **OMDb Free Tier** | 1,000 requests/day limit per key | Entirely optional; fails soft on `503`/errors; 24h Worker cache. |
| **Series Graph & Films Graph** | Member-based community ratings (thinner on regional, older, and anime titles); read-only (no reporting/posting in-app); TMDB numbering can diverge on cour-split anime; shared 5 req/s cap | Optional via `SERIES_GRAPH_KEY`; fails soft to invisible; 6h ratings cache (12h max stale), `no-store` comments, spoiler-hidden until revealed, local attribution badges. |
| **TMDB Attribution** | Text-only non-endorsement notice in **Settings → About & Advanced**; logo SVG omitted | Partial compliance accepted for now; revisit official TMDB logo before public launch. |
| **WASM Multi-Threading** | Requires `COOP: same-origin` + `COEP: credentialless` (`SharedArrayBuffer`) | Safari/non-isolated contexts automatically run single-threaded WASM. |
| **On-Device AI (Rewording)** | Weight downloads (~255–618 MB approx. across `LFM2.5-350M` and `Qwen3-0.6B`) & mobile RAM limits; `LFM2.5-350M` uses `license=other` | Strictly opt-in; `Lightweight / data saver` makes zero downloads; falls back cleanly to rule-based reasons. No live WebGPU/WASM eval harness run yet; review Liquid Open License before commercial use. |
| **Taste v3 Embeddings** | `Xenova/bge-small-en-v1.5` (~34 MB `q8`, MIT) auto-downloads in Balanced/Best AI modes (`embedding-worker.ts`, WebGPU-first with WASM fallback, `revision:textVersion:mediaKey` IndexedDB cache) | Never downloads in `Lightweight / data saver` mode; falls back cleanly to Taste v2/v1 if blocked or failed. Current accuracy numbers ([docs/Taste-Engine-Benchmark.md](./docs/Taste-Engine-Benchmark.md)) are **synthetic benchmarks**, not real-world ratings — run `node scripts/taste-eval.mjs --mode=dataset` with personal exports before making real-world claims. |
| **Worker Traces** | OMDb/TMDB fallback query params carry API keys | `observability.traces.enabled: false` in `wrangler.jsonc` until outbound fetch-span URL redaction is verified. |
| **Local Storage** | Blocked in strict private browsing or full quota | All touches go through `safeGet`/`safeSet`/`safeRemove` (`storage.ts`); degrades honestly to session-only mode. |
| **CORS** | Cross-origin requests blocked unless listed in `ALLOWED_ORIGINS` | Same-origin works unconditionally; preflights return `403` for unlisted origins. |
| **Jellyfin Integration** | Full `/library`, `/collections`, and Server Connect are **on hold** | Routes removed from `src/lib/router.ts` so nothing renders blank. |
