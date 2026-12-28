<script lang="ts">
  let {
    id,
    label,
    description = '',
    value,
    min = 0,
    max = 6,
    step = 1,
    onChange,
  }: {
    id: string;
    label: string;
    description?: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    onChange: (next: number) => void;
  } = $props();
</script>

<div class="stg-row stg-row-stack">
  <div class="stg-row-meta">
    <label for={id} class="stg-label">{label}: <strong>{value}</strong></label>
    {#if description}<p class="stg-desc">{description}</p>{/if}
  </div>
  <input
    {id}
    type="range"
    class="stg-slider"
    {min}
    {max}
    {step}
    {value}
    oninput={(e) => onChange(Number((e.currentTarget as HTMLInputElement).value))}
  />
</div>
