<script lang="ts">
  let {
    label,
    description = '',
    active = false,
    onClick,
  }: {
    label: string;
    description?: string;
    active?: boolean;
    onClick: () => void;
  } = $props();
</script>

<button
  type="button"
  class={['stg-option-card', active && 'active']}
  aria-pressed={active}
  onclick={onClick}
>
  <strong>{label}</strong>
  {#if description}<span>{description}</span>{/if}
</button>
