<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { dismissToast, subscribeToast, type ActiveToast } from '../../lib/toast';

  let toast = $state<ActiveToast | null>(null);
  let toastEl = $state<HTMLElement | null>(null);
  let timer: number | null = null;
  let unsub: () => void = () => {};

  function clearTimer() {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  function startTimer(t: ActiveToast | null) {
    clearTimer();
    if (!t) return;
    const id = t.id;
    timer = window.setTimeout(() => {
      timer = null;
      dismissToast(id);
    }, t.duration);
  }

  onMount(() => {
    unsub = subscribeToast((next) => {
      toast = next;
      startTimer(next);
    });
  });

  onDestroy(() => {
    unsub();
    clearTimer();
  });
</script>

<div class="toast-host" role="status" aria-live="polite" aria-atomic="true">
  {#if toast}
    {#key toast.id}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        bind:this={toastEl}
        class="toast"
        onpointerenter={clearTimer}
        onpointerleave={() => {
          if (!toastEl?.contains(document.activeElement)) startTimer(toast);
        }}
        onfocusin={clearTimer}
        onfocusout={() => {
          if (!toastEl?.contains(document.activeElement)) startTimer(toast);
        }}
      >
        <span class="toast-msg">{toast.message}</span>
        {#if toast.action}
          <button
            class="toast-action"
            type="button"
            onclick={() => {
              const run = toast?.action?.run;
              const id = toast?.id;
              run?.();
              dismissToast(id);
            }}
          >
            {toast.action.label}
          </button>
        {/if}
      </div>
    {/key}
  {/if}
</div>
