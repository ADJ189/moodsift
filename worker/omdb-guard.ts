// worker/omdb-guard.ts
//
// Server-side cache + daily UTC quota guard for the optional OMDb relay.
// Backed by a single named SQLite Durable Object (`OMDB_GUARD` in wrangler.jsonc)
// so caching and daily limits work identically on `*.workers.dev` (where
// `caches.default` is a no-op) and custom domains, across all Worker isolates.
//
// Intentionally imports nothing from `cloudflare:workers` so Node 26 native
// strip-only tests and Bun tests can import and verify this module directly.

export const DEFAULT_OMDB_DAILY_LIMIT = 900;
export const OMDB_HIT_TTL_MS = 24 * 60 * 60 * 1000;
export const OMDB_MISS_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_CACHE_BODY_CHARS = 64 * 1024;
const QUOTA_STORAGE_KEY = 'quota';
const CACHE_STORAGE_KEY = 'cache';

export interface OmdbCacheRecord {
  readonly body: string;
  readonly cacheControl: string;
  readonly contentType: string;
  readonly expiresAt: number;
}

export interface OmdbQuotaState {
  day: string;
  count: number;
}

export interface OmdbQuotaDecision {
  readonly allowed: boolean;
  readonly retryAfterSec: number;
}

export interface OmdbDurableStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

export interface OmdbDurableStateLike {
  storage: OmdbDurableStorageLike;
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
}

export interface OmdbGuardStubLike {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

export interface OmdbGuardNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): OmdbGuardStubLike;
}

function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilNextUtcDay(nowMs: number): number {
  const next = new Date(nowMs);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.min(86_400, Math.ceil((next.getTime() - nowMs) / 1000)));
}

export function buildOmdbCacheKey(params: {
  imdbId?: string;
  title?: string;
  year?: string;
  type?: string;
}): string {
  if (params.imdbId) {
    return `i=${params.imdbId.toLowerCase()}`;
  }
  const t = (params.title ?? '').toLowerCase().trim().slice(0, 150);
  const y = params.year ?? '';
  const type = params.type ?? '';
  return `t=${encodeURIComponent(t)}&y=${encodeURIComponent(y)}&type=${encodeURIComponent(type)}`;
}

function pruneCache(entries: Record<string, OmdbCacheRecord>, nowMs: number): Record<string, OmdbCacheRecord> {
  const live = Object.entries(entries).filter(([, rec]) => rec && typeof rec.expiresAt === 'number' && rec.expiresAt > nowMs);
  if (live.length > MAX_CACHE_ENTRIES) {
    live.sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    live.splice(0, live.length - MAX_CACHE_ENTRIES);
  }
  return Object.fromEntries(live);
}

function sanitizePositiveLimit(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_OMDB_DAILY_LIMIT;
  return Math.min(100_000, Math.floor(n));
}

function evaluateQuota(
  prev: OmdbQuotaState | null,
  limit: number,
  nowMs: number,
): { decision: OmdbQuotaDecision; next: OmdbQuotaState } {
  const day = utcDay(nowMs);
  const count = prev && prev.day === day ? prev.count : 0;
  if (count >= limit) {
    return {
      decision: { allowed: false, retryAfterSec: secondsUntilNextUtcDay(nowMs) },
      next: { day, count },
    };
  }
  return {
    decision: { allowed: true, retryAfterSec: 0 },
    next: { day, count: count + 1 },
  };
}

/**
 * Single-instance SQLite Durable Object providing bounded OMDb response caching
 * and a daily UTC upstream lookup cap across all Worker isolates.
 */
export class OmdbQuotaGuard {
  private readonly state: OmdbDurableStateLike;
  private quota: OmdbQuotaState | null = null;
  private cache: Record<string, OmdbCacheRecord> = {};
  private hydrated = false;

  constructor(state: OmdbDurableStateLike, _env?: unknown) {
    this.state = state;
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    await this.state.blockConcurrencyWhile(async () => {
      if (this.hydrated) return;
      const storedQuota = await this.state.storage.get<OmdbQuotaState>(QUOTA_STORAGE_KEY);
      if (storedQuota && typeof storedQuota.day === 'string' && Number.isFinite(storedQuota.count)) {
        this.quota = { day: storedQuota.day, count: Math.max(0, Math.floor(storedQuota.count)) };
      }
      const storedCache = await this.state.storage.get<Record<string, OmdbCacheRecord>>(CACHE_STORAGE_KEY);
      if (storedCache && typeof storedCache === 'object' && !Array.isArray(storedCache)) {
        this.cache = pruneCache(storedCache, Date.now());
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
    const url = new URL(request.url);
    const nowMs = Date.now();

    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: 'invalid-json' }), { status: 400 });
    }

