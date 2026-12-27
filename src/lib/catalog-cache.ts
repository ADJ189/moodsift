// src/lib/catalog-cache.ts
//
// Schema-versioned TTL cache with LRU eviction cap (works in IndexedDB in the
// browser and falls back cleanly to a bounded in-memory Map in Node/Bun/private mode).
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

export const CATALOG_CACHE_SCHEMA_VERSION = 1;
export const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const DEFAULT_MAX_ENTRIES = 500;

export interface CacheEntry<T> {
  key: string;
  schemaVersion: number;
  value: T;
  createdAt: number;
  expiresAt: number;
}

export class BoundedCatalogCache<T = unknown> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly schemaVersion: number;

  constructor(opts?: { maxEntries?: number; ttlMs?: number; schemaVersion?: number }) {
    this.maxEntries = Math.max(1, opts?.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.ttlMs = Math.max(1, opts?.ttlMs ?? DEFAULT_CACHE_TTL_MS);
    this.schemaVersion = opts?.schemaVersion ?? CATALOG_CACHE_SCHEMA_VERSION;
  }

  get(key: string, nowMs = Date.now()): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.schemaVersion !== this.schemaVersion || entry.expiresAt <= nowMs) {
      this.store.delete(key);
      return null;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, nowMs = Date.now(), ttlOverrideMs?: number): void {
    const ttl = ttlOverrideMs && ttlOverrideMs > 0 ? ttlOverrideMs : this.ttlMs;
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, {
      key,
      schemaVersion: this.schemaVersion,
      value,
      createdAt: nowMs,
      expiresAt: nowMs + ttl,
    });
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }

  pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.store) {
      if (entry.schemaVersion !== this.schemaVersion || entry.expiresAt <= nowMs) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** Safe import from persisted snapshot (rejects mismatched schema/expired). */
  hydrate(rawEntries: unknown, nowMs = Date.now()): number {
    if (!Array.isArray(rawEntries)) return 0;
    let loaded = 0;
    for (const raw of rawEntries) {
      if (typeof raw !== 'object' || raw === null) continue;
      const e = raw as Partial<CacheEntry<T>>;
      if (typeof e.key !== 'string' || !e.key) continue;
      if (e.schemaVersion !== this.schemaVersion) continue;
      if (typeof e.expiresAt !== 'number' || !Number.isFinite(e.expiresAt) || e.expiresAt <= nowMs) continue;
      if (e.value === undefined) continue;
      this.store.set(e.key, e as CacheEntry<T>);
      loaded += 1;
    }
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
    return loaded;
  }
}
