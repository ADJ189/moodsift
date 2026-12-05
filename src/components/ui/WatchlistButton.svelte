<script lang="ts">
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { showToast } from '../../lib/toast';
  import type { CatalogItem } from '../../lib/types';
  import { profileState } from '../../state/profile.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    item: CatalogItem;
  }

  let { item }: Props = $props();

  let popTick = $state(0);

  const saved = $derived.by(() => {
    const k = keyOf(item);
    return profileState.profile.watchlist.some((w) => keyOf(w) === k);
  });

  function onClick(e: MouseEvent) {
    e.stopPropagation();
    const nowSaved = profileState.toggleWatchlistItem(item);
    popTick += 1;
    showToast(
      nowSaved
        ? `Saved \u201c${item.title}\u201d to your watchlist`
        : `Removed \u201c${item.title}\u201d from your watchlist`
    );
  }
</script>

<button
  class="watchlist-btn"
  class:active={saved}
  class:pop={popTick > 0}
  type="button"
  aria-pressed={saved ? 'true' : 'false'}
  aria-label={saved ? `Remove ${item.title} from watchlist` : `Save ${item.title} to watchlist`}
  onclick={onClick}
>
  {#key popTick}
    <Icon svg={saved ? ICON.bookmarkFilled : ICON.bookmark} size={16} />
  {/key}
</button>
