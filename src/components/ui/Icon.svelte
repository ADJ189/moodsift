<script lang="ts">
  interface Props {
    svg: string;
    size?: number;
    className?: string;
  }

  let { svg, size = 16, className = '' }: Props = $props();
</script>

<span
  class={`icon-inline${className ? ` ${className}` : ''}`}
  style={`width:${size}px;height:${size}px`}
  aria-hidden="true"
>
  {@html svg}
</span>
