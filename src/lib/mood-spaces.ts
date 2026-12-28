// src/lib/mood-spaces.ts
//
// Zen-Browser-inspired Moods Spaces (Solo / Date / Friends / Family) sharing
// the user's long-term taste profile while isolating session intent, content
// filters, and home shelf order — plus Limusic-style Edit Home & Pins/Shortcuts.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { safeGet, safeSet } from './storage.ts';
import type { ExpandedGenre } from './taste/spec.ts';
import type { Era } from './types.ts';

export type MoodSpaceId = 'solo' | 'date' | 'friends' | 'family';

export interface HomeShelfConfig {
  id: 'top-shelf' | 'quick-picks' | 'up-next' | 'safe-bet' | 'hidden-gem' | 'stretch' | 'because-loved' | 'box-sets';
  label: string;
  visible: boolean;
}

export interface PinnedShortcut {
  id: string;
  label: string;
  kind: 'space' | 'collection' | 'person' | 'filter';
  target: string;
}

export interface MoodSpace {
  id: MoodSpaceId;
  label: string;
  summary: string;
  boostedGenres: ExpandedGenre[];
  penalizedGenres: ExpandedGenre[];
  familySafeOnly: boolean;
  eraOverride?: Era;
  shelves: HomeShelfConfig[];
}

export const DEFAULT_HOME_SHELVES: readonly HomeShelfConfig[] = [
  { id: 'top-shelf', label: 'Top Shelf Hero', visible: true },
  { id: 'quick-picks', label: 'Quick Picks', visible: true },
  { id: 'up-next', label: 'Up Next Queue', visible: true },
  { id: 'safe-bet', label: 'Safe Bets', visible: true },
  { id: 'hidden-gem', label: 'Hidden Gems', visible: true },
  { id: 'because-loved', label: 'Because You Loved…', visible: true },
  { id: 'box-sets', label: 'Collections & Box Sets', visible: true },
  { id: 'stretch', label: 'Something Different', visible: true },
];

export const DEFAULT_MOOD_SPACES: Record<MoodSpaceId, MoodSpace> = {
  solo: {
    id: 'solo',
    label: 'Solo',
    summary: 'Deep cuts, atmospheric dramas, sci-fi, and documentaries tuned to you.',
    boostedGenres: ['drama', 'mystery', 'scifi', 'documentary'],
    penalizedGenres: [],
    familySafeOnly: false,
    shelves: DEFAULT_HOME_SHELVES.map((s) => ({ ...s })),
  },
  date: {
    id: 'date',
    label: 'Date night',
    summary: 'Warm, sharp, conversation-starting movies and series.',
    boostedGenres: ['romance', 'comedy', 'drama'],
    penalizedGenres: ['horror'],
    familySafeOnly: false,
    shelves: DEFAULT_HOME_SHELVES.map((s) => ({ ...s })),
  },
  friends: {
    id: 'friends',
    label: 'Friends',
    summary: 'High-energy crowd-pleasers, thrillers, action, and comedies.',
    boostedGenres: ['comedy', 'action', 'thriller', 'scifi'],
    penalizedGenres: [],
    familySafeOnly: false,
    shelves: DEFAULT_HOME_SHELVES.map((s) => ({ ...s })),
  },
  family: {
    id: 'family',
    label: 'Family',
    summary: 'Family-safe picks with mature/horror titles filtered out.',
    boostedGenres: ['family', 'animation', 'adventure', 'comedy'],
    penalizedGenres: ['horror', 'crime'],
    familySafeOnly: true,
    shelves: DEFAULT_HOME_SHELVES.map((s) => ({ ...s })),
  },
};

export const WORKSPACE_STORAGE_KEY = 'cinematch-workspace:v1';

export interface WorkspaceSnapshot {
  version: 1;
  activeSpace: MoodSpaceId;
  shelvesBySpace: Partial<Record<MoodSpaceId, HomeShelfConfig[]>>;
  pins: PinnedShortcut[];
}

export function reorderShelves(shelves: readonly HomeShelfConfig[], fromIdx: number, toIdx: number): HomeShelfConfig[] {
  if (fromIdx < 0 || fromIdx >= shelves.length || toIdx < 0 || toIdx >= shelves.length || fromIdx === toIdx) {
    return shelves.map((s) => ({ ...s }));
  }
  const copy = shelves.map((s) => ({ ...s }));
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved!);
  return copy;
}

export function toggleShelfVisibility(shelves: readonly HomeShelfConfig[], id: HomeShelfConfig['id']): HomeShelfConfig[] {
  return shelves.map((s) => (s.id === id ? { ...s, visible: !s.visible } : { ...s }));
}

export function sanitizeWorkspace(raw: unknown): WorkspaceSnapshot {
  const fallback: WorkspaceSnapshot = { version: 1, activeSpace: 'solo', shelvesBySpace: {}, pins: [] };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fallback;
  const r = raw as Record<string, unknown>;
  const activeSpace: MoodSpaceId =
    r.activeSpace === 'solo' || r.activeSpace === 'date' || r.activeSpace === 'friends' || r.activeSpace === 'family'
      ? r.activeSpace
      : 'solo';
  const pins: PinnedShortcut[] = [];
  if (Array.isArray(r.pins)) {
    for (const p of r.pins.slice(0, 12)) {
      if (typeof p !== 'object' || p === null) continue;
      const obj = p as Record<string, unknown>;
      if (
        typeof obj.id === 'string' &&
        typeof obj.label === 'string' &&
        typeof obj.target === 'string' &&
        (obj.kind === 'space' || obj.kind === 'collection' || obj.kind === 'person' || obj.kind === 'filter')
      ) {
        pins.push({ id: obj.id.slice(0, 64), label: obj.label.slice(0, 60), kind: obj.kind, target: obj.target.slice(0, 200) });
      }
    }
  }
  return { version: 1, activeSpace, shelvesBySpace: {}, pins };
}

export function loadWorkspace(): WorkspaceSnapshot {
  const raw = safeGet(WORKSPACE_STORAGE_KEY);
  if (!raw) return sanitizeWorkspace(null);
  try {
    return sanitizeWorkspace(JSON.parse(raw));
  } catch {
    return sanitizeWorkspace(null);
  }
}

export function saveWorkspace(snapshot: WorkspaceSnapshot): boolean {
  return safeSet(WORKSPACE_STORAGE_KEY, JSON.stringify(snapshot));
}
