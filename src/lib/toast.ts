// src/lib/toast.ts — one small, polite toast state queue for brief
// confirmations (watchlist add/remove, appearance saved/undo). Rendered by
// ToastHost.svelte.

export interface ToastOptions {
  /** Optional action button, e.g. Undo. */
  action?: { label: string; run: () => void };
  /** ms before auto-dismiss (default 3200; actions get 8000). */
  duration?: number;
}

export interface ActiveToast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  duration: number;
}

type Listener = (toast: ActiveToast | null) => void;

let current: ActiveToast | null = null;
let nextId = 0;
const listeners = new Set<Listener>();

function emit(): void {
  for (const l of listeners) l(current);
}

export function subscribeToast(listener: Listener): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

export function dismissToast(id?: number): void {
  if (!current) return;
  if (id !== undefined && current.id !== id) return;
  current = null;
  emit();
}

export function showToast(message: string, opts: ToastOptions = {}): void {
  current = {
    id: ++nextId,
    message,
    action: opts.action,
    duration: opts.duration ?? (opts.action ? 8000 : 3200),
  };
  emit();
}
