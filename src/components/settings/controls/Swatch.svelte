<script lang="ts">
  import { PALETTES, type PaletteId } from '../../../lib/appearance';

  let {
    value,
    onChange,
  }: {
    value: PaletteId;
    onChange: (next: PaletteId) => void;
  } = $props();
</script>

<div class="stg-swatch-grid" role="radiogroup" aria-label="Colour palette">
  {#each PALETTES as pal (pal.id)}
    <button
      type="button"
      role="radio"
      aria-checked={value === pal.id}
      class={['stg-swatch-card', value === pal.id && 'active']}
      onclick={() => onChange(pal.id)}
    >
      <span class="stg-swatch-dots" aria-hidden="true">
        <i style={`background:${pal.swatch[0]}`}></i>
        <i style={`background:${pal.swatch[1]}`}></i>
        <i style={`background:${pal.swatch[2]}`}></i>
      </span>
      <span class="stg-swatch-label">{pal.label}</span>
    </button>
  {/each}
</div>
