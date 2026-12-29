import { expect, test } from '@playwright/test';
import { buildCandidates, MODELS, validateExplanation, validateSmoke, type ResourceSnapshot } from '../src/lib/ai-policy';

const strong: ResourceSnapshot = { deviceMemoryGb: 8, cores: 8, mobile: false, webgpuAdapter: true, crossOriginIsolated: true };
const keys = (mode: Parameters<typeof buildCandidates>[0], r: ResourceSnapshot) => buildCandidates(mode, r).map((c) => c.key);

test.describe('local AI policy (pure)', () => {
  test('pinned revisions and approximate sizes match the policy', () => {
    expect(MODELS['qwen3-0.6b'].revision).toBe('79346d370dfae34801d26993fda9ae2372900fd0');
    expect(MODELS['lfm2.5-350m'].revision).toBe('7dd4999565b0342c381ba90a3d8fc467d6df19c4');
    expect(MODELS['gemma-3-270m'].revision).toBe('2dbbfdb1b59bd034eb959428c6a7da9dd7ea27f0');
    expect(MODELS['qwen3-0.6b'].webgpu).toEqual({ dtype: 'q4f16', approxMb: 570 });
    expect(MODELS['qwen3-0.6b'].wasm).toEqual({ dtype: 'q8', approxMb: 618 });
    expect(MODELS['lfm2.5-350m'].webgpu.approxMb).toBe(255);
    expect(MODELS['lfm2.5-350m'].wasm.approxMb).toBe(510);
    expect(MODELS['gemma-3-270m'].webgpu.approxMb).toBe(273);
    expect(MODELS['gemma-3-270m'].wasm.approxMb).toBe(545);
  });

  test('lightweight never yields a candidate', () => {
    expect(keys('lightweight', strong)).toEqual([]);
  });

  test('mode priority order', () => {
    expect(keys('best', strong).slice(0, 3)).toEqual(['qwen3-0.6b:webgpu', 'lfm2.5-350m:webgpu', 'gemma-3-270m:webgpu']);
    expect(keys('balanced', strong)[0]).toBe('lfm2.5-350m:webgpu');
    expect(keys('fastest', strong)[0]).toBe('gemma-3-270m:webgpu');
  });

  test('low-resource or unknown-memory devices never attempt Qwen', () => {
    for (const r of [
      { ...strong, deviceMemoryGb: undefined },
      { ...strong, deviceMemoryGb: 4 },
      { ...strong, cores: 2 },
      { ...strong, mobile: true },
    ]) {
      expect(keys('best', r).some((k) => k.startsWith('qwen'))).toBe(false);
      expect(keys('fastest', r).some((k) => k.startsWith('qwen'))).toBe(false);
    }
  });

  test('constrained devices only get the smallest model', () => {
    const phone = { ...strong, mobile: true, webgpuAdapter: false };
    expect(keys('balanced', phone)).toEqual(['gemma-3-270m:wasm']);
  });

  test('explanations: accepts one short sentence, rejects the rest', () => {
    expect(validateExplanation('A tense, well-rated thriller that matches your dark mood.')).not.toBeNull();
    // "No." before a number is an abbreviation, not a sentence end.
    expect(validateExplanation('Ranked No. 1 for tense dark thrillers that fit your mood.')).not.toBeNull();
    expect(validateExplanation('"Mr. Robot is a tense, dark drama that fits your mood."')).toBe('Mr. Robot is a tense, dark drama that fits your mood.');
    for (const bad of [
      '',
      '   ',
      undefined,
      'Great.',
      "Sure! Here is a sentence about it.",
      "I'm sorry, I can't help with that request today.",
      'It is dark. It is also very tense and rewarding.',
      'No. It is tense and dark.',
      'A dark thriller.\nAnd more here.',
      '- a dark tense thriller for you',
      '**Dark** thriller that fits you well',
      Array.from({ length: 21 }, () => 'word').join(' '),
    ]) {
      expect(validateExplanation(bad)).toBeNull();
    }
    expect(validateExplanation(Array.from({ length: 20 }, () => 'word').join(' '))).not.toBeNull();
  });

  test('smoke check needs only short usable text', () => {
    expect(validateSmoke('Ready.')).toBe(true);
    for (const bad of ['', '123', null, 'x'.repeat(201)]) expect(validateSmoke(bad)).toBe(false);
  });
});
