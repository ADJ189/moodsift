<script lang="ts">
  import type { SettingOptionMeta } from '../../../lib/settings-schema';

  let {
    label,
    description = '',
    value,
    options,
    onChange,
  }: {
    label: string;
    description?: string;
    value: string | number;
    options: readonly SettingOptionMeta[];
    onChange: (next: string | number) => void;
  } = $props();

  let groupEl = $state<HTMLElement | null>(null);
  const activeIdx = $derived(Math.max(0, options.findIndex((o) => o.value === value)));

  function onKeydown(e: KeyboardEvent, idx: number) {
    const len = options.length;
    if (len === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const opt = options[nextIdx];
    if (!opt) return;
    onChange(opt.value);
    const radios = groupEl?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[nextIdx]?.focus();
  }
</script>

<div class="stg-row stg-row-stack">
  <div class="stg-row-meta">
    <span class="stg-label">{label}</span>
    {#if description}<p class="stg-desc">{description}</p>{/if}
  </div>
  <div bind:this={groupEl} class="stg-segmented" role="radiogroup" aria-label={label}>
    {#each options as opt, i (opt.value)}
      <button
        type="button"
        role="radio"
        aria-checked={value === opt.value}
        tabindex={i === activeIdx ? 0 : -1}
        class={['stg-seg-btn', value === opt.value && 'active']}
        onclick={() => onChange(opt.value)}
        onkeydown={(e) => onKeydown(e, i)}
      >
        {opt.label}
      </button>
    {/each}
  </div>
</div>
