// src/state/compare.svelte.ts — Svelte 5 runes shortlist state for comparing
// 2–3 recommendations side by side, keyed by composite media key (`movie:123` / `tv:123`).

import { keyOf } from '../lib/media-key';
import type { ScoredItem } from '../lib/types';

export const MAX_COMPARE = 3;

function createCompareState() {
  let items = $state<ScoredItem[]>([]);
  let announcement = $state('');

  function isCompared(item: { id: number; tmdbType: 'movie' | 'tv' }): boolean {
    const k = keyOf(item);
    return items.some((x) => keyOf(x) === k);
  }

  function toggle(item: ScoredItem): 'added' | 'removed' | 'full' {
    const k = keyOf(item);
    if (items.some((x) => keyOf(x) === k)) {
      items = items.filter((x) => keyOf(x) !== k);
      announcement = `Removed ${item.title} from comparison. ${items.length} of ${MAX_COMPARE} selected.`;
      return 'removed';
    }
    if (items.length >= MAX_COMPARE) {
      announcement = `You can compare up to ${MAX_COMPARE} titles. Remove one first.`;
      return 'full';
    }
    items = [...items, item];
    announcement = `Added ${item.title} to comparison. ${items.length} of ${MAX_COMPARE} selected.`;
    return 'added';
  }

  function remove(key: string): void {
    items = items.filter((x) => keyOf(x) !== key);
  }

  function clear(silent = false): void {
    if (items.length === 0) return;
    items = [];
    if (!silent) announcement = 'Comparison cleared.';
  }

  return {
    get items(): ScoredItem[] {
      return items;
    },
    get announcement(): string {
      return announcement;
    },
    isCompared,
    toggle,
    remove,
    clear,
  };
}

export const compareState = createCompareState();
