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
</script>

<div class="stg-row stg-row-stack">
  <div class="stg-row-meta">
    <span class="stg-label">{label}</span>
    {#if description}<p class="stg-desc">{description}</p>{/if}
  </div>
  <div class="stg-segmented" role="radiogroup" aria-label={label}>
    {#each options as opt (opt.value)}
      <button
        type="button"
        role="radio"
        aria-checked={value === opt.value}
        class={['stg-seg-btn', value === opt.value && 'active']}
        onclick={() => onChange(opt.value)}
      >
        {opt.label}
      </button>
    {/each}
  </div>
</div>
