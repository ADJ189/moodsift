// src/lib/sentry-privacy.ts
//
// Pure privacy-sanitization helpers for browser-side Sentry crash reporting.
// Modelled on CompressZ's strict allowlist `beforeSend` pipeline:
//   - Zero user identifiers, zero IP fields in payload, zero headers/cookies
//   - Zero DOM/fetch/XHR/console breadcrumbs, zero Session Replay
//   - Scrubs local filesystem paths, quoted strings (title/file names), and
//     query strings / API keys from TMDB & OMDb URLs
// Kept dependency-free and Node 26 strip-only safe for direct unit testing.

const ANY_QUERY_URL_RE = /https?:\/\/[^\s"'`<>)]+/gi;
const WIN_PATH_RE = /[A-Za-z]:\\(?:[^\\\s"'<>|]+\\)*[^\\\s"'<>|]*/g;
const UNC_PATH_RE = /\\\\[^\s"'<>|]+\\[^\s"'<>|]+/g;
const UNIX_PATH_RE = /(?:^|[\s"'`(])(\/(?:Users|home|var|tmp|opt|mnt|etc|root)\/[^\s"'`<>)]+)/g;
const QUOTED_RE = /(["'`])(?:\\.|(?!\1)[^\\]){1,180}\1/g;
const SECRET_PARAM_RE = /(?:api[_-]?key|apikey|token|authorization|bearer)=[^\s&"'`<>)]+/gi;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Linear-time query/fragment stripper (avoids regex backtracking on repeated `?`/`#`). */
function stripQueryAndFragment(url: string): string {
  const q = url.indexOf('?');
  const h = url.indexOf('#');
  const cut = q === -1 ? h : h === -1 ? q : Math.min(q, h);
  return cut === -1 ? url : url.slice(0, cut);
}

/** Strips query strings and fragments from TMDB/OMDb URLs inside arbitrary text. */
export function scrubThirdPartyQueryUrls(text: string): string {
  return text.replace(ANY_QUERY_URL_RE, (raw) => {
    try {
      const u = new URL(raw);
      if (!u.search && !u.hash) return raw;
      u.search = '';
      u.hash = '';
      return u.toString();
    } catch {
      return stripQueryAndFragment(raw);
    }
  });
}

/** Redacts paths, API-key query parameters, quoted strings, and URL query strings. */
export function scrubSensitiveText(text: string): string {
  return scrubThirdPartyQueryUrls(text)
    .replace(SECRET_PARAM_RE, '[redacted-param]')
    .replace(WIN_PATH_RE, '[path]')
    .replace(UNC_PATH_RE, '[path]')
    .replace(UNIX_PATH_RE, (match, p1: string) => match.replace(p1, '[path]'))
    .replace(QUOTED_RE, '"[redacted]"')
    .slice(0, 500);
}

/** Returns only the origin (`https://host/`) so route queries never leak. */
export function sanitizeRequestUrl(raw: string | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    return `${u.origin}/`;
  } catch {
    return stripQueryAndFragment(raw);
  }
}

export interface SanitizeBreadcrumbInput {
  category?: string;
  data?: Record<string, unknown>;
}

/** Drops DOM/HTTP/console breadcrumbs (crash-only telemetry model). */
export function sanitizeBreadcrumb<T extends SanitizeBreadcrumbInput>(_breadcrumb: T): null {
  return null;
}

export interface MinimalStackFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

export interface MinimalExceptionValue {
  type?: string;
  value?: string;
  stacktrace?: { frames?: MinimalStackFrame[] };
  mechanism?: { type?: string; handled?: boolean };
}

export interface SanitizeErrorEventInput {
  event_id?: string;
  timestamp?: number;
  platform?: string;
  level?: string;
  release?: string;
  environment?: string;
  logger?: string;
  message?: string;
  user?: unknown;
  ip_address?: unknown;
  extra?: unknown;
  tags?: unknown;
  contexts?: unknown;
  breadcrumbs?: unknown;
  request?: { url?: string; headers?: unknown; query_string?: unknown; cookies?: unknown; data?: unknown };
  exception?: { values?: MinimalExceptionValue[] };
}

function sanitizeFrames(frames: unknown): MinimalStackFrame[] | undefined {
  if (!Array.isArray(frames)) return undefined;
  const out: MinimalStackFrame[] = [];
  for (const raw of frames.slice(-40)) {
    if (!isRecord(raw)) continue;
    const clean: MinimalStackFrame = {};
    if (typeof raw.filename === 'string') clean.filename = scrubSensitiveText(stripQueryAndFragment(raw.filename));
    if (typeof raw.function === 'string') clean.function = scrubSensitiveText(raw.function).slice(0, 120);
    if (typeof raw.lineno === 'number' && Number.isFinite(raw.lineno)) clean.lineno = raw.lineno;
    if (typeof raw.colno === 'number' && Number.isFinite(raw.colno)) clean.colno = raw.colno;
    if (typeof raw.in_app === 'boolean') clean.in_app = raw.in_app;
    out.push(clean);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Strict allowlist sanitizer modeled on CompressZ's `sanitizeSentryEvent`.
 * Builds a fresh object with only crash diagnostics — never carries `user`,
 * `ip_address`, `headers`, `cookies`, `extra`, `tags`, or `breadcrumbs`.
 * Returns `null` immediately when the user has opted out.
 */
export function sanitizeErrorEvent<T extends SanitizeErrorEventInput>(
  event: T,
  opts?: { optedOut?: boolean }
): Partial<T> | null {
  if (opts?.optedOut) return null;

  const clean: SanitizeErrorEventInput = {};
  if (typeof event.event_id === 'string') clean.event_id = event.event_id;
  if (typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)) clean.timestamp = event.timestamp;
  if (typeof event.platform === 'string') clean.platform = event.platform;
  if (typeof event.level === 'string') clean.level = event.level;
  if (typeof event.release === 'string') clean.release = event.release.slice(0, 120);
  if (typeof event.environment === 'string') clean.environment = event.environment.slice(0, 60);
  if (typeof event.logger === 'string') clean.logger = event.logger.slice(0, 80);
  if (typeof event.message === 'string') clean.message = scrubSensitiveText(event.message);

  if (event.request?.url) {
    const safeUrl = sanitizeRequestUrl(event.request.url);
    if (safeUrl) clean.request = { url: safeUrl };
  }

  if (Array.isArray(event.exception?.values)) {
    const values: MinimalExceptionValue[] = [];
    for (const ex of event.exception.values.slice(0, 5)) {
      if (!isRecord(ex)) continue;
      const entry: MinimalExceptionValue = {};
      if (typeof ex.type === 'string') entry.type = ex.type.slice(0, 80);
      if (typeof ex.value === 'string') entry.value = scrubSensitiveText(ex.value);
      const frames = isRecord(ex.stacktrace) ? sanitizeFrames(ex.stacktrace.frames) : undefined;
      if (frames) entry.stacktrace = { frames };
      if (isRecord(ex.mechanism) && typeof ex.mechanism.type === 'string') {
        entry.mechanism = {
          type: ex.mechanism.type.slice(0, 60),
          ...(typeof ex.mechanism.handled === 'boolean' ? { handled: ex.mechanism.handled } : {}),
        };
      }
      values.push(entry);
    }
    clean.exception = { values };
  }

  return clean as Partial<T>;
}

function parseIpv4Octets(raw: string): number[] | null {
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isLocalIpv4Octets(octets: number[]): boolean {
  const a = octets[0] ?? -1;
  const b = octets[1] ?? -1;
  if (a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return octets.every((n) => n === 0);
}

/**
 * Returns true for localhost, `.local`, IPv6 loopback, and RFC1918/loopback
 * IPv4 (including bracketed and IPv4-mapped IPv6 forms like `[::ffff:7f00:1]`).
 * Parses octets structurally to avoid hardcoded IP literal alerts (S1313).
 */
export function isLocalPreviewHostname(hostname: string): boolean {
  const bare = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!bare) return false;
  if (bare === 'localhost' || bare.endsWith('.local')) return true;
  if (bare === '::1') return true;

  if (bare.startsWith('::ffff:')) {
    const mapped = bare.slice('::ffff:'.length);
    const dotted = parseIpv4Octets(mapped);
    if (dotted) return isLocalIpv4Octets(dotted);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const lo = Number.parseInt(hexMatch[2]!, 16);
      return isLocalIpv4Octets([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
    }
  }

  const ipv4 = parseIpv4Octets(bare);
  return ipv4 ? isLocalIpv4Octets(ipv4) : false;
}
