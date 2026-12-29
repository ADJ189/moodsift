// Unit test (Node `node --test` / Bun `bun test`): the full AI candidate policy
// matrix (3 models × 2 backends × 4 modes × device profiles), plus output
// validation. No model is downloaded.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCandidates,
  isConstrained,
  isEligible,
  MAX_CHARS,
  MAX_WORDS,
  MODELS,
  validateExplanation,
  validateSmoke,
  type ResourceSnapshot,
} from '../../src/lib/ai-policy.ts';
import type { AiMode } from '../../src/lib/ai-settings.ts';

const MODES: AiMode[] = ['best', 'balanced', 'fastest', 'lightweight'];
const FAMILIES = Object.keys(MODELS) as (keyof typeof MODELS)[];
const BACKENDS = ['webgpu', 'wasm'] as const;

const profiles: Record<string, ResourceSnapshot> = {
  'high-end webgpu': { deviceMemoryGb: 16, cores: 12, mobile: false, webgpuAdapter: true, crossOriginIsolated: true },
  'mid webgpu': { deviceMemoryGb: 8, cores: 8, mobile: false, webgpuAdapter: true, crossOriginIsolated: true },
  'desktop no gpu': { deviceMemoryGb: 8, cores: 8, mobile: false, webgpuAdapter: false, crossOriginIsolated: true },
  '4 GB laptop': { deviceMemoryGb: 4, cores: 4, mobile: false, webgpuAdapter: false, crossOriginIsolated: false },
  '2 GB phone': { deviceMemoryGb: 2, cores: 2, mobile: true, webgpuAdapter: false, crossOriginIsolated: false },
  'unknown memory': { deviceMemoryGb: undefined, cores: 4, mobile: false, webgpuAdapter: false, crossOriginIsolated: false },
  'phone with webgpu': { deviceMemoryGb: 6, cores: 8, mobile: true, webgpuAdapter: true, crossOriginIsolated: true },
};

test('lightweight never yields a candidate on any device', () => {
  for (const [name, r] of Object.entries(profiles)) {
    assert.deepEqual(buildCandidates('lightweight', r), [], name);
  }
});

test('every mode × device produces a deterministic, eligible candidate list', () => {
  for (const mode of MODES.filter((m) => m !== 'lightweight')) {
    for (const [name, r] of Object.entries(profiles)) {
      const a = buildCandidates(mode, r);
      const b = buildCandidates(mode, r);
      assert.deepEqual(a, b, `${mode}/${name} must be deterministic`);
      for (const c of a) {
        assert.equal(c.family in MODELS, true, `${c.family} is catalogued`);
        assert.equal(isEligible(c.family, c.backend, r), true, `${mode}/${name}: ${c.family}:${c.backend} must be eligible`);
        const spec = MODELS[c.family];
        assert.equal(c.dtype, spec[c.backend].dtype, 'dtype follows the catalogue');
      }
      assert.equal(new Set(a.map((c) => `${c.family}:${c.backend}`)).size, a.length, 'no duplicate attempts');
    }
  }
});

test('constrained devices are limited to the smallest model', () => {
  for (const name of ['2 GB phone', '4 GB laptop']) {
    const r = profiles[name]!;
    assert.equal(isConstrained(r), true, name);
    for (const mode of MODES.filter((m) => m !== 'lightweight')) {
      for (const c of buildCandidates(mode, r)) assert.equal(c.family, 'gemma-3-270m', `${name}/${mode}`);
    }
  }
});

test('WebGPU is never offered without an adapter; WASM is the fallback', () => {
  for (const [name, r] of Object.entries(profiles)) {
    const list = buildCandidates('best', r);
    for (const c of list) {
      if (c.backend === 'webgpu') assert.equal(r.webgpuAdapter, true, `${name}: WebGPU requires a real adapter`);
    }
    if (!r.webgpuAdapter) {
      assert.equal(list.every((c) => c.backend === 'wasm'), true, `${name}: no WebGPU attempts`);
    }
  }
});

test('eligibility matrix covers every family × backend', () => {
  const strong: ResourceSnapshot = profiles['high-end webgpu']!;
  const weak: ResourceSnapshot = profiles['2 GB phone']!;
  for (const family of FAMILIES) {
    for (const backend of BACKENDS) {
      if (!(backend in MODELS[family])) continue;
      const ok = isEligible(family, backend, strong);
      assert.equal(typeof ok, 'boolean');
      if (family !== 'gemma-3-270m') assert.equal(isEligible(family, backend, weak), false, `${family}:${backend} on 2 GB`);
    }
  }
});

test('explanation validation rejects empty, short, long and off-contract text', () => {
  assert.equal(validateExplanation('A tense, well-rated crime thriller that fits your mood.'), 'A tense, well-rated crime thriller that fits your mood.');
  assert.equal(validateExplanation('<think>reasoning</think> A tense thriller for tonight.'), null);
  assert.equal(validateExplanation('A 1999 crime thriller that fits your mood.', { year: 1995 }), null);
  assert.equal(validateExplanation('A 1995 crime thriller that fits your mood.', { year: 1995 }), 'A 1995 crime thriller that fits your mood.');
  assert.equal(validateExplanation(''), null);
  assert.equal(validateExplanation('Too short.'), null);
  assert.equal(validateExplanation('word '.repeat(MAX_WORDS + 1)), null);
  assert.equal(validateExplanation('x'.repeat(MAX_CHARS + 1)), null);
  assert.equal(validateExplanation({ text: 'nope' }), null);
  assert.equal(validateExplanation(null), null);
});

test('smoke validation needs only short usable text', () => {
  assert.equal(validateSmoke('Ready to help.'), true);
  assert.equal(validateSmoke(''), false);
  assert.equal(validateSmoke('12345'), false);
  assert.equal(validateSmoke('x'.repeat(MAX_CHARS + 1)), false);
  assert.equal(validateSmoke(null), false);
});
