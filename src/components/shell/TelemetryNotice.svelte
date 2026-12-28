<script lang="ts">
  // Small, non-blocking toast-style notification (never a full-width banner).
  // Appears once when Sentry is active outside localhost so users can keep
  // anonymous crash reporting ON (recommended) or turn it off live.
  import { disableTelemetry, isSentryConfigured, isTelemetryEnabled } from '../../lib/sentry';
  import { isLocalPreviewHostname } from '../../lib/sentry-privacy';
  import { safeGet, safeSet } from '../../lib/storage';

  const NOTICE_KEY = 'cinematch-telemetry-notice:v1';

  let visible = $state(false);

  $effect(() => {
    if (typeof window === 'undefined') return;
    if (safeGet(NOTICE_KEY) === 'dismissed') return;
    const isLocal =
      import.meta.env.VITE_SENTRY_ENABLE_LOCAL !== 'true' &&
      isLocalPreviewHostname(window.location.hostname);
    if (isSentryConfigured() && !isLocal && isTelemetryEnabled()) {
      visible = true;
    }
  });

  function keepOn() {
    safeSet(NOTICE_KEY, 'dismissed');
    visible = false;
  }

  function turnOff() {
    disableTelemetry();
    safeSet(NOTICE_KEY, 'dismissed');
    visible = false;
  }
</script>

{#if visible}
  <aside class="telemetry-toast" role="status" aria-live="polite" aria-label="Anonymous crash diagnostics notice">
    <p class="telemetry-toast-text">
      Anonymous issue reporting is <strong>ON</strong> (recommended) to help catch crashes. No ratings, watchlist, or Replay are sent.
    </p>
    <div class="telemetry-toast-actions">
      <button type="button" class="btn btn-primary telemetry-toast-btn" onclick={keepOn}>Keep on</button>
      <button type="button" class="btn btn-ghost telemetry-toast-btn" onclick={turnOff}>Turn off</button>
    </div>
  </aside>
{/if}
