<script lang="ts">
  import { onDestroy, onMount, tick as svelteTick } from 'svelte';
  import { browserFamily, buildReport, modeLabel, outcomeLabel, type DiagnosticResult } from '../../lib/ai-diagnostics';
  import { getAiMode, setAiMode } from '../../lib/ai-settings';
  import { APP_VERSION } from '../../lib/app-version';
  import { cancelDiagnostics, getLastDiagnostic, getLlmStageText, isDiagnosing, runDiagnostics, subscribeLlm } from '../../lib/llm';
  import { showToast } from '../../lib/toast';

  const INTEGRITY_LABEL = {
    verified: 'Verified',
    'not-verified': 'Not yet verified',
    failed: 'Verification failed',
  } as const;

  let withQuality = $state(false);
  let dismissedFor = $state<DiagnosticResult | null>(null);
  let tick = $state(0);

  let testBtnEl = $state<HTMLButtonElement | null>(null);
  let cancelBtnEl = $state<HTMLButtonElement | null>(null);
  let unsub: () => void = () => {};

  const testing = $derived.by(() => {
    void tick;
    return isDiagnosing();
  });
  const result = $derived.by(() => {
    void tick;
    return getLastDiagnostic();
  });
  const aiMode = $derived.by(() => {
    void tick;
    return getAiMode();
  });
  const stageText = $derived.by(() => {
    void tick;
    return testing ? getLlmStageText() || 'Preparing…' : '';
  });
  const statusLabel = $derived(testing ? 'Testing…' : result ? outcomeLabel(result.outcome) : 'Not tested');
  const statusState = $derived(testing ? 'testing' : result ? result.outcome : 'idle');

  function syncFocus(wasTesting: boolean, nowTesting: boolean) {
    if (wasTesting === nowTesting) return;
    const hadActionFocus =
      document.activeElement === testBtnEl || document.activeElement === cancelBtnEl;
    if (!hadActionFocus) return;
    void svelteTick().then(() => {
      (nowTesting ? cancelBtnEl : testBtnEl)?.focus({ preventScroll: true });
    });
  }

  onMount(() => {
    let prevTesting = isDiagnosing();
    unsub = subscribeLlm(() => {
      const nowTesting = isDiagnosing();
      tick += 1;
      syncFocus(prevTesting, nowTesting);
      prevTesting = nowTesting;
    });
  });

  onDestroy(() => {
    unsub();
  });

  async function start() {
    dismissedFor = null;
    const prevTesting = isDiagnosing();
    const done = runDiagnostics({ quality: withQuality });
    syncFocus(prevTesting, isDiagnosing());
    tick += 1;
    await done;
    syncFocus(true, isDiagnosing());
    tick += 1;
  }

  async function copyReport() {
    const r = getLastDiagnostic();
    if (!r) return;
    const text = buildReport(r, { browser: browserFamily(navigator.userAgent), appVersion: APP_VERSION });
    try {
      await navigator.clipboard.writeText(text);
      showToast('Diagnostic report copied.');
    } catch {
      showToast('Could not copy automatically — your browser blocked clipboard access.');
    }
  }
</script>

<div class="setting ai-diag" data-ai-diag-card="">
  <div class="setting-label">Test on this device</div>
  <details class="ap-advanced ai-diag-about">
    <summary>What this test checks</summary>
    <p class="setting-hint">
      Local AI runs in this browser on your device. The first run may download model files from the configured model/CDN hosts and can take longer. “Test on this device” checks runtime access, model integrity, startup, and a short real inference. If a model is unsuitable, Moodsift can try a smaller eligible local model. If local AI is unavailable, the original rule-based reasons remain. Moodsift does not silently send quiz answers or search data to a cloud AI service.
    </p>
  </details>

  <label class="ai-diag-check" for="ai-diag-quality" hidden={aiMode === 'lightweight'}>
    <input
      id="ai-diag-quality"
      type="checkbox"
      bind:checked={withQuality}
      disabled={testing}
    />
    Also run a short format check (a few extra seconds; not a factuality test)
  </label>

  <div class="ai-diag-actions">
    <button
      bind:this={testBtnEl}
      class="btn btn-primary"
      type="button"
      data-ai-diag="test"
      disabled={testing}
      hidden={testing}
      onclick={() => void start()}
    >
      {result && result.outcome !== 'disabled' ? 'Retry test' : 'Test on this device'}
    </button>
    <button
      bind:this={cancelBtnEl}
      class="btn btn-ghost"
      type="button"
      data-ai-diag="cancel"
      hidden={!testing}
      onclick={() => cancelDiagnostics()}
    >
      Cancel
    </button>
    <button
      class="btn btn-ghost"
      type="button"
      data-ai-diag="copy"
      hidden={testing || !result || result.outcome === 'disabled'}
      onclick={() => void copyReport()}
    >
      Copy diagnostic report
    </button>
  </div>

  <p class="ai-diag-status" role="status" aria-live="polite" data-state={statusState}>
    Status: {statusLabel}
  </p>
  <p class="setting-hint ai-diag-stage" hidden={!testing}>{stageText}</p>

  {#if !testing && result}
    {#if result.outcome === 'disabled'}
      <p class="ai-diag-problem">{result.summary}</p>
    {:else}
      <dl class="ai-diag-facts">
        {#if result.model}
          <dt>Model</dt>
          <dd>{result.model.label} (about {result.model.approxMb} MB of weights)</dd>
          <dt>Backend</dt>
          <dd>{result.model.backend === 'webgpu' ? 'WebGPU' : 'WASM / CPU'}</dd>
          <dt>Precision</dt>
          <dd>{result.model.dtype}</dd>
          <dt>Revision</dt>
          <dd>{result.model.revision.slice(0, 12)}</dd>
        {/if}
        {#if result.integrity}
          <dt>Integrity</dt>
          <dd>{INTEGRITY_LABEL[result.integrity.state]} — {result.integrity.detail}</dd>
        {/if}
        {#if typeof result.startupMs === 'number'}
          <dt>Start-up</dt>
          <dd>{(result.startupMs / 1000).toFixed(1)} s</dd>
        {/if}
        {#if result.quality}
          <dt>Format check</dt>
          <dd>{result.quality.passed} of {result.quality.total} passed</dd>
        {/if}
      </dl>

      {#if result.outcome === 'failed' || result.outcome === 'passed-fallback'}
        <p class="ai-diag-problem">{result.summary}</p>
      {/if}

      {#if result.recommendation && dismissedFor !== result}
        <p class="ai-diag-advice">{result.recommendation.message}</p>
        <div class="ai-diag-actions">
          <button
            class="btn btn-primary"
            type="button"
            data-ai-diag="use"
            onclick={() => {
              const rec = result.recommendation;
              if (!rec) return;
              setAiMode(rec.mode);
              showToast(`AI engine set to ${modeLabel(rec.mode)}.`);
            }}
          >
            Use recommended mode
          </button>
          <button
            class="btn btn-ghost"
            type="button"
            data-ai-diag="keep"
            onclick={() => {
              dismissedFor = result;
            }}
          >
            Keep current setting
          </button>
        </div>
      {:else if result.outcome === 'failed'}
        <p class="ai-diag-advice">
          Your recommendations are unaffected — the rule-based reasons stay visible.
        </p>
      {/if}
    {/if}
  {/if}
</div>
