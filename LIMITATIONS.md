# LIMITATIONS.md — Browser, Edge & API Limitations

Moodsift runs ranking, filtering, CSV parsing, and optional on-device AI
locally in the browser while routing catalog, image, WASM, and model requests
through its Cloudflare Worker origin.

| Area | Boundary / Constraint | Safe Handling in Moodsift |
| --- | --- | --- |
| **TMDB Free API** | Rate limits & metadata gaps (missing votes, runtime, or posters) | Worker edge caching (60s search, 300s–1800s discover, 24h genres); votes displayed only when `voteCount > 0`. |
| **OMDb Free Tier** | 1,000 requests/day limit per key | Entirely optional; fails soft on `503`/errors; 24h Worker cache. |
| **WASM Multi-Threading** | Requires `COOP: same-origin` + `COEP: credentialless` (`SharedArrayBuffer`) | Safari/non-isolated contexts automatically run single-threaded WASM. |
| **On-Device AI** | Model weight downloads (117–512 MB approx.) & mobile RAM limits | Strictly opt-in; `Lightweight / data saver` makes zero downloads; falls back cleanly to deterministic rule-based reasons. |
| **Local Storage** | Blocked in strict private browsing or full quota | All touches go through `safeGet`/`safeSet`/`safeRemove`; degrades honestly to session-only mode. |
| **CORS** | Cross-origin requests blocked unless listed in `ALLOWED_ORIGINS` | Same-origin works unconditionally; preflights return `403` for unlisted origins. |
| **Jellyfin Integration** | Full `/library`, `/collections`, and Server Connect are **on hold** | Not active in this build; avoid mixed-content/CORS burden until prioritized. |
