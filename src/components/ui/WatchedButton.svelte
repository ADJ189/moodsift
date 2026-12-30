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

  const watched = $derived.by(() => {
    const k = keyOf(item);
    return profileState.watchedKeys.has(k);
  });

  function onClick(e: MouseEvent) {
    e.stopPropagation();
    const nowWatched = profileState.toggleWatchedItem(item);
    popTick += 1;
    showToast(
      nowWatched
        ? `Marked \u201c${item.title}\u201d as watched`
        : `Removed \u201c${item.title}\u201d from watched`
    );
  }
</script>

<button
  class={["watchlist-btn watched-btn", (watched) && "active", (popTick > 0) && "pop"]}
  type="button"
  aria-pressed={watched ? 'true' : 'false'}
  aria-label={watched ? `Unmark ${item.title} as watched` : `Mark ${item.title} as watched`}
  title={watched ? 'Watched' : 'Mark as watched'}
  onclick={onClick}
>
  {#key popTick}
    <Icon svg={watched ? ICON.eyeFilled : ICON.eye} size={16} />
  {/key}
</button>