    if (url.pathname === '/get') {
      const key = typeof payload.key === 'string' ? payload.key.slice(0, 300) : '';
      const rec = key ? this.cache[key] : undefined;
      if (!rec || rec.expiresAt <= nowMs) {
        if (key && rec) {
          delete this.cache[key];
        }
        return new Response(JSON.stringify({ hit: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return new Response(
        JSON.stringify({
          hit: true,
          body: rec.body,
          cacheControl: rec.cacheControl,
          contentType: rec.contentType,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        },
      );
    }

    if (url.pathname === '/put') {
      const key = typeof payload.key === 'string' ? payload.key.slice(0, 300) : '';
      const body = typeof payload.body === 'string' ? payload.body : '';
      const cacheControl = typeof payload.cacheControl === 'string' ? payload.cacheControl : 'no-store';
      const contentType =
        typeof payload.contentType === 'string' ? payload.contentType : 'application/json; charset=utf-8';
      const ttlMs = typeof payload.ttlMs === 'number' && Number.isFinite(payload.ttlMs) ? Math.min(OMDB_HIT_TTL_MS, Math.max(1000, payload.ttlMs)) : OMDB_MISS_TTL_MS;
      if (!key || body.length > MAX_CACHE_BODY_CHARS) {
        return new Response(JSON.stringify({ ok: false }), { status: 400 });
      }
      const next = pruneCache({ ...this.cache, [key]: { body, cacheControl, contentType, expiresAt: nowMs + ttlMs } }, nowMs);
      this.cache = next;
      await this.state.storage.put(CACHE_STORAGE_KEY, next);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    if (url.pathname === '/acquire') {
      const limit = sanitizePositiveLimit(payload.limit);
      const prev = this.quota;
      const { decision, next } = evaluateQuota(prev, limit, nowMs);
      if (!decision.allowed) {
        return new Response(JSON.stringify(decision), {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Retry-After': String(decision.retryAfterSec),
          },
        });
      }
      this.quota = next;
      try {
        await this.state.storage.put(QUOTA_STORAGE_KEY, next);
      } catch (err) {
        this.quota = prev;
        throw err;
      }
      return new Response(JSON.stringify(decision), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    return new Response(JSON.stringify({ error: 'not-found' }), { status: 404 });
  }
}

// Single-process fallback used when no Durable Object binding is present
// (local Vite dev proxy / standalone Node tests).
let localQuota: OmdbQuotaState | null = null;
let localCache: Record<string, OmdbCacheRecord> = {};

export async function readOmdbGuardCache(
  guard: OmdbGuardNamespace | undefined,
  key: string,
  nowMs: number = Date.now(),
): Promise<{ body: string; cacheControl: string; contentType: string } | null> {
  if (!guard) {
    const rec = localCache[key];
    if (!rec || rec.expiresAt <= nowMs) {
      if (rec) delete localCache[key];
      return null;
    }
    return { body: rec.body, cacheControl: rec.cacheControl, contentType: rec.contentType };
  }
  try {
    const stub = guard.get(guard.idFromName('global'));
    const res = await stub.fetch('https://omdb-guard/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { hit?: boolean; body?: string; cacheControl?: string; contentType?: string };
    if (data.hit === true && typeof data.body === 'string') {
      return {
        body: data.body,
        cacheControl: typeof data.cacheControl === 'string' ? data.cacheControl : 'no-store',
        contentType: typeof data.contentType === 'string' ? data.contentType : 'application/json; charset=utf-8',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function writeOmdbGuardCache(
  guard: OmdbGuardNamespace | undefined,
  key: string,
  entry: { body: string; cacheControl: string; contentType: string; ttlMs: number },
  nowMs: number = Date.now(),
): Promise<void> {
  if (entry.body.length > MAX_CACHE_BODY_CHARS) return;
  if (!guard) {
    localCache = pruneCache(
      {
        ...localCache,
        [key]: {
          body: entry.body,
          cacheControl: entry.cacheControl,
          contentType: entry.contentType,
          expiresAt: nowMs + entry.ttlMs,
        },
      },
      nowMs,
    );
    return;
  }
  try {
    const stub = guard.get(guard.idFromName('global'));
    await stub.fetch('https://omdb-guard/put', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, ...entry }),
    });
  } catch {
    // Best-effort cache write.
  }
}

export async function acquireOmdbQuotaSlot(
  guard: OmdbGuardNamespace | undefined,
  limit: number = DEFAULT_OMDB_DAILY_LIMIT,
  nowMs: number = Date.now(),
): Promise<OmdbQuotaDecision> {
  const safeLimit = sanitizePositiveLimit(limit);
  if (!guard) {
    const { decision, next } = evaluateQuota(localQuota, safeLimit, nowMs);
    localQuota = next;
    return decision;
  }
  try {
    const stub = guard.get(guard.idFromName('global'));
    const res = await stub.fetch('https://omdb-guard/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: safeLimit }),
    });
    if (res.ok) return { allowed: true, retryAfterSec: 0 };
    if (res.status === 429) {
      const raw = Number.parseInt((res.headers.get('retry-after') ?? '').trim(), 10);
      return { allowed: false, retryAfterSec: Number.isFinite(raw) && raw >= 1 ? Math.min(86_400, raw) : 3600 };
    }
    return { allowed: false, retryAfterSec: 60 };
  } catch {
    // Fail closed so limiter errors cannot drain the daily OMDb quota.
    return { allowed: false, retryAfterSec: 60 };
  }
}

/** Test seam: clears the single-process fallback cache and daily quota state. */
export function __resetOmdbGuardForTests(): void {
  localQuota = null;
  localCache = {};
}
