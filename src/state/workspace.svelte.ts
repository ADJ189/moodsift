// src/state/workspace.svelte.ts — thin Svelte 5 runes bridge for Moods Spaces,
// Up Next queue, Collections, and Edit Home shelves.

import {
  DEFAULT_MOOD_SPACES,
  loadWorkspace,
  reorderShelves,
  saveWorkspace,
  toggleShelfVisibility,
  type HomeShelfConfig,
  type MoodSpace,
  type MoodSpaceId,
  type WorkspaceSnapshot,
} from '../lib/mood-spaces';
import { showToast } from '../lib/toast';
import { batchMoveToTop, batchRemove, enqueueItem, reorderQueue, type QueueItem } from '../lib/up-next';

function createWorkspaceState() {
  let snapshot = $state<WorkspaceSnapshot>(loadWorkspace());
  let upNext = $state<QueueItem[]>([]);
  let selectedQueueKeys = $state<Set<string>>(new Set());

  function persist(): boolean {
    const ok = saveWorkspace(snapshot);
    if (!ok) {
      showToast('Space preference applied for this session, but browser storage could not be saved.');
    }
    return ok;
  }

  return {
    get activeSpaceId(): MoodSpaceId {
      return snapshot.activeSpace;
    },
    get activeSpace(): MoodSpace {
      const base = DEFAULT_MOOD_SPACES[snapshot.activeSpace];
      const customShelves = snapshot.shelvesBySpace[snapshot.activeSpace];
      return customShelves ? { ...base, shelves: customShelves } : base;
    },
    get shelves(): HomeShelfConfig[] {
      return this.activeSpace.shelves;
    },
    get upNext(): QueueItem[] {
      return upNext;
    },
    get selectedQueueKeys(): Set<string> {
      return selectedQueueKeys;
    },
    get familySafeOnly(): boolean {
      return snapshot.familySafeOnly ?? this.activeSpace.familySafeOnly;
    },
    get explorationCount(): number {
      return snapshot.explorationCount ?? 2;
    },
    setFamilySafeOnly(val: boolean): void {
      snapshot = { ...snapshot, familySafeOnly: Boolean(val) };
      persist();
    },
    setExplorationCount(val: number): void {
      const clamped = Number.isFinite(val) ? Math.max(0, Math.min(6, Math.round(val))) : 2;
      snapshot = { ...snapshot, explorationCount: clamped };
      persist();
    },
    setActiveSpace(id: MoodSpaceId): void {
      snapshot = { ...snapshot, activeSpace: id };
      persist();
    },
    moveShelf(fromIdx: number, toIdx: number): void {
      const next = reorderShelves(this.shelves, fromIdx, toIdx);
      snapshot = { ...snapshot, shelvesBySpace: { ...snapshot.shelvesBySpace, [snapshot.activeSpace]: next } };
      persist();
    },
    toggleShelf(id: HomeShelfConfig['id']): void {
      const next = toggleShelfVisibility(this.shelves, id);
      snapshot = { ...snapshot, shelvesBySpace: { ...snapshot.shelvesBySpace, [snapshot.activeSpace]: next } };
      persist();
    },
    enqueue(item: QueueItem, toFront = false): void {
      upNext = enqueueItem(upNext, item, toFront);
    },
    moveQueueItem(fromIdx: number, toIdx: number): void {
      upNext = reorderQueue(upNext, fromIdx, toIdx);
    },
    toggleQueueSelection(key: string): void {
      const next = new Set(selectedQueueKeys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      selectedQueueKeys = next;
    },
    moveSelectedToTop(): void {
      upNext = batchMoveToTop(upNext, selectedQueueKeys);
      selectedQueueKeys = new Set();
    },
    removeSelected(): void {
      upNext = batchRemove(upNext, selectedQueueKeys);
      selectedQueueKeys = new Set();
    },
  };
}

export const workspaceState = createWorkspaceState();
