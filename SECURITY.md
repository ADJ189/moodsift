# Security Policy

## Supported versions

Only the latest commit on `main` is supported. There are no maintained release
branches to backport fixes to.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.
Use GitHub's private vulnerability reporting (**Security** tab → **Report a
vulnerability**), or open a draft security advisory with description,
reproduction steps, and any suggested fix.

## Scope notes

- **Client-side app:** primary risk surface is XSS via untrusted API responses
  (TMDB/OMDb) rendered into the DOM, and user-supplied files (Letterboxd / IMDb
  CSV importers and taste-memory backup imports, which enforce a 15 MB file-size
  / 5,000,000-character limit and field-by-field sanitization).
- **Same-origin Cloudflare Worker relays (`worker/`):**
  - `worker/tmdb-proxy.ts` (`/api/tmdb/*`), `worker/omdb-proxy.ts` (`/api/omdb`),
    `worker/image-proxy.ts` (`/api/img/*`), and `worker/model-proxy.ts`
    (`/models/*`) keep `TMDB_TOKEN`, `TMDB_KEY`, and `OMDB_KEY` strictly in
    Cloudflare Worker secrets (never baked into `dist/`).
  - `wrangler.jsonc` enables `run_worker_first: true`,
    `compatibility_flags: ["fetch_redirect_error"]`,
    `observability.redact_query_string: true`, and keeps
    `observability.traces.enabled: false` until outbound fetch-span URL
    query-string redaction is verified.
  - Every relay enforces route/parameter allowlists (TMDB restricts
    `append_to_response` to `keywords,credits` and forces `include_adult=false`),
    rejects traversal and encoded separators, forwards only `GET`/`HEAD`/`OPTIONS`,
    applies per-relay rate limits with IPv6 `/64` prefix bucketing
    (`worker/rate-limit.ts`) plus Durable Object guards (`SeriesGraphRateLimiter`
    for global `<= 5 req/s` Series Graph calls and `OmdbQuotaGuard` for
    server-side caching and a daily UTC upstream cap), strips upstream cookies,
    enforces timeouts, and preserves empty `HEAD` and null-body
    (`101`/`204`/`205`/`304`) responses. Pair with Cloudflare WAF Rate Limiting
    rules at the edge for multi-isolate enforcement against unauthenticated
    scripted traffic.
  - `worker/cors.ts` allows same-origin unconditionally and cross-origin only
    for exact entries in `ALLOWED_ORIGINS`.
  - `/wasm/*.wasm` serves with `Content-Type: application/wasm`,
    `Cross-Origin-Resource-Policy: same-origin`, immutable caching, and
    SHA-256 verification before instantiation (`src/lib/wasm/verifiedWasm.ts`).
  - `/models/*` allows only exact repos, 40-char commit SHAs, and manifest-listed
    files (plus safe optional config/tokenizer metadata probes) from
    `src/lib/ai-policy.ts` (`Qwen3-0.6B`, `LFM2.5-350M`),
    `src/lib/taste/embeddings.ts` (`bge-small-en-v1.5`), and the 26-entry
    committed SHA-256 manifest (`src/data/ai-manifest.json`), served with
    `Content-Security-Policy: default-src 'none'; sandbox`.
  - Source maps (`*.map`) are blocked publicly with `404` from static assets;
    unknown `/api/*` and `/models` paths return JSON `404`.
  - The former unused `/api/recommend` Workers AI route was removed.
- **CSP (enforced):** `worker/index.ts` sends an enforced
  `Content-Security-Policy` header (`default-src 'self'`, `img-src 'self' data:
  blob:`, `font-src 'self' data:`, `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'`, `frame-ancestors 'self'`, allowlisted `script-src` and
  `connect-src` for optional on-device AI CDNs and Sentry ingest), alongside
  `COOP: same-origin`, `COEP: credentialless`, `X-Content-Type-Options: nosniff`,
  and `Referrer-Policy: strict-origin-when-cross-origin`. Only the dedicated
  on-device AI worker bundles (`/assets/ai-worker-*.js` and
  `/assets/embedding-worker-*.js`) additionally allow `blob:` in `script-src`
  for `onnxruntime-web`'s dynamic loader imports; the document and all other
  scripts keep `blob:` disallowed in `script-src`.
- **Crash-diagnostics privacy (`src/lib/sentry-privacy.ts`):** strict
  allowlist `beforeSend` scrubber plus structural IPv4/IPv6 loopback and private
  hostname parser (replaced hardcoded literal IPs flagged by SonarCloud S1313
  on PR #102).
- **CI gates:** `npm audit --audit-level=high`, CodeQL (`javascript-typescript`,
  `actions`, and `rust` with `security-extended`), and weekly Dependabot checks
  for npm, GitHub Actions, and Cargo.
