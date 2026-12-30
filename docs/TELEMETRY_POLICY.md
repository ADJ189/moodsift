# Telemetry & Crash Diagnostics Policy

Moodsift is a **local-first, privacy-respecting application**:
- **Zero behavioral analytics** (no Google Analytics, pixels, or usage tracking).
- **Zero Session Replay** (no DOM recording).
- **Zero ratings, watchlist, quiz, or search-query uploads.**

When `VITE_SENTRY_DSN` is configured at build time, Moodsift includes
**anonymous, crash-only Sentry error reporting** (`src/lib/sentry.ts`,
`src/lib/sentry-privacy.ts`) inspired by CompressZ's telemetry policy.

## Default State & First-Run Notification

- **Default:** **ON** outside localhost previews when `VITE_SENTRY_DSN` is set (completely inactive when unset or on localhost).
- **First-run notice:** A **small, non-blocking toast-style notification** (`src/components/shell/TelemetryNotice.svelte` — never a full-width banner) appears once letting the user know anonymous crash reporting is ON (recommended to help catch bugs) with one-tap **Keep on** / **Turn off**.
- **Live opt-out:** **Settings → Privacy & Data → Anonymous crash diagnostics** toggles reporting off immediately (`disableTelemetry()` calls `Sentry.close(0)` and drops queued events) with zero reload required.

## Strict Allowlist Scrubber (`beforeSend`)

- Drops `event.user`, cookies, HTTP headers, request query strings, `extra`, `tags`, and all DOM/fetch/XHR/console breadcrumbs (`maxBreadcrumbs: 0`).
- Redacts local file paths, API-key query parameters, and quoted strings in exception messages.
- Transmits only the root origin, app version, browser family, and scrubbed exception stack/type.
- **Socket vs. payload IP:** The JSON payload contains **no IP address field**. As with any HTTPS request, Sentry's ingest endpoint transiently sees the client socket IP during the TCP/TLS handshake under Sentry's own privacy terms.
