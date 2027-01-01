// Unit tests for episode graph style preference persistence, validation,
// subscriber notifications, cross-tab storage sync, and appearance isolation.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  __resetEpisodeGraphStyleForTests,
  DEFAULT_EPISODE_GRAPH_STYLE,
  EPISODE_GRAPH_KEY,
  EPISODE_GRAPH_OPTIONS,
  getEpisodeGraphStyle,
  isEpisodeGraphStyle,
  isEpisodeGraphStylePersisted,
  setEpisodeGraphStyle,
  subscribeEpisodeGraphStyle,
  type EpisodeGraphStyle,
} from '../../src/lib/episode-graph-style.ts';
import { keysForResetScope, searchSettings } from '../../src/lib/settings-schema.ts';
import {
  mockLocalStorage,
  mockThrowingLocalStorage,
  restoreLocalStorage,
} from './storage-mock-helper.ts';

afterEach(() => {
  __resetEpisodeGraphStyleForTests();
  restoreLocalStorage();
});

test('episode graph style defaults to smooth, validates values, and notifies subscribers', () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);

  assert.equal(DEFAULT_EPISODE_GRAPH_STYLE, 'smooth');
  assert.deepEqual(
    EPISODE_GRAPH_OPTIONS.map((o) => o.id),
    ['smooth', 'range', 'line'],
  );
  assert.equal(getEpisodeGraphStyle(), 'smooth');

  const seen: EpisodeGraphStyle[] = [];
  const unsub = subscribeEpisodeGraphStyle((s) => seen.push(s));

  assert.equal(setEpisodeGraphStyle('range'), true);
  assert.equal(store.get(EPISODE_GRAPH_KEY), 'range');
  assert.equal(getEpisodeGraphStyle(), 'range');
  assert.deepEqual(seen, ['range']);

  // Duplicate set does not emit extra notification
  assert.equal(setEpisodeGraphStyle('range'), true);
  assert.deepEqual(seen, ['range']);

  assert.equal(setEpisodeGraphStyle('line'), true);
  assert.deepEqual(seen, ['range', 'line']);

  // Invalid values rejected
  assert.equal(isEpisodeGraphStyle('spline'), false);
  assert.equal(setEpisodeGraphStyle('spline' as EpisodeGraphStyle), false);
  assert.equal(getEpisodeGraphStyle(), 'line');

  unsub();
  setEpisodeGraphStyle('smooth');
  assert.deepEqual(seen, ['range', 'line']);
});

test('corrupt or throwing storage falls back cleanly to smooth and keeps session state', () => {
  const store = new Map<string, string>([[EPISODE_GRAPH_KEY, '{"bad":true}']]);
  mockLocalStorage(store);
  assert.equal(getEpisodeGraphStyle(), 'smooth');

  __resetEpisodeGraphStyleForTests();
  mockThrowingLocalStorage('SecurityError');
  assert.equal(getEpisodeGraphStyle(), 'smooth');
  assert.equal(setEpisodeGraphStyle('range'), false);
  assert.equal(isEpisodeGraphStylePersisted(), false);
  assert.equal(getEpisodeGraphStyle(), 'range', 'session state still updates when storage throws');
});

test('appearance reset scope does not touch cinematch-episode-graph:v1', () => {
  const appearanceResetKeys = keysForResetScope('appearance');
  assert.equal(appearanceResetKeys.includes(EPISODE_GRAPH_KEY), false);
  const hits = searchSettings('graph');
  assert.ok(hits.some((s) => s.id === 'appearance.episodeGraph'));
  assert.ok(searchSettings('curve').some((s) => s.id === 'appearance.episodeGraph'));
  assert.ok(searchSettings('range').some((s) => s.id === 'appearance.episodeGraph'));
  assert.ok(searchSettings('line').some((s) => s.id === 'appearance.episodeGraph'));
});

test('cross-tab storage listener resets to smooth on null-key clear event and updates on matching key', async () => {
  const handlers: Array<(e: { key: string | null }) => void> = [];
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (type: string, fn: (e: { key: string | null }) => void) => {
        if (type === 'storage') handlers.push(fn);
      },
    },
  });

  try {
    const store = new Map<string, string>();
    mockLocalStorage(store);
    const mod = await import(`../../src/lib/episode-graph-style.ts?cb=${Date.now()}`);
    assert.equal(handlers.length, 1);
    const seen: string[] = [];
    const unsub = mod.subscribeEpisodeGraphStyle((s: string) => seen.push(s));

    store.set(EPISODE_GRAPH_KEY, 'line');
    handlers[0]!({ key: EPISODE_GRAPH_KEY });
    assert.equal(mod.getEpisodeGraphStyle(), 'line');

    store.clear();
    handlers[0]!({ key: null });
    assert.equal(mod.getEpisodeGraphStyle(), 'smooth');
    assert.deepEqual(seen, ['line', 'smooth']);

    unsub();
  } finally {
    if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
    else delete (globalThis as { window?: unknown }).window;
  }
});
