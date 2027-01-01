// src/lib/episode-graph-style.ts
//
// User preference for the /title/tv/:id/episodes season trend graph style.
// Stored under its own versioned key (`cinematch-episode-graph:v1`), strictly
// independent of appearance undo/redo, saved looks, export/import, and resets.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { safeGet, safeSet } from './storage.ts';

export type EpisodeGraphStyle = 'smooth' | 'range' | 'line';

export const EPISODE_GRAPH_KEY = 'cinematch-episode-graph:v1';
export const DEFAULT_EPISODE_GRAPH_STYLE: EpisodeGraphStyle = 'smooth';

export interface EpisodeGraphOption {
  readonly id: EpisodeGraphStyle;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const EPISODE_GRAPH_OPTIONS: readonly EpisodeGraphOption[] = [
  {
    id: 'smooth',
    label: 'Smooth curve',
    shortLabel: 'Smooth',
    description: 'Monotone curve with soft area fill and episode spread whiskers.',
  },
  {
    id: 'range',
    label: 'Season range',
    shortLabel: 'Range',
    description: 'Weakest-to-strongest bar per season with band-colored average dot.',
  },
  {
    id: 'line',
    label: 'Straight line',
    shortLabel: 'Line',
    description: 'Direct season-to-season segments with episode spread whiskers.',
  },
];

const STYLE_SET = new Set<string>(EPISODE_GRAPH_OPTIONS.map((o) => o.id));

export function isEpisodeGraphStyle(value: unknown): value is EpisodeGraphStyle {
  return typeof value === 'string' && STYLE_SET.has(value);
}

let current: EpisodeGraphStyle | null = null;
let persisted = true;
const listeners = new Set<(style: EpisodeGraphStyle) => void>();

function readStored(): EpisodeGraphStyle {
  const raw = safeGet(EPISODE_GRAPH_KEY);
  if (raw === null) return DEFAULT_EPISODE_GRAPH_STYLE;
  const trimmed = raw.trim();
  if (isEpisodeGraphStyle(trimmed)) return trimmed;
  return DEFAULT_EPISODE_GRAPH_STYLE;
}

function notify(style: EpisodeGraphStyle): void {
  for (const fn of listeners) {
    try {
      fn(style);
    } catch {
      // One misbehaving subscriber must not break others.
    }
  }
}

export function getEpisodeGraphStyle(): EpisodeGraphStyle {
  if (current === null) current = readStored();
  return current;
}

/** False when the last write failed (private mode / blocked storage / quota). */
export function isEpisodeGraphStylePersisted(): boolean {
  return persisted;
}

export function setEpisodeGraphStyle(next: EpisodeGraphStyle): boolean {
  if (!isEpisodeGraphStyle(next)) return false;
  const changed = getEpisodeGraphStyle() !== next;
  current = next;
  persisted = safeSet(EPISODE_GRAPH_KEY, next);
  if (changed) notify(next);
  return persisted;
}

/** Returns an unsubscribe function. */
export function subscribeEpisodeGraphStyle(fn: (style: EpisodeGraphStyle) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Test seam: resets in-memory cache and subscribers. */
export function __resetEpisodeGraphStyleForTests(): void {
  current = null;
  persisted = true;
  listeners.clear();
}

// Adopt changes (and localStorage.clear() null-key events) made in another tab immediately.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    const key = (e as { key?: string | null }).key;
    if (key !== EPISODE_GRAPH_KEY && key !== null) return;
    const next = readStored();
    if (current !== null && next === current) return;
    current = next;
    notify(next);
  });
}
