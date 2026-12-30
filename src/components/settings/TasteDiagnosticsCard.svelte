<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { probeRuntimeHealth, type RuntimeHealth } from '../../lib/health';
  import { clearEmbeddingCache } from '../../lib/taste/embedding-cache';
  import { formatShadowReportJson } from '../../lib/taste/v3-client';
  import { getTasteDiagnostics, subscribeTasteDiagnostics, type TasteDiagnosticsSnapshot } from '../../lib/taste/v3-status';
  import { showToast } from '../../lib/toast';
  import { profileState } from '../../state/profile.svelte';
  import WatchedLoggerModal from '../modals/WatchedLoggerModal.svelte';

  let diag = $state<TasteDiagnosticsSnapshot>(getTasteDiagnostics());
  let health = $state<RuntimeHealth | null>(null);
  let loggerOpen = $state(false);
  let loggerOpener = $state<HTMLButtonElement | null>(null);
  let unsub: () => void = () => {};

  onMount(() => {
    unsub = subscribeTasteDiagnostics(() => {
      diag = getTasteDiagnostics();
    });
    void probeRuntimeHealth().then((h) => {
      health = h;
    });
  });

  onDestroy(() => {
    unsub();
  });

  const watchedCount = $derived(profileState.watchedKeys.size);
  const ratedCount = $derived(profileState.profile.history.length);
  const richCount = $derived(
    profileState.profile.history.filter((h) => (h.overview && h.overview.length > 0) || (h.keywords && h.keywords.length > 0)).length
  );

  const fmt = (n: number | undefined | null, digits = 3) =>
    typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—';

  const backendLabel = $derived.by(() => {
    if (!diag.backend) return diag.state === 'disabled' ? 'Disabled (Lightweight)' : 'Not loaded yet';
    if (diag.backend === 'webgpu') return diag.shaderF16 ? 'WebGPU (shader-f16)' : 'WebGPU';
    return 'WASM (CPU fallback)';
  });

  function exportReport() {
    if (!diag.lastSummary) {
      showToast('Run Results with at least 4 rated titles first to generate diagnostics.');
      return;
    }
    const blob = new Blob([formatShadowReportJson(diag.lastSummary)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moodsift-taste-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function clearCache() {
    const ok = await clearEmbeddingCache();
    showToast(ok ? 'Cleared cached Taste v3 embeddings.' : 'Could not clear cached Taste v3 embeddings.');
  }
</script>

<div class="ap-section" data-taste-diagnostics="">
  <div class="setting">
    <div class="setting-label">Taste Engines (v1 / v2 / v3)</div>
    <p class="setting-hint">
      Taste v3 runs local semantic embeddings (bge-small-en-v1.5, ~34 MB, MIT) on WebGPU with WASM fallback in Balanced/Best AI modes. Lightweight mode downloads nothing. All math executes on-device via Rust/WASM ABI v5.
    </p>
    <div class="ai-diag-actions">
      <button
        bind:this={loggerOpener}
        class="btn btn-primary"
        type="button"
        data-tm="open-logger"
        onclick={() => (loggerOpen = true)}
      >
        Log watched &amp; rated titles
      </button>
      <button class="btn btn-ghost" type="button" data-tm="export-diag" onclick={exportReport}>
        Export diagnostics JSON
      </button>
      <button class="btn btn-ghost" type="button" data-tm="clear-embeddings" onclick={() => void clearCache()}>
        Clear embedding cache
      </button>
    </div>

    <dl class="ai-diag-facts">
      <dt>Proxy keys (TMDB / OMDb)</dt>
      <dd>
        {#if !health}
          Checking…
        {:else if !health.ok}
          Health endpoint unreachable
        {:else}
          TMDB {health.tmdbConfigured ? 'connected' : 'missing key'} / OMDb {health.omdbConfigured ? 'connected' : 'not set (optional)'}
        {/if}
      </dd>
      <dt>Watched / Rated</dt>
      <dd>{watchedCount} watched, {ratedCount} rated ({richCount} with overview/keywords)</dd>
      <dt>Runtime backend</dt>
      <dd>{backendLabel}</dd>
      <dt>Status</dt>
      <dd>{diag.state}{diag.fallbackReason ? ` (${diag.fallbackReason})` : ''}</dd>
      {#if diag.lastSummary}
        <dt>Profile coverage</dt>
        <dd>{diag.lastSummary.profileMatchedRatings} / {diag.lastSummary.profileTotalRatings} matched ({diag.lastSummary.profileEmbeddedCount} embedded)</dd>
        <dt>Adaptive v3 weight</dt>
        <dd>{diag.lastSummary.adaptiveWeight.toFixed(2)} ({diag.lastSummary.normalization})</dd>
        <dt>Holdout NDCG@10 (v1 / v2 / v3)</dt>
        <dd>{fmt(diag.lastSummary.v1Holdout.ndcgAtK)} / {fmt(diag.lastSummary.v2Holdout.ndcgAtK)} / {fmt(diag.lastSummary.v3Holdout.ndcgAtK)}</dd>
        <dt>Precision@10 (v1 / v2 / v3)</dt>
        <dd>{fmt(diag.lastSummary.v1Holdout.precisionAtK)} / {fmt(diag.lastSummary.v2Holdout.precisionAtK)} / {fmt(diag.lastSummary.v3Holdout.precisionAtK)}</dd>
        <dt>MAE stars (v1 / v2 / v3)</dt>
        <dd>{fmt(diag.lastSummary.v1Holdout.mae)} / {fmt(diag.lastSummary.v2Holdout.mae)} / {fmt(diag.lastSummary.v3Holdout.mae)}</dd>
        <dt>Diversity (ILD)</dt>
        <dd>{fmt(diag.lastSummary.ild)}</dd>
        <dt>Embedding cache</dt>
        <dd>{diag.lastSummary.cachedCount} hit, {diag.lastSummary.computedCount} computed (rev {diag.lastSummary.modelRevision.slice(0, 8)})</dd>
      {:else if diag.lastComparison}
        <dt>Profile coverage (v1/v2)</dt>
        <dd>{diag.lastComparison.profileCoverage.matchedRatings} / {diag.lastComparison.profileCoverage.totalRatings} matched</dd>
        <dt>Holdout NDCG@10 (v1 / v2)</dt>
        <dd>{fmt(diag.lastComparison.v1Holdout.ndcgAtK)} / {fmt(diag.lastComparison.v2Holdout.ndcgAtK)}</dd>
      {/if}
    </dl>
  </div>
</div>

{#if loggerOpen}
  <WatchedLoggerModal opener={loggerOpener} onClose={() => (loggerOpen = false)} />
{/if}
