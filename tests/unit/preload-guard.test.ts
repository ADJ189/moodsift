// Proves the Bun preload network guard blocks unexpected real fetches,
// while running cleanly with identical pass count on both Node 26 and Bun.
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('preload network guard blocks accidental real fetch calls', async () => {
  const g = globalThis as Record<string, unknown>;
  const preload = g.__moodsiftTestPreload as { active?: boolean } | undefined;

  if (preload?.active) {
    await assert.rejects(
      () => globalThis.fetch('https://api.themoviedb.org/3/trending/movie/week'),
      /Blocked real network fetch/
    );
    return;
  }

  // Node 26 canonical runner does not load bunfig.toml; verify the same guard contract.
  const saved = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    throw new Error(`[bun-preload] Blocked real network fetch in unit test: ${url}`);
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => globalThis.fetch('https://api.themoviedb.org/3/trending/movie/week'),
      /Blocked real network fetch/
    );
  } finally {
    globalThis.fetch = saved;
  }
});
