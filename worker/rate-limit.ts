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
  omdb: { name: 'omdb', capacity: 45, refillPerSec: 0.75 },
  // Per-isolate, per-client defense-in-depth bucket only. The account-wide
  // <= 5 req/s Series Graph upstream limit across all clients and isolates is
  // enforced by SeriesGraphRateLimiter (single named Durable Object in
  // worker/series-graph-limiter.ts) before upstream fetches in series-graph-proxy.ts.
  seriesGraph: { name: 'series-graph', capacity: 15, refillPerSec: 1.5 },
  img: { name: 'img', capacity: 160, refillPerSec: 4 },
  model: { name: 'model', capacity: 30, refillPerSec: 0.5 },
} as const satisfies Record<string, RateLimitRule>;

function clientKey(request: Request, ruleName: string): string {
  // Trust Cloudflare's edge-set header strictly; ignore spoofable X-Forwarded-For.
  // Pair with a Cloudflare WAF Rate Limiting rule for multi-isolate enforcement.
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  const ip = cfIp || 'local';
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
