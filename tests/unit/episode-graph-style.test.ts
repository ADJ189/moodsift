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

const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function mockStorage(store: Map<string, string>) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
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

afterEach(() => {
  __resetEpisodeGraphStyleForTests();
  if (origDesc) Object.defineProperty(globalThis, 'localStorage', origDesc);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('episode graph style defaults to smooth, validates values, and notifies subscribers', () => {
  const store = new Map<string, string>();
  mockStorage(store);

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
  mockStorage(store);
  assert.equal(getEpisodeGraphStyle(), 'smooth');

  __resetEpisodeGraphStyleForTests();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('SecurityError');
    },
  });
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
