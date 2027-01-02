<script lang="ts">
  import { AVATAR_EMOJIS } from '../../lib/profile';
  import { ICON } from '../../lib/icons';
  import { buildWatchlistSharePayload, shareContent } from '../../lib/share';
  import { posterUrl, tmdbDetailsUrl } from '../../lib/tmdb';
  import { showToast } from '../../lib/toast';
  import { profileState } from '../../state/profile.svelte';
  import Icon from '../ui/Icon.svelte';
  import PosterImage from '../ui/PosterImage.svelte';

  const AVATAR_COLOR_CHOICES = [
    '#a78bfa', '#22d3ee', '#f472b6', '#fbbf24', '#4ade80', '#f87171', '#60a5fa', '#c084fc', '#2dd4bf', '#fb923c',
  ];

  interface Props {
    open: boolean;
    popoverRef?: HTMLElement | null;
  }

  let { open, popoverRef = $bindable(null) }: Props = $props();

  const p = $derived(profileState.profile);
  const stats = $derived(profileState.stats);
  const persisted = $derived(profileState.persisted);
  const persistenceNote = $derived(
    persisted
      ? 'Saved on this device only — no account, no server, nothing syncs elsewhere.'
      : 'This browser is blocking local storage (private mode?) — ratings and your watchlist won\u2019t survive closing the tab this session.'
  );
  const initialLetter = $derived(p.displayName.charAt(0).toUpperCase());

  async function shareWatchlist() {
    const payload = buildWatchlistSharePayload(p.watchlist, typeof window !== 'undefined' ? window.location.origin : undefined);
    const outcome = await shareContent(payload);
    if (outcome === 'copied') showToast('Copied watchlist summary to clipboard');
    else if (outcome === 'unavailable') showToast('Sharing is unavailable on this browser.');
  }
</script>

<div
  bind:this={popoverRef}
  class={["profile-popover", (open) && "open"]}
  role="dialog"
  aria-label="Your profile and watchlist"
  tabindex="-1"
>
  <div class="profile-popover-header">
    <span class="avatar-circle avatar-lg" style={`background:${p.avatarColor}`}>
      {p.avatarEmoji ?? initialLetter}
    </span>
    <input
      class="profile-name-input"
      value={p.displayName}
      maxlength={40}
      aria-label="Your display name"
      onchange={(e) => profileState.setDisplayName((e.currentTarget as HTMLInputElement).value)}
    />
  </div>

  <div class="avatar-picker">
    <div class="avatar-picker-row">
      {#each AVATAR_COLOR_CHOICES as color (color)}
        <button
          type="button"
          class={["avatar-swatch", (p.avatarColor === color) && "active"]}
          style={`background:${color}`}
          aria-label="Use this color"
          onclick={() => profileState.setAvatar(color, p.avatarEmoji)}
        ></button>
      {/each}
    </div>
    <div class="avatar-picker-row">
      <button
        type="button"
        class={["avatar-emoji-choice", (!p.avatarEmoji) && "active"]}
        aria-label="Use initial letter instead of an icon"
        onclick={() => profileState.setAvatar(p.avatarColor, undefined)}
      >
        {initialLetter}
      </button>
      {#each AVATAR_EMOJIS as emoji (emoji)}
        <button
          type="button"
          class={["avatar-emoji-choice", (p.avatarEmoji === emoji) && "active"]}
          aria-label={`Use ${emoji} as your avatar`}
          onclick={() => profileState.setAvatar(p.avatarColor, emoji)}
        >
          {emoji}
        </button>
      {/each}
    </div>
  </div>

  <p class="profile-stats">
    {stats.ratedCount} title{stats.ratedCount === 1 ? '' : 's'} rated, {stats.watchlistCount} saved
  </p>
  <p class="profile-note">{persistenceNote}</p>
  <div class="profile-divider"></div>
  <p class="profile-section-label">Watchlist</p>

  {#if p.watchlist.length > 0}
    <div class="watchlist-list">
      {#each p.watchlist.slice(0, 8) as w (`${w.tmdbType}:${w.id}`)}
        <a
          class="watchlist-row"
          href={tmdbDetailsUrl(w.id, w.tmdbType)}
          target="_blank"
          rel="noopener"
        >
          <PosterImage
            src={posterUrl(w.posterPath, 'sm')}
            alt=""
            fallbackText={w.title.slice(0, 1)}
          />
          <span class="watchlist-row-title">{w.title} ({w.year})</span>
          <button
            type="button"
            class="watchlist-row-remove"
            aria-label={`Remove ${w.title} from watchlist`}
            onclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              profileState.removeWatchlistItem(w);
            }}
          >
            <Icon svg={ICON.close} size={14} />
          </button>
        </a>
      {/each}
    </div>
  {:else}
    <p class="profile-empty">Nothing saved yet — tap the bookmark on any result to add it.</p>
  {/if}

  <div class="profile-divider"></div>
  {#if p.watchlist.length > 0}
    <button
      type="button"
      class="btn btn-ghost"
      data-share-watchlist
      onclick={() => void shareWatchlist()}
    >
      Share watchlist
    </button>
  {/if}
  <button
    type="button"
    class="btn-text-danger"
    onclick={() => {
      if (!confirm('Reset your local profile? This clears your rating history and watchlist on this device — it can\u2019t be undone.')) return;
      profileState.reset();
    }}
  >
    Reset my data
  </button>
</div>
