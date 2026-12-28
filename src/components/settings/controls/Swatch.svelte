<script lang="ts">
  import { PALETTES, type PaletteId } from '../../../lib/appearance';

  let {
    value,
    onChange,
  }: {
    value: PaletteId;
    onChange: (next: PaletteId) => void;
  } = $props();

  let groupEl = $state<HTMLElement | null>(null);
  const activeIdx = $derived(Math.max(0, PALETTES.findIndex((p) => p.id === value)));

  function onKeydown(e: KeyboardEvent, idx: number) {
    const len = PALETTES.length;
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % len;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + len) % len;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = len - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const pal = PALETTES[nextIdx];
    if (!pal) return;
    onChange(pal.id);
    const radios = groupEl?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[nextIdx]?.focus();
  }
</script>

<div bind:this={groupEl} class="stg-swatch-grid" role="radiogroup" aria-label="Colour palette">
  {#each PALETTES as pal, i (pal.id)}
    <button
      type="button"
      role="radio"
      aria-checked={value === pal.id}
      tabindex={i === activeIdx ? 0 : -1}
      class={['stg-swatch-card', value === pal.id && 'active']}
      onclick={() => onChange(pal.id)}
      onkeydown={(e) => onKeydown(e, i)}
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
