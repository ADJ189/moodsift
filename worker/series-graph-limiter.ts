// worker/series-graph-limiter.ts
//
// Account-wide Series Graph upstream rate limiter (<= 5 req/s rolling 1s window)
// backed by a single named Durable Object instance (`SERIES_GRAPH_LIMITER` in
// wrangler.jsonc) so all clients and Worker isolates share one authoritative
// request window.
//
// Intentionally imports nothing from `cloudflare:workers` so Node 26 native
// strip-only tests and Bun tests can import and verify this module directly.

export const SERIES_GRAPH_GLOBAL_MAX_PER_SEC = 5;
export const SERIES_GRAPH_GLOBAL_WINDOW_MS = 1000;
const STORAGE_KEY = 'timestamps';

export interface LimiterDecision {
  readonly allowed: boolean;
  readonly retryAfterSec: number;
}

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

export interface SeriesGraphLimiterStubLike {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

export interface SeriesGraphLimiterNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): SeriesGraphLimiterStubLike;
}

function evaluateSlidingWindow(timestamps: number[], nowMs: number): { decision: LimiterDecision; next: number[] } {
  const cutoff = nowMs - SERIES_GRAPH_GLOBAL_WINDOW_MS;
  const pruned = timestamps.filter((ts) => Number.isFinite(ts) && ts > cutoff);
  if (pruned.length >= SERIES_GRAPH_GLOBAL_MAX_PER_SEC) {
    const oldest = pruned[0]!;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + SERIES_GRAPH_GLOBAL_WINDOW_MS - nowMs) / 1000));
    return { decision: { allowed: false, retryAfterSec }, next: pruned };
  }
  const next = [...pruned, nowMs];
  return { decision: { allowed: true, retryAfterSec: 0 }, next };
}

function sanitizeRetryAfter(raw: string | null): number {
  const n = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(60, n);
}

/**
 * Single-instance Durable Object coordinating Series Graph upstream calls
 * across all Worker isolates and clients. Bound as `SERIES_GRAPH_LIMITER`
 * with `new_sqlite_classes` in `wrangler.jsonc`.
 */
export class SeriesGraphRateLimiter {
  private readonly state: DurableObjectStateLike;
  private timestamps: number[] = [];
  private hydrated = false;

  constructor(state: DurableObjectStateLike, _env?: unknown) {
    this.state = state;
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    await this.state.blockConcurrencyWhile(async () => {
      if (this.hydrated) return;
      const stored = await this.state.storage.get<number[]>(STORAGE_KEY);
      if (Array.isArray(stored)) {
        this.timestamps = stored.filter((n) => typeof n === 'number' && Number.isFinite(n));
      }
      this.hydrated = true;
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'method-not-allowed' }), {
        status: 405,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    await this.ensureHydrated();

    const nowMs = Date.now();
    const prev = this.timestamps;
    const { decision, next } = evaluateSlidingWindow(prev, nowMs);
    if (!decision.allowed) {
      this.timestamps = next;
      return new Response(JSON.stringify(decision), {
        status: 429,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(decision.retryAfterSec),
        },
      });
    }

    // Reserve synchronously before awaiting storage.put so concurrent requests
    // inside this single DO instance cannot exceed the 5 req/s window.
    this.timestamps = next;
    try {
      await this.state.storage.put(STORAGE_KEY, next);
    } catch (err) {
      this.timestamps = prev;
      throw err;
    }

    return new Response(JSON.stringify(decision), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}

// Single-process fallback used only when no Durable Object binding is present
// (e.g., local Vite dev proxy or standalone Node unit tests).
let localTimestamps: number[] = [];

export async function acquireSeriesGraphUpstreamSlot(
  limiter: SeriesGraphLimiterNamespace | undefined,
  nowMs: number = Date.now(),
): Promise<LimiterDecision> {
  if (!limiter) {
    const { decision, next } = evaluateSlidingWindow(localTimestamps, nowMs);
    localTimestamps = next;
    return decision;
  }

  try {
    const stub = limiter.get(limiter.idFromName('global'));
    const res = await stub.fetch('https://series-graph-limiter/acquire', { method: 'POST' });
    if (res.ok) {
      return { allowed: true, retryAfterSec: 0 };
    }
    if (res.status === 429) {
      return { allowed: false, retryAfterSec: sanitizeRetryAfter(res.headers.get('retry-after')) };
    }
    // Fail closed so transient limiter failures cannot breach the upstream 5 req/s cap.
    return { allowed: false, retryAfterSec: 1 };
  } catch {
    return { allowed: false, retryAfterSec: 1 };
  }
}

/** Test seam: clears the single-process fallback sliding window. */
export function __resetSeriesGraphLimiterForTests(): void {
  localTimestamps = [];
}
