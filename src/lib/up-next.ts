// src/lib/up-next.ts
//
// Up Next queue + Shortlists (Tonight / Weekend / With family) + Collections
// & Jellyfin-inspired smart Box Set franchise grouping.
// Always keyed by composite media key (`movie:123` / `tv:123`).
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { keyOf, parseMediaKey } from './media-key.ts';
import type { RichCatalogItem } from './taste/spec.ts';

export type ShortlistId = 'tonight' | 'weekend' | 'family';

export interface QueueItem {
  key: string;
  title: string;
  year: number;
  tmdbType: 'movie' | 'tv';
  posterPath: string | null;
  addedAt: number;
  source: 'manual' | 'quiz' | 'continuation';
}

export interface CollectionFolder {
  id: string;
  name: string;
  keys: string[];
  coverPosterPath: string | null;
}

export interface SmartBoxSet {
  collectionId: number;
  name: string;
  items: RichCatalogItem[];
}

export function enqueueItem(queue: readonly QueueItem[], item: QueueItem, toFront = false): QueueItem[] {
  if (!parseMediaKey(item.key)) return [...queue];
  const filtered = queue.filter((q) => q.key !== item.key);
  return toFront ? [item, ...filtered] : [...filtered, item];
}

export function reorderQueue(queue: readonly QueueItem[], fromIdx: number, toIdx: number): QueueItem[] {
  if (fromIdx < 0 || fromIdx >= queue.length || toIdx < 0 || toIdx >= queue.length || fromIdx === toIdx) {
    return [...queue];
  }
  const copy = [...queue];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved!);
  return copy;
}

/** Limusic-style batch queue operations (multi-select move/remove). */
export function batchRemove(queue: readonly QueueItem[], selectedKeys: ReadonlySet<string>): QueueItem[] {
  return queue.filter((q) => !selectedKeys.has(q.key));
}

export function batchMoveToTop(queue: readonly QueueItem[], selectedKeys: ReadonlySet<string>): QueueItem[] {
  const top: QueueItem[] = [];
  const rest: QueueItem[] = [];
  for (const q of queue) {
    if (selectedKeys.has(q.key)) top.push(q);
    else rest.push(q);
  }
  return [...top, ...rest];
}

/** Jellyfin-inspired automatic Box Set / franchise grouping by TMDB collectionId. */
export function groupSmartBoxSets(items: readonly RichCatalogItem[]): SmartBoxSet[] {
  const map = new Map<number, SmartBoxSet>();
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (!item || typeof item.collectionId !== 'number' || !Number.isSafeInteger(item.collectionId) || item.collectionId <= 0) {
      continue;
    }
    const k = keyOf({ id: item.id, tmdbType: item.tmdbType === 'tv' ? 'tv' : 'movie' });
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);

    let set = map.get(item.collectionId);
    if (!set) {
      set = {
        collectionId: item.collectionId,
        name: item.collectionName?.trim() || `Collection ${item.collectionId}`,
        items: [],
      };
      map.set(item.collectionId, set);
    }
    set.items.push(item);
  }

  return [...map.values()]
    .filter((s) => s.items.length >= 2)
    .map((s) => ({ ...s, items: [...s.items].sort((a, b) => a.year - b.year) }))
    .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
}

function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

export function createCollection(name: string, initialKeys: readonly string[] = []): CollectionFolder {
  const cleanName = name.trim().slice(0, 60) || 'Untitled collection';
  const uniqueKeys = [...new Set(initialKeys.filter((k) => parseMediaKey(k) !== null))];
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24);
  const hash = shortHash(`${cleanName}|${uniqueKeys.join(',')}`);
  return {
    id: `col-${slug}-${uniqueKeys.length}-${hash}`,
    name: cleanName,
    keys: uniqueKeys,
    coverPosterPath: null,
  };
}
