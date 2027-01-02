// src/lib/taste/embedding-cache.ts
//
// Bounded local IndexedDB cache for Taste Engine v3 384-d title embeddings.
// Keyed strictly by `${EMBEDDING_MODEL.revision}:${EMBEDDING_TEXT_VERSION}:${mediaKey}`
// and validated against a fingerprint of the effective embedding text (including
// template) so model bumps and text changes invalidate stale vectors cleanly,
// and movie/TV numeric ID collisions never occur. An erase epoch persisted in
// IndexedDB prevents stale writes across module instances or tabs after erase.
// Gracefully degrades to a no-op when IndexedDB is unavailable or blocked.

import { EMBEDDING_MODEL, EMBEDDING_TEXT_VERSION, type EmbeddingTextTemplate } from './embeddings.ts';

const DB_NAME = 'moodsift-embeddings';
const STORE_NAME = 'vectors';
const META_STORE_NAME = 'meta';
const EPOCH_KEY = 'erase-epoch';
const DB_VERSION = 2;
const MAX_ENTRIES = 600;

let cacheGeneration = 0;

/** Monotonic generation incremented on every cache clear so stale writes from
 * earlier evaluations cannot repopulate IndexedDB after an erase. */
export function getEmbeddingCacheGeneration(): number {
  return cacheGeneration;
}

/** Deterministic fingerprint of the effective embedding text, template, and text language.
 * Including `textLang` ensures English and localized vectors can never collide in IndexedDB. */
export function fingerprintEmbeddingText(
  text: string,
  template: EmbeddingTextTemplate = 'full',
  textLang = 'en-US'
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `${textLang}:${template}:${text.length}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

interface MetaRecord {
  key: string;
  value: number;
}

interface CachedVectorRecord {
  key: string;
  revision: string;
  textVersion?: number;
  textFingerprint?: string;
  dims: number;
  data: ArrayBuffer;
  updatedAt: number;
}

export interface SetCachedEmbeddingOptions {
  expectedEpoch?: number;
  expectedGeneration?: number;
  textFingerprint?: string;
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
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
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

/** Reads the persisted erase epoch from IndexedDB so concurrent module
 * instances and tabs share the same invalidation boundary. */
export async function getEmbeddingCacheEpoch(): Promise<number> {
  const db = await openDb();
  if (!db) return cacheGeneration;
  try {
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(META_STORE_NAME, 'readonly');
      const req = tx.objectStore(META_STORE_NAME).get(EPOCH_KEY);
      req.onsuccess = () => {
        const rec = req.result as MetaRecord | undefined;
        resolve(typeof rec?.value === 'number' && Number.isFinite(rec.value) ? rec.value : 0);
      };
      req.onerror = () => resolve(cacheGeneration);
    });
  } catch {
    return cacheGeneration;
  } finally {
    db.close();
  }
}

export async function getCachedEmbedding(
  mediaKey: string,
  expectedTextFingerprint?: string
): Promise<Float32Array | null> {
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
          (expectedTextFingerprint !== undefined && rec.textFingerprint !== expectedTextFingerprint) ||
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
  options?: SetCachedEmbeddingOptions
): Promise<boolean> {
  const expectedGeneration = options?.expectedGeneration;
  const expectedEpoch = options?.expectedEpoch;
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
      ...(options?.textFingerprint !== undefined ? { textFingerprint: options.textFingerprint } : {}),
      dims: vector.length,
      data: copy,
      updatedAt: Date.now(),
    };
    return await new Promise<boolean>((resolve) => {
      if (expectedGeneration !== undefined && expectedGeneration !== cacheGeneration) {
        resolve(false);
        return;
      }
      let rejected = false;
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const metaStore = tx.objectStore(META_STORE_NAME);

      const writeRecord = () => {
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
      };

      if (expectedEpoch !== undefined) {
        const epochReq = metaStore.get(EPOCH_KEY);
        epochReq.onsuccess = () => {
          const rec = epochReq.result as MetaRecord | undefined;
          const currentEpoch = typeof rec?.value === 'number' && Number.isFinite(rec.value) ? rec.value : 0;
          if (currentEpoch !== expectedEpoch) {
            rejected = true;
            try {
              tx.abort();
            } catch {
              // ignore abort race
            }
            return;
          }
          writeRecord();
        };
        epochReq.onerror = () => {
          rejected = true;
        };
      } else {
        writeRecord();
      }

      tx.oncomplete = () => resolve(!rejected);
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
 * Advances the in-memory generation synchronously and increments the persisted
 * IndexedDB epoch inside the same clear transaction so earlier in-flight
 * evaluations across module instances cannot repopulate the cache. Returns
 * true only when the clear transaction completed. */
export async function clearEmbeddingCache(): Promise<boolean> {
  cacheGeneration += 1;
  const db = await openDb();
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      let persistedEpoch = cacheGeneration;
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      const metaStore = tx.objectStore(META_STORE_NAME);
      const epochReq = metaStore.get(EPOCH_KEY);
      epochReq.onsuccess = () => {
        const rec = epochReq.result as MetaRecord | undefined;
        const current = typeof rec?.value === 'number' && Number.isFinite(rec.value) ? rec.value : 0;
        persistedEpoch = current + 1;
        metaStore.put({ key: EPOCH_KEY, value: persistedEpoch } satisfies MetaRecord);
      };
      tx.oncomplete = () => {
        cacheGeneration = Math.max(cacheGeneration, persistedEpoch);
        resolve(true);
      };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}
