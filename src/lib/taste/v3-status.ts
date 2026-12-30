// src/lib/taste/v3-status.ts
//
// Shared in-memory runtime status & latest comparison snapshot for Taste v1/v2/v3.
// Zero Svelte imports, zero localStorage writes of user titles/overviews, Node 26 safe.

import type { ShadowComparison } from './shadow.ts';
import type { V3ShadowSummary } from './v3-client.ts';

export type V3RuntimeState = 'idle' | 'downloading' | 'embedding' | 'ready' | 'fallback' | 'disabled';
export type V3BackendKind = 'webgpu' | 'wasm' | null;
export type V3FallbackReason =
  | null
  | 'lightweight'
  | 'insufficient-ratings'
  | 'model-unavailable'
  | 'integrity-failed'
  | 'timeout'
  | 'worker-error';

export interface TasteDiagnosticsSnapshot {
  state: V3RuntimeState;
  backend: V3BackendKind;
  shaderF16: boolean;
  fallbackReason: V3FallbackReason;
  lastSummary: V3ShadowSummary | null;
  lastComparison: Omit<ShadowComparison, 'v1Items' | 'v2Items'> | null;
  updatedAt: number | null;
}

let snapshot: TasteDiagnosticsSnapshot = {
  state: 'idle',
  backend: null,
  shaderF16: false,
  fallbackReason: null,
  lastSummary: null,
  lastComparison: null,
  updatedAt: null,
};

const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Never break sibling subscribers
    }
  }
}

export function getTasteDiagnostics(): TasteDiagnosticsSnapshot {
  return snapshot;
}

export function updateTasteDiagnostics(patch: Partial<TasteDiagnosticsSnapshot>): void {
  snapshot = { ...snapshot, ...patch, updatedAt: Date.now() };
  notify();
}

export function resetTasteDiagnostics(): void {
  snapshot = {
    state: 'idle',
    backend: null,
    shaderF16: false,
    fallbackReason: null,
    lastSummary: null,
    lastComparison: null,
    updatedAt: null,
  };
  notify();
}

export function subscribeTasteDiagnostics(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
