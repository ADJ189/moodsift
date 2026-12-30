#!/usr/bin/env node
/**
 * scripts/eval-ai-models.mjs — On-device AI policy & explanation eval harness.
 *
 * Usage:
 *   node scripts/eval-ai-models.mjs --mode=dry-run   # offline deterministic policy/output gate (default)
 *   node scripts/eval-ai-models.mjs --mode=live      # prints hardware benchmark checklist / runs optional live eval
 *
 * Zero external npm dependencies; Node 26 native strip-only safe.
 */
import {
  buildMessages,
  MODELS,
  validateExplanation,
  validateSmoke,
} from '../src/lib/ai-policy.ts';

const modeArg = process.argv.find((a) => a.startsWith('--mode=')) ?? '--mode=dry-run';
const mode = modeArg.slice('--mode='.length);

const DRY_RUN_CASES = [
  ['valid single sentence', 2010, 'Inception fits your sci-fi mood with mind-bending thrills and sharp pacing.', true],
  ['valid title with abbreviation (Mr. Robot)', 2015, 'Mr. Robot matches your dark thriller taste with tense hacker drama.', true],
  ['valid title with abbreviation (Dr. Strange)', 2016, 'Dr. Strange blends fantasy adventure with crisp visual invention for you.', true],
  ['reject <think> leakage', 2020, '<think>Consider the genres.</think> This tense thriller matches your mood.', false],
  ['reject hallucinated year', 2010, 'This 2014 sci-fi thriller matches your mood with smart suspense.', false],
  ['reject multi-sentence output', 2019, 'Parasite fits your mood. It has sharp social satire.', false],
  ['reject preamble', 2019, 'Sure, here is a sentence matching your thriller mood.', false],
  ['reject markdown list', 2019, '- Sharp thriller matching your dark mood.', false],
  ['reject refusal', 2019, 'As an AI language model I cannot verify that film.', false],
  ['reject too short', 2019, 'Great pick.', false],
  ['reject too long (>20 words)', 2019, 'This movie is a very strong match because it combines many genres and tones and pacing elements that align closely with every single preference you selected tonight.', false],
];

function runDryRun() {
  const results = [];
  let passed = 0;

  // Verify Qwen3 /no_think soft switch is appended while LFM2.5 stays clean.
  const qwenMsgs = buildMessages({ title: 'Heat', year: 1995, reasons: ['Crime drama', 'Intense pacing'] }, 'thriller', 'qwen3-0.6b');
  const lfmMsgs = buildMessages({ title: 'Heat', year: 1995, reasons: ['Crime drama', 'Intense pacing'] }, 'thriller', 'lfm2.5-350m');
  const qwenOk = qwenMsgs[1]?.content.includes('/no_think') === true;
  const lfmOk = lfmMsgs[1]?.content.includes('/no_think') === false;
  results.push({ name: 'qwen3 /no_think switch', ok: qwenOk });
  results.push({ name: 'lfm2.5 omits /no_think', ok: lfmOk });
  if (qwenOk) passed += 1;
  if (lfmOk) passed += 1;

  const smokeOk = validateSmoke('Ready to help.') && !validateSmoke('');
  results.push({ name: 'smoke validator sanity', ok: smokeOk });
  if (smokeOk) passed += 1;

  for (const [name, year, raw, expectValid] of DRY_RUN_CASES) {
    const out = validateExplanation(raw, { year });
    const ok = expectValid ? out !== null : out === null;
    if (ok) passed += 1;
    results.push({ name, ok, got: out });
  }

  const total = results.length;
  const summary = {
    mode: 'dry-run',
    models: Object.entries(MODELS).map(([family, spec]) => ({
      family,
      revision: spec.revision,
      webgpuMb: spec.webgpu.approxMb,
      wasmMb: spec.wasm.approxMb,
    })),
    passed,
    failed: total - passed,
    total,
    failures: results.filter((r) => !r.ok),
  };

  console.log(JSON.stringify(summary, null, 2));
  process.exit(passed === total ? 0 : 1);
}

function runLiveInfo() {
  const report = {
    mode: 'live',
    status: 'manual-hardware-required',
    note: 'Live WebGPU/WASM benchmarks require real browser hardware + network access to the same-origin /models/ relay. Use Settings -> AI & Performance -> Test on this device to capture a real-device diagnostic report.',
    targets: Object.entries(MODELS).map(([family, spec]) => ({
      family,
      repo: spec.repo,
      revision: spec.revision,
      webgpu: spec.webgpu,
      wasm: spec.wasm,
    })),
    metricsToRecord: [
      'coldStartMs',
      'firstTokenMs',
      'formatPassRate',
      'thinkTagLeakRate',
      'yearHallucinationRate',
      'peakMemoryEstimate',
    ],
    legalCheck: 'Confirm Liquid Open License terms for onnx-community/LFM2.5-350M-ONNX before commercial distribution.',
  };
  console.log(JSON.stringify(report, null, 2));
}

if (mode === 'dry-run') {
  runDryRun();
} else if (mode === 'live') {
  runLiveInfo();
} else {
  console.error(`Unknown --mode=${mode}. Expected --mode=dry-run or --mode=live.`);
  process.exit(2);
}
