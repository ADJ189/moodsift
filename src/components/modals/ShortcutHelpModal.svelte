<script lang="ts">
  import { trapFocus } from '../../lib/a11y';
  import { ICON } from '../../lib/icons';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';

  const SHORTCUTS: [string, string][] = [
    ['Ctrl / \u2318 + K', 'Open the command menu'],
    ['Ctrl / \u2318 + B', 'Collapse or expand the sidebar'],
    ['/', 'Open the command menu (when not typing)'],
    ['?', 'Show this list'],
    ['Esc', 'Close a dialog, menu or the command menu'],
    ['\u2191 \u2193 Enter', 'Move through and choose command-menu results'],
    ['Tab / Shift + Tab', 'Move between controls (dialogs keep focus inside)'],
  ];

  let dialogEl = $state<HTMLElement | null>(null);
  let closeBtnEl = $state<HTMLButtonElement | null>(null);

  function close() {
    uiState.closeShortcutHelp();
  }

  $effect(() => {
    if (!dialogEl || !closeBtnEl) return;
    const release = trapFocus(dialogEl, { initialFocus: closeBtnEl, onEscape: close });
    return () => release();
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="modal-overlay help-overlay"
  onmousedown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div
    bind:this={dialogEl}
    class="help-dialog modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="help-title"
  >
    <button
      bind:this={closeBtnEl}
      class="modal-close"
      type="button"
      aria-label="Close keyboard shortcuts"
      onclick={close}
    >
      <Icon svg={ICON.close} size={18} />
    </button>
    <h2 id="help-title">Keyboard shortcuts</h2>
    <dl class="help-list">
      {#each SHORTCUTS as [k, d] (k)}
        <dt><kbd class="kbd">{k}</kbd></dt>
        <dd>{d}</dd>
      {/each}
    </dl>
  </div>
</div>
