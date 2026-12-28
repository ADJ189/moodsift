<script lang="ts">
  let {
    id,
    label,
    description = '',
    checked = false,
    disabled = false,
    onChange,
  }: {
    id: string;
    label: string;
    description?: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (next: boolean) => void;
  } = $props();
</script>

<div class="stg-row">
  <div class="stg-row-meta">
    <label for={id} class="stg-label">{label}</label>
    {#if description}<p class="stg-desc">{description}</p>{/if}
  </div>
  <button
    {id}
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    {disabled}
    class={['stg-switch', checked && 'on']}
    onclick={() => onChange(!checked)}
  >
    <span class="stg-switch-thumb" aria-hidden="true"></span>
  </button>
</div>
