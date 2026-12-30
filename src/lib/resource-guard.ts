// src/lib/resource-guard.ts
//
// Adaptive Resource Guard (adapted from CompressZ's resourceManager.ts).
// Schedules enrichment fetches, cache cleanup, artwork palette extraction, and
// WASM/AI jobs across bounded heavy/light pools with pressure hysteresis.
// Browser hints are estimates, NEVER a measured free-RAM meter (`estimateOnly: true`).
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { resolveBrowserProfile, type BrowserProfile } from './browser-profile.ts';

export type WorkloadClass = 'light' | 'medium' | 'heavy';
export type JobKind = 'tmdb' | 'omdb' | 'artwork' | 'wasm' | 'ai' | 'import' | 'cache';

export interface ResourceSnapshot {
  readonly profileId: string;
  readonly activeHeavy: number;
  readonly activeLight: number;
  readonly queued: number;
  readonly heavyLimit: number;
  readonly lightLimit: number;
  readonly reduced: boolean;
  readonly pressureReason: string | null;
  readonly estimateOnly: true;
}

interface PendingTask {
  kind: JobKind;
  workload: WorkloadClass;
  cost: number;
  signal?: AbortSignal;
  onAbort?: () => void;
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
}

const WORKLOAD_COST: Readonly<Record<WorkloadClass, number>> = {
  light: 1,
  medium: 2,
  heavy: 1,
};

export class ResourceGuard {
  private heavyLimit: number;
  private lightLimit: number;
  private readonly profileId: string;
  private activeHeavy = 0;
  private activeLight = 0;
  private pressureLevel = 0;
  private pressureReason: string | null = null;
  private successStreak = 0;
  private readonly queue: PendingTask[] = [];

  constructor(profile?: BrowserProfile) {
    const resolved = profile ?? resolveBrowserProfile('auto');
    this.profileId = resolved.id;
    this.heavyLimit = Math.max(1, Math.min(2, resolved.compute.wasmMaxThreads >= 4 ? 2 : 1));
    this.lightLimit = Math.max(2, resolved.compute.maxConcurrentFetches);
  }

  snapshot(): ResourceSnapshot {
    const effectiveLight = Math.max(1, this.lightLimit - this.pressureLevel);
    const effectiveHeavy = this.pressureLevel > 0 ? 1 : this.heavyLimit;
    return {
      profileId: this.profileId,
      activeHeavy: this.activeHeavy,
      activeLight: this.activeLight,
      queued: this.queue.length,
      heavyLimit: effectiveHeavy,
      lightLimit: effectiveLight,
      reduced: this.pressureLevel > 0,
      pressureReason: this.pressureReason,
      estimateOnly: true,
    };
  }

  /** Report an allocation/OOM/timeout failure to temporarily throttle concurrency. */
  reportPressure(reason: string): void {
    this.pressureLevel = Math.min(this.lightLimit - 1, this.pressureLevel + 1);
    this.pressureReason = reason.slice(0, 120);
    this.successStreak = 0;
  }

  reportSuccess(): void {
    if (this.pressureLevel <= 0) return;
    this.successStreak += 1;
    if (this.successStreak >= 3) {
      this.pressureLevel = Math.max(0, this.pressureLevel - 1);
      this.successStreak = 0;
      if (this.pressureLevel === 0) this.pressureReason = null;
    }
  }

  acquire(workload: WorkloadClass, kind: JobKind, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Job aborted before start'));
    }
    const cost = WORKLOAD_COST[workload];
    if (this.canRun(workload, cost)) {
      return Promise.resolve(this.start(workload, cost));
    }
    return new Promise<() => void>((resolve, reject) => {
      const task: PendingTask = { kind, workload, cost, signal, resolve, reject };
      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(task);
          if (idx >= 0) {
            this.queue.splice(idx, 1);
            reject(new Error('Job aborted while queued'));
          }
        };
        task.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.queue.push(task);
    });
  }

  async run<T>(
    workload: WorkloadClass,
    kind: JobKind,
    fn: () => Promise<T>,
    opts?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<T> {
    const release = await this.acquire(workload, kind, opts?.signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    let work: Promise<T> | undefined;
    try {
      work = fn();
      if (opts?.timeoutMs && opts.timeoutMs > 0) {
        const result = await Promise.race([
          work,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              reject(new Error(`${kind} job timed out`));
            }, opts.timeoutMs);
          }),
        ]);
        this.reportSuccess();
        return result;
      }
      const result = await work;
      this.reportSuccess();
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/memory|oom|alloc|timeout|quota/i.test(msg)) {
        this.reportPressure(msg);
      }
      if (timedOut && work) {
        // Keep the slot occupied until the underlying work actually settles.
        void work.then(() => release(), () => release());
      } else if (timedOut) {
        release();
      }
      throw err;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (!timedOut) release();
    }
  }

  private canRun(workload: WorkloadClass, cost: number): boolean {
    if (workload === 'heavy') {
      const limit = this.pressureLevel > 0 ? 1 : this.heavyLimit;
      return this.activeHeavy < limit;
    }
    const limit = Math.max(1, this.lightLimit - this.pressureLevel);
    return this.activeLight + cost <= limit || this.activeLight === 0;
  }

  private start(workload: WorkloadClass, cost: number): () => void {
    if (workload === 'heavy') this.activeHeavy += 1;
    else this.activeLight += cost;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (workload === 'heavy') this.activeHeavy = Math.max(0, this.activeHeavy - 1);
      else this.activeLight = Math.max(0, this.activeLight - cost);
      this.drain();
    };
  }

  private drain(): void {
    for (let i = 0; i < this.queue.length; ) {
      const task = this.queue[i]!;
      if (task.signal?.aborted) {
        if (task.onAbort) task.signal.removeEventListener('abort', task.onAbort);
        this.queue.splice(i, 1);
        task.reject(new Error('Job aborted while queued'));
        continue;
      }
      if (this.canRun(task.workload, task.cost)) {
        if (task.signal && task.onAbort) task.signal.removeEventListener('abort', task.onAbort);
        this.queue.splice(i, 1);
        task.resolve(this.start(task.workload, task.cost));
        continue;
      }
      i += 1;
    }
  }
}

export const defaultResourceGuard = new ResourceGuard();
