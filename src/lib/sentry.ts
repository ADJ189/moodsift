// src/lib/sentry.ts
//
// Anonymous, crash-only Sentry error reporting powered by @sentry/svelte.
// Follows CompressZ's strict privacy & opt-out model while reading the DSN
// exclusively from env (`VITE_SENTRY_DSN` — never hardcoded in source):
//   - Default: ON when VITE_SENTRY_DSN is configured (outside localhost preview)
//   - Live opt-out in Settings -> Privacy & Data (`cinematch-telemetry:v1`)
//   - Zero Session Replay, zero DOM/fetch/XHR/console breadcrumbs, zero user/IP payload fields
//   - Strict allowlist `beforeSend` drops queued events immediately if opted out

import * as Sentry from '@sentry/svelte';
import { APP_VERSION } from './app-version';
import { isLocalPreviewHostname, sanitizeErrorEvent } from './sentry-privacy';
import { safeGet, safeSet } from './storage';

const TELEMETRY_KEY = 'cinematch-telemetry:v1';

let initialized = false;
let optedOutCache: boolean | null = null;
const earlyErrorQueue: unknown[] = [];
let earlyHandlersInstalled = false;
let storageListenerBound = false;

type TelemetryListener = (enabled: boolean) => void;
const listeners = new Set<TelemetryListener>();

function ensureStorageSync(): void {
  if (storageListenerBound || typeof window === 'undefined') return;
  storageListenerBound = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== TELEMETRY_KEY && e.key !== null) return;
    optedOutCache = e.newValue === 'off';
    if (optedOutCache) {
      earlyErrorQueue.length = 0;
      if (initialized) {
        initialized = false;
        void Sentry.close(0).catch(() => {});
      }
    }
    emit();
  });
}

function emit(): void {
  const enabled = isTelemetryEnabled();
  for (const l of listeners) l(enabled);
}

export function subscribeTelemetry(listener: TelemetryListener): () => void {
  ensureStorageSync();
  listeners.add(listener);
  listener(isTelemetryEnabled());
  return () => listeners.delete(listener);
}

/** True when the user explicitly opted out of anonymous crash diagnostics. */
export function isTelemetryOptedOut(): boolean {
  if (optedOutCache !== null) return optedOutCache;
  try {
    optedOutCache = safeGet(TELEMETRY_KEY) === 'off';
  } catch {
    optedOutCache = false;
  }
  return optedOutCache;
}

export function isTelemetryEnabled(): boolean {
  return !isTelemetryOptedOut();
}

export function isSentryConfigured(): boolean {
  return Boolean(import.meta.env.VITE_SENTRY_DSN?.trim());
}

/** True only when DSN is configured AND user has not opted out. */
export function isTelemetryActive(): boolean {
  return isSentryConfigured() && !isTelemetryOptedOut();
}

/** Captures synchronous startup errors before Sentry initializes. */
export function installEarlyErrorCapture(): void {
  if (earlyHandlersInstalled || typeof window === 'undefined') return;
  earlyHandlersInstalled = true;
  window.addEventListener('error', (event) => {
    if (isTelemetryOptedOut() || !event.error) return;
    if (initialized) return;
    if (earlyErrorQueue.length < 10) earlyErrorQueue.push(event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (isTelemetryOptedOut() || !event.reason) return;
    if (initialized) return;
    if (earlyErrorQueue.length < 10) earlyErrorQueue.push(event.reason);
  });
}

function shouldSuppressLocally(): boolean {
  if (typeof window === 'undefined') return true;
  if (import.meta.env.VITE_SENTRY_ENABLE_LOCAL === 'true') return false;
  return isLocalPreviewHostname(window.location.hostname);
}

/** Initializes Sentry for anonymous crash-only reporting when VITE_SENTRY_DSN is set. */
export function initSentry(): boolean {
  if (initialized) return true;
  if (isTelemetryOptedOut()) return false;
  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
  if (!dsn || shouldSuppressLocally()) return false;

  const environment = import.meta.env.VITE_SENTRY_ENVIRONMENT?.trim() || import.meta.env.MODE;
  const release = import.meta.env.VITE_SENTRY_RELEASE?.trim() || `moodsift@${APP_VERSION}`;

  try {
    Sentry.init({
      dsn,
      release,
      environment,
      dataCollection: {
        userInfo: false,
        urlQueryParams: false,
      },
      sendClientReports: false,
      attachStacktrace: false,
      maxBreadcrumbs: 0,
      // Crash-only: strip session tracking, breadcrumbs, and console capture.
      // No Session Replay and no browser tracing beacons.
      integrations: (defaultIntegrations) =>
        defaultIntegrations.filter(
          (i) => i.name !== 'BrowserSession' && i.name !== 'Breadcrumbs' && i.name !== 'Console'
        ),
      beforeBreadcrumb: () => null,
      beforeSend: (event) => sanitizeErrorEvent(event, { optedOut: isTelemetryOptedOut() }) as typeof event | null,
    });
    initialized = true;

    if (earlyErrorQueue.length > 0) {
      const queued = earlyErrorQueue.splice(0, earlyErrorQueue.length);
      for (const err of queued) {
        try {
          Sentry.captureException(err);
        } catch {
          // Ignore queued send failure
        }
      }
    }
    return true;
  } catch {
    initialized = false;
    return false;
  }
}

/** Immediately disables crash reporting without requiring a page reload. */
export function disableTelemetry(): boolean {
  optedOutCache = true;
  earlyErrorQueue.length = 0;
  const persisted = safeSet(TELEMETRY_KEY, 'off');
  if (initialized) {
    initialized = false;
    void Sentry.close(0).catch(() => {});
  }
  emit();
  return persisted;
}

/** Re-enables anonymous crash reporting immediately without requiring a reload. */
export function enableTelemetry(): boolean {
  optedOutCache = false;
  const persisted = safeSet(TELEMETRY_KEY, 'on');
  initSentry();
  emit();
  return persisted;
}
