// src/lib/taste/embedding-cache.ts
//
// Bounded local IndexedDB cache for Taste Engine v3 384-d title embeddings.
// Keyed strictly by `${EMBEDDING_MODEL.revision}:${mediaKey}` so model bumps
// invalidate stale vectors cleanly and movie/TV numeric ID collisions never occur.
// Gracefully degrades to a no-op when IndexedDB is unavailable or blocked.

import { EMBEDDING_MODEL, EMBEDDING_TEXT_VERSION } from './embeddings.ts';

const DB_NAME = 'moodsift-embeddings';
const STORE_NAME = 'vectors';
const DB_VERSION = 1;
const MAX_ENTRIES = 600;

let cacheGeneration = 0;

/** Monotonic generation incremented on every cache clear so stale writes from
 * earlier evaluations cannot repopulate IndexedDB after an erase. */
export function getEmbeddingCacheGeneration(): number {
  return cacheGeneration;
}

interface CachedVectorRecord {
  key: string;
  revision: string;
  textVersion?: number;
  dims: number;
  data: ArrayBuffer;
  updatedAt: number;
}

function makeCacheKey(
  mediaKey: string,
  revision = EMBEDDING_MODEL.revision,
  textVersion = EMBEDDING_TEXT_VERSION
): string {
  return `${revision}:${textVersion}:${mediaKey}`;
}

function isValidVector(vec: Float32Array): boolean {
  if (vec.length !== EMBEDDING_MODEL.dims) return false;
  for (let i = 0; i < vec.length; i++) {
    if (!Number.isFinite(vec[i])) return false;
  }
  return true;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedEmbedding(mediaKey: string): Promise<Float32Array | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise<Float32Array | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(makeCacheKey(mediaKey));
      req.onsuccess = () => {
        const rec = req.result as CachedVectorRecord | undefined;
        if (
          !rec ||
          rec.revision !== EMBEDDING_MODEL.revision ||
          rec.textVersion !== EMBEDDING_TEXT_VERSION ||
          rec.dims !== EMBEDDING_MODEL.dims ||
          !(rec.data instanceof ArrayBuffer)
        ) {
          resolve(null);
          return;
        }
        const vec = new Float32Array(rec.data.slice(0));
        if (!isValidVector(vec)) {
          // Evict corrupted vector silently so caller recomputes cleanly.
          try {
            const delTx = db.transaction(STORE_NAME, 'readwrite');
            delTx.objectStore(STORE_NAME).delete(makeCacheKey(mediaKey));
          } catch {
            // ignore
          }
          resolve(null);
          return;
        }
        resolve(vec);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export async function setCachedEmbedding(
  mediaKey: string,
  vector: Float32Array,
  expectedGeneration?: number
): Promise<boolean> {
  if (expectedGeneration !== undefined && expectedGeneration !== cacheGeneration) return false;
  const db = await openDb();
  if (!db) return false;
  try {
    if (expectedGeneration !== undefined && expectedGeneration !== cacheGeneration) return false;
    const copy = vector.buffer.slice(vector.byteOffset, vector.byteOffset + vector.byteLength) as ArrayBuffer;
    const record: CachedVectorRecord = {
      key: makeCacheKey(mediaKey),
      revision: EMBEDDING_MODEL.revision,
      textVersion: EMBEDDING_TEXT_VERSION,
      dims: vector.length,
      data: copy,
      updatedAt: Date.now(),
    };
    return await new Promise<boolean>((resolve) => {
      if (expectedGeneration !== undefined && expectedGeneration !== cacheGeneration) {
        resolve(false);
        return;
      }
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const excess = countReq.result - MAX_ENTRIES;
        if (excess <= 0) return;
        const idx = store.index('updatedAt');
        let deleted = 0;
        const cursorReq = idx.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || deleted >= excess) return;
          cursor.delete();
          deleted += 1;
          cursor.continue();
        };
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}

/** Clears all cached Taste v3 embeddings (called when erasing Taste Memory).
 * Advances the cache generation synchronously before awaiting IndexedDB so
 * earlier in-flight evaluations cannot write after the erase. Returns true
 * only when the clear transaction completed. */
export async function clearEmbeddingCache(): Promise<boolean> {
  cacheGeneration += 1;
  const db = await openDb();
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}
