# Telemetry & Crash Diagnostics Policy

Moodsift is a **local-first, privacy-respecting application**:
- **Zero behavioral analytics** (no Google Analytics, pixels, or usage tracking).
- **Zero Session Replay** (no DOM recording).
- **Zero ratings, watchlist, quiz, or search-query uploads.**

When `VITE_SENTRY_DSN` is configured at build time, Moodsift includes
**anonymous, crash-only Sentry error reporting** (`src/lib/sentry.ts`,
`src/lib/sentry-privacy.ts`) inspired by CompressZ's telemetry policy.

## Default State & First-Run Notification

- **Default:** **ON** outside localhost/loopback/private previews when `VITE_SENTRY_DSN` is set (completely inactive when unset or on local previews).
- **First-run notice:** A **small, non-blocking toast-style notification** (`src/components/shell/TelemetryNotice.svelte` — never a full-width banner) appears once with one-tap **Keep on** / **Turn off**.
- **Live opt-out:** **Settings → Privacy & Data → Anonymous crash diagnostics** toggles reporting off immediately (`disableTelemetry()` calls `Sentry.close(0)` and drops queued events) with zero reload required (`cinematch-telemetry:v1`).

## Strict Allowlist Scrubber & Localhost Suppression

- Drops `event.user`, cookies, HTTP headers, request query strings, `extra`, `tags`, and all DOM/fetch/XHR/console breadcrumbs (`maxBreadcrumbs: 0`).
- Redacts local file paths, API-key query parameters, and quoted strings in exception messages.
- Uses a **structural IPv4/IPv6 octet/hex loopback and private-range parser** in `src/lib/sentry-privacy.ts` (replacing hardcoded literal IP strings flagged by SonarCloud S1313 on PR #102; covers `127.0.0.0/8`, `0.0.0.0`, `::1`, `[::ffff:7f00:1]`, `::ffff:127.0.0.1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `localhost`, and `*.local`).
- Transmits only the root origin, app version, browser family, and scrubbed exception stack/type.
- **Socket vs. payload IP:** The JSON payload contains **no IP address field**. As with any HTTPS request, Sentry's ingest endpoint transiently sees the client socket IP during the TCP/TLS handshake under Sentry's own privacy terms.

## Cloudflare Worker Observability

`wrangler.jsonc` keeps `observability.redact_query_string: true` and
`observability.traces.enabled: false` until outbound fetch-span URL
query-string redaction is verified (OMDb/TMDB fallback query params carry API
keys). The Worker does not bundle a Sentry SDK.
