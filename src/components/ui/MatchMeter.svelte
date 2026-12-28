<script lang="ts">
  import { FIT_LABEL } from '../../lib/card-format';
  import type { ScoredItem } from '../../lib/types';

  interface Props {
    item: ScoredItem;
    size?: 'sm' | 'lg';
  }

  let { item, size = 'sm' }: Props = $props();
</script>

<div class={`match-meter match-meter-${size}`} data-fit={item.fit}>
  <div class="match-meter-head">
    <span class="match-meter-pct">{item.matchPct}% match</span>
    <span class="match-meter-fit">{FIT_LABEL[item.fit]}</span>
  </div>
  <div class="match-meter-track" role="presentation">
    <div class="match-meter-fill" style={`--fill: ${item.matchPct}%`}></div>
  </div>
</div>
