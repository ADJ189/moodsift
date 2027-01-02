// Shared localStorage mock helper for unit tests.
// Node 26 strip-only safe; zero external dependencies.

const ORIG_DESC = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

export function mockLocalStorage(store: Map<string, string>, onSet?: (key: string, value: string) => void): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        onSet?.(k, v);
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

export function mockThrowingLocalStorage(message = 'blocked'): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error(message);
    },
  });
}

export function restoreLocalStorage(): void {
  if (ORIG_DESC) Object.defineProperty(globalThis, 'localStorage', ORIG_DESC);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
}
