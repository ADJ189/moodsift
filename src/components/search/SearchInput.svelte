<script lang="ts">
  import { ICON } from '../../lib/icons';
  import Icon from '../ui/Icon.svelte';

  let {
    value = $bindable(''),
    placeholder = 'Search titles, directors, people…',
    loading = false,
    recentSearches = [],
    onSubmit,
    onSelectRecent,
    onClearRecent,
    onInputEl,
  }: {
    value: string;
    placeholder?: string;
    loading?: boolean;
    recentSearches?: string[];
    onSubmit: () => void;
    onSelectRecent: (query: string) => void;
    onClearRecent: () => void;
    onInputEl?: (el: HTMLInputElement | null) => void;
  } = $props();

  let inputEl = $state<HTMLInputElement | null>(null);
  let listening = $state(false);

  interface SpeechRecognitionLike {
    lang: string;
    interimResults: boolean;
    maxAlternatives: number;
    start(): void;
    stop(): void;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
    onerror: (() => void) | null;
    onend: (() => void) | null;
  }

  const speechCtor = $derived.by(() => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  });

  $effect(() => {
    onInputEl?.(inputEl);
  });

  function startVoice() {
    if (!speechCtor || listening) return;
    try {
      const rec = new speechCtor();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      listening = true;
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          value = transcript;
          onSubmit();
        }
      };
      rec.onerror = () => {
        listening = false;
      };
      rec.onend = () => {
        listening = false;
      };
      rec.start();
    } catch {
      listening = false;
    }
  }
</script>

<div class="search-input-shell">
  <form
    class="search-input-form"
    role="search"
    onsubmit={(e) => {
      e.preventDefault();
      onSubmit();
    }}
  >
    <div class="search-pill-row">
      <label class="search-hitarea">
        <span class="search-hitarea-icon" aria-hidden="true">
          <Icon svg={ICON.search} size={18} />
        </span>
        <input
          bind:this={inputEl}
          bind:value
          class="search-input search-pill-input"
          type="search"
          role="combobox"
          aria-label="Search for a title"
          aria-expanded="false"
          aria-controls="search-stage-results"
          aria-autocomplete="list"
          autocomplete="off"
          spellcheck="false"
          {placeholder}
        />
      </label>
      {#if value}
        <button
          type="button"
          class="search-clear-btn"
          aria-label="Clear search"
          onclick={() => {
            value = '';
            inputEl?.focus();
          }}
        >
          <Icon svg={ICON.close} size={15} />
        </button>
      {/if}
      {#if speechCtor}
        <button
          type="button"
          class={['search-voice-btn', listening && 'active']}
          aria-label={listening ? 'Listening for voice search' : 'Search by voice'}
          aria-pressed={listening}
          onclick={startVoice}
        >
          {listening ? 'Listening…' : 'Voice'}
        </button>
      {/if}
      <button type="submit" class="btn btn-primary search-submit-btn" disabled={loading}>
        {loading ? 'Searching…' : 'Search'}
      </button>
    </div>
  </form>

  {#if !value.trim()}
    <div class="search-prefix-hints" aria-label="Search shortcuts">
      <span class="search-hint-key"><code>director:</code></span>
      <span class="search-hint-key"><code>genre:</code></span>
      <span class="search-hint-key"><code>p:</code> person</span>
      <span class="search-hint-key"><code>y:</code> year</span>
      <span class="search-hint-key"><code>Esc</code> clear</span>
    </div>
  {/if}

  {#if recentSearches.length > 0 && !value.trim()}
    <div class="search-recents" aria-label="Recent searches on this device">
      <span class="search-recents-label">Recent:</span>
      {#each recentSearches as item (item)}
        <button type="button" class="chip chip-btn" onclick={() => onSelectRecent(item)}>
          {item}
        </button>
      {/each}
      <button type="button" class="btn-text search-recents-clear" onclick={onClearRecent}>
        Clear recent
      </button>
    </div>
  {/if}
</div>
