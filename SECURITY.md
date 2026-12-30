# Security Policy

## Supported versions

Only the latest commit on `main` is supported. This is a small, actively-developed
project — there are no maintained release branches to backport fixes to.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, use GitHub's private vulnerability reporting for this repository
(**Security** tab → **Report a vulnerability**), or open a draft security
advisory. Include:

- A description of the vulnerability and its potential impact
- Steps to reproduce, or a proof of concept
- Any suggested fix, if you have one

You should get an initial response within a few days. This project has no
paid security program or bounty, but confirmed reports will be credited in
the fix's changelog entry unless you'd prefer to stay anonymous.

## Scope notes

- Client-side app: the primary risk surface is XSS via untrusted API
  responses (TMDB/OMDb) rendered into the DOM, and any handling of
  user-supplied files (the Letterboxd and IMDb CSV importers and the
  taste-memory backup import, which rejects oversized files and
  sanitises every field on load).
- **Same-origin Cloudflare Worker relays (`worker/`):**
  - `worker/tmdb-proxy.ts` (`/api/tmdb/*`), `worker/omdb-proxy.ts` (`/api/omdb`),
    `worker/image-proxy.ts` (`/api/img/*`), and `worker/model-proxy.ts`
    (`/models/*`) keep `TMDB_TOKEN`, `TMDB_KEY`, and `OMDB_KEY` strictly in
    Cloudflare Worker secrets (never baked into `dist/`).
  - Every relay enforces route/parameter allowlists, rejects traversal and
    encoded separators, forwards only `GET`/`HEAD`/`OPTIONS`, strips upstream
    cookies, enforces timeouts, and preserves empty `HEAD` bodies.
  - `worker/cors.ts` allows same-origin unconditionally and cross-origin only
    for exact entries in `ALLOWED_ORIGINS` (never wildcard `*` with credentials).
  - `/wasm/*.wasm` serves with `Content-Type: application/wasm`,
    `Cross-Origin-Resource-Policy: same-origin`, and SHA-256 verification before
    instantiation (`src/lib/wasm/verifiedWasm.ts`).
  - The former unused `/api/recommend` Workers AI route was removed.
- **CSP & security headers (`worker/index.ts`):** Enforces `Content-Security-Policy`
  (`frame-ancestors 'self'`, `img-src 'self' data: blob:`, no direct TMDB/OMDb/Hugging Face
  `connect-src` origins), `Strict-Transport-Security`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: credentialless`,
  and returns `404` for any `*.map` asset request.
- CI runs `npm audit --audit-level=high`, `npm run ai:manifest:check`, CodeQL (`javascript-typescript`, `actions`, and `rust`), and Dependabot is configured for weekly npm, GitHub Actions, and Cargo checks.
