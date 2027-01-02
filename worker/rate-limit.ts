// worker/rate-limit.ts
//
// Lightweight per-isolate token-bucket rate limiter for Moodsift's public
// Worker relays (defense-in-depth alongside Cloudflare WAF / Rate Limiting).
// Map size is strictly capped so synthetic IP churn cannot grow memory unboundedly.

export interface RateLimitRule {
  readonly name: string;
  readonly capacity: number;
  readonly refillPerSec: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly retryAfterSec: number;
}

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

const MAX_BUCKETS = 4096;
const buckets = new Map<string, Bucket>();

export const RELAY_LIMITS = {
  tmdb: { name: 'tmdb', capacity: 90, refillPerSec: 1.5 },
  // Free OMDb keys allow 1,000 req/day; paired with server-side caching and the
  // daily OmdbQuotaGuard cap (worker/omdb-guard.ts), keep per-client rate tight.
  omdb: { name: 'omdb', capacity: 20, refillPerSec: 0.1 },
  // Per-isolate, per-client defense-in-depth bucket kept strictly below the
  // account-wide <= 5 req/s SeriesGraphRateLimiter Durable Object limit so a
  // single client or small group cannot starve other visitors.
  seriesGraph: { name: 'series-graph', capacity: 4, refillPerSec: 0.4 },
  img: { name: 'img', capacity: 160, refillPerSec: 4 },
  model: { name: 'model', capacity: 30, refillPerSec: 0.5 },
} as const satisfies Record<string, RateLimitRule>;

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isValidIpv4(value: string): boolean {
  const m = IPV4_RE.exec(value);
  if (!m) return false;
  for (let i = 1; i <= 4; i++) {
    const n = Number(m[i]);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function parseIpv6Hextets(addr: string): number[] | null {
  const lower = addr.toLowerCase();
  const halves = lower.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side: string, allowTrailingIpv4: boolean): number[] | null => {
    if (!side) return [];
    const parts = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (allowTrailingIpv4 && i === parts.length - 1 && part.includes('.')) {
        if (!isValidIpv4(part)) return null;
        const octets = part.split('.').map(Number);
        out.push(((octets[0]! << 8) | octets[1]!) >>> 0);
        out.push(((octets[2]! << 8) | octets[3]!) >>> 0);
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(Number.parseInt(part, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const full = parseSide(halves[0]!, true);
    return full && full.length === 8 ? full : null;
  }
  const left = parseSide(halves[0]!, false);
  const right = parseSide(halves[1]!, true);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/** Normalizes client IPs so IPv6 addresses share a `/64` prefix bucket and
 * IPv4-mapped IPv6 (`::ffff:a.b.c.d`) shares the corresponding IPv4 bucket. */
export function normalizeClientIp(raw: string | null | undefined): string {
  let ip = (raw ?? '').trim();
  if (!ip) return 'local';
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);
  if (!ip) return 'local';
  if (isValidIpv4(ip)) return ip;
  if (ip.includes(':')) {
    const hextets = parseIpv6Hextets(ip);
    if (hextets) {
      const isIpv4Mapped =
        hextets[0] === 0 &&
        hextets[1] === 0 &&
        hextets[2] === 0 &&
        hextets[3] === 0 &&
        hextets[4] === 0 &&
        hextets[5] === 0xffff;
      if (isIpv4Mapped) {
        const hi = hextets[6]!;
        const lo = hextets[7]!;
        return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      }
      return `${hextets[0]!.toString(16)}:${hextets[1]!.toString(16)}:${hextets[2]!.toString(16)}:${hextets[3]!.toString(16)}::/64`;
    }
  }
  return ip.slice(0, 64);
}

function clientKey(request: Request, ruleName: string): string {
  // Trust Cloudflare's edge-set header strictly; ignore spoofable X-Forwarded-For.
  // Pair with a Cloudflare WAF Rate Limiting rule for multi-isolate enforcement.
  const ip = normalizeClientIp(request.headers.get('cf-connecting-ip'));
  return `${ruleName}:${ip.slice(0, 64)}`;
}

export function checkRateLimit(
  request: Request,
  rule: RateLimitRule,
  nowMs: number = Date.now(),
): RateLimitResult {
  if (request.method === 'OPTIONS') return { allowed: true, retryAfterSec: 0 };

  const key = clientKey(request, rule.name);
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size >= MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
    bucket = { tokens: rule.capacity, lastRefillMs: nowMs };
  } else {
    const elapsedSec = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
    bucket.tokens = Math.min(rule.capacity, bucket.tokens + elapsedSec * rule.refillPerSec);
    bucket.lastRefillMs = nowMs;
    // Refresh insertion order for FIFO/LRU approximation.
    buckets.delete(key);
  }

  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    const needed = 1 - bucket.tokens;
    const retryAfterSec = Math.max(1, Math.ceil(needed / Math.max(0.01, rule.refillPerSec)));
    return { allowed: false, retryAfterSec };
  }

  bucket.tokens -= 1;
  buckets.set(key, bucket);
  return { allowed: true, retryAfterSec: 0 };
}

/** Test seam: clears all in-memory buckets. */
export function __resetRateLimitsForTests(): void {
  buckets.clear();
}
