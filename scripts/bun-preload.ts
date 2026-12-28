/**
 * scripts/bun-preload.ts — Deterministic preload for Bun local unit tests
 * (pattern adapted from CompressZ's scripts/bun-preload.ts).
 *
 * Kept under `scripts/` so `tsc --noEmit`, `svelte-check`, and `oxlint`
 * remain completely free of Bun-only types. Node 26 runs the exact same
 * `tests/unit/*.test.ts` files canonically in CI.
 */

// 1. Deterministic env defaults (never leak live DSN or API keys into tests).
if (typeof process !== 'undefined' && process.env) {
  process.env.VITE_SENTRY_DSN = '';
  process.env.VITE_TMDB_KEY ??= 'test-fixture-key';
  process.env.VITE_TMDB_TOKEN ??= '';
}

// 2. Fail-fast network guard: blocks accidental real fetches in unit tests.
// Tests injecting a mock `fetchImpl` or explicitly stubbing `globalThis.fetch`
// continue to work seamlessly.
const originalFetch = globalThis.fetch;
const blockedFetch: typeof fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`[bun-preload] Blocked real network fetch in unit test: ${url}`);
}) as typeof fetch;

globalThis.fetch = blockedFetch;

// 3. Minimal browser-API stubs only when absent (never clobber real globals).
const g = globalThis as Record<string, unknown>;

if (typeof g.localStorage === 'undefined') {
  const store = new Map<string, string>();
  g.localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(String(key)) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(String(key));
    },
    setItem: (key: string, value: string) => {
      store.set(String(key), String(value));
    },
  };
}

if (typeof g.matchMedia === 'undefined') {
  g.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}

if (typeof g.IntersectionObserver === 'undefined') {
  g.IntersectionObserver = class IntersectionObserverStub {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly thresholds = [0];
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): never[] {
      return [];
    }
  };
}

if (typeof g.ResizeObserver === 'undefined') {
  g.ResizeObserver = class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

g.__moodsiftTestPreload = {
  active: true,
  originalFetch,
  blockedFetch,
};
