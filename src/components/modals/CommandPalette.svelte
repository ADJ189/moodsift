<script lang="ts">
  import { onDestroy } from 'svelte';
  import { trapFocus } from '../../lib/a11y';
  import { effectiveMode, randomizePalette, toggleQuickMode, undo } from '../../lib/appearance';
  import { ICON } from '../../lib/icons';
  import { keyOf } from '../../lib/media-key';
  import { historyAsCatalogItems } from '../../lib/profile';
  import { parseNaturalQuery } from '../../lib/query-parser';
  import { highlightMatchRanges } from '../../lib/search-highlight';
  import { searchMulti, searchPeople } from '../../lib/tmdb';
  import { showToast } from '../../lib/toast';
  import type { CatalogItem, PersonSummary } from '../../lib/types';
  import { fuzzyMatchScoreTs } from '../../lib/wasm/coreBridge';
  import { appState } from '../../state/app.svelte';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';

  interface CommandItem {
    id: string;
    group: 'Local History' | 'Titles' | 'People' | 'Actions';
    label: string;
    hint?: string;
    keywords?: string;
    run: () => void;
  }

  let query = $state('');
  let active = $state(0);
  let dialogEl = $state<HTMLElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLElement | null>(null);
  let tmdbTitles = $state<CatalogItem[]>([]);
  let tmdbPeople = $state<PersonSummary[]>([]);
  let loadingRemote = $state(false);
  let remoteTimer: number | null = null;
  let remoteAbort: AbortController | null = null;
  let reqToken = 0;

  const optionId = (i: number) => `cmd-opt-${i}`;

  function baseCommands(): CommandItem[] {
    return [
      { id: 'home', group: 'Actions', label: 'Go to home', keywords: 'landing start', run: () => appState.setScreen('landing') },
      { id: 'quiz', group: 'Actions', label: 'Take the quiz', hint: '7 questions', keywords: 'find recommend start', run: () => appState.setScreen('quiz') },
      { id: 'search', group: 'Actions', label: 'Open full Search stage', keywords: 'find movie show similar', run: () => appState.setScreen('search') },
      { id: 'appearance', group: 'Actions', label: 'Open settings & appearance', keywords: 'theme palette font colour color customize glass translucent', run: () => uiState.openAppearancePanel() },
      { id: 'sidebar', group: 'Actions', label: 'Toggle compact sidebar', hint: 'Ctrl+B', keywords: 'zen rail collapse sidebar', run: () => appState.toggleSidebar() },
      {
        id: 'mode',
        group: 'Actions',
        label: effectiveMode() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        keywords: 'theme dark light toggle',
        run: () => toggleQuickMode(),
      },
      {
        id: 'surprise',
        group: 'Actions',
        label: 'Try a random look',
        keywords: 'surprise random palette theme',
        run: () => {
          randomizePalette();
          showToast('Tried a random look', { action: { label: 'Undo', run: undo } });
        },
      },
      {
        id: 'help',
        group: 'Actions',
        label: 'Keyboard shortcuts',
        hint: '?',
        keywords: 'keys help shortcuts',
        run: () => window.setTimeout(() => uiState.openShortcutHelp(), 0),
      },
    ];
  }

  $effect(() => {
    const raw = query.trim();
    const parsed = parseNaturalQuery(raw);
    const term = (parsed.text || parsed.cast || parsed.director || raw).trim();
    if (remoteTimer !== null) window.clearTimeout(remoteTimer);
    remoteAbort?.abort();
    if (term.length < 2) {
      tmdbTitles = [];
      tmdbPeople = [];
      loadingRemote = false;
      return;
    }
    const token = ++reqToken;
    loadingRemote = true;
    remoteTimer = window.setTimeout(() => {
      const controller = new AbortController();
      remoteAbort = controller;
      void Promise.all([
        searchMulti(term, controller.signal).catch(() => []),
        searchPeople(term, controller.signal).catch(() => []),
      ]).then(([titles, people]) => {
        if (token !== reqToken) return;
        tmdbTitles = titles.slice(0, 5);
        tmdbPeople = people.slice(0, 3);
        loadingRemote = false;
      });
    }, 180);
  });

  const localItems = $derived.by((): CommandItem[] => {
    const q = query.trim();
    if (!q) return [];
    const parsed = parseNaturalQuery(q);
    const term = (parsed.text || q).trim();
    const history = historyAsCatalogItems().map((h) => h.item);
    return history
      .map((item) => ({ item, score: fuzzyMatchScoreTs(term, item.title) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ item }) => ({
        id: `local-${keyOf(item)}`,
        group: 'Local History',
        label: item.title,
        hint: `${item.year || '—'} / ${item.tmdbType === 'tv' ? 'TV' : 'Movie'}`,
        run: () => appState.openInSearch({ kind: 'title', tmdbType: item.tmdbType, id: item.id }),
      }));
  });

  const items = $derived.by((): CommandItem[] => {
    const q = query.trim().toLowerCase();
    const cmds = baseCommands();
    const matchedCmds = q
      ? cmds.filter((c) => `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(q) || fuzzyMatchScoreTs(q, c.label) > 0)
      : cmds;

    const remoteTitleItems: CommandItem[] = tmdbTitles.map((item) => ({
      id: `title-${keyOf(item)}`,
      group: 'Titles',
      label: item.title,
      hint: `${item.year || '—'} / ${item.tmdbType === 'tv' ? 'TV' : 'Movie'}`,
      run: () => appState.openInSearch({ kind: 'title', tmdbType: item.tmdbType, id: item.id }),
    }));

    const remotePersonItems: CommandItem[] = tmdbPeople.map((person) => ({
      id: `person-${person.id}`,
      group: 'People',
      label: person.name,
      hint: person.knownForDepartment || 'Person',
      run: () => appState.openInSearch({ kind: 'person', id: person.id }),
    }));

    const combined: CommandItem[] = [
      ...localItems,
      ...remoteTitleItems,
      ...remotePersonItems,
      ...matchedCmds,
    ];

    if (q.length >= 2) {
      const trimmed = query.trim();
      combined.push({
        id: 'q',
        group: 'Actions',
        label: `Search full stage for \u201c${trimmed.slice(0, 50)}\u201d`,
        hint: 'Enter',
        run: () => appState.openInSearch({ kind: 'query', query: trimmed }),
      });
    }
    return combined;
  });

  const safeActive = $derived(items.length === 0 ? 0 : Math.min(active, items.length - 1));
  const liveText = $derived(
    loadingRemote
      ? 'Searching catalog…'
      : items.length === 0
        ? 'No matching commands or titles'
        : `${items.length} result${items.length === 1 ? '' : 's'}`
  );

  function close() {
    uiState.closeCommandPalette();
  }

  function handleEscape() {
    if (query.trim()) {
      query = '';
      active = 0;
      return;
    }
    close();
  }

  function choose(i: number) {
    const cmd = items[i];
    if (!cmd) return;
    close();
    cmd.run();
  }

  function scrollActive() {
    queueMicrotask(() => {
      listEl?.querySelector<HTMLElement>(`#${optionId(safeActive)}`)?.scrollIntoView({ block: 'nearest' });
    });
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleEscape();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) active = (safeActive + 1) % items.length;
      scrollActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) active = (safeActive - 1 + items.length) % items.length;
      scrollActive();
    } else if (e.key === 'Home' && !query) {
      e.preventDefault();
      active = 0;
      scrollActive();
    } else if (e.key === 'End' && !query) {
      e.preventDefault();
      active = Math.max(0, items.length - 1);
      scrollActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(safeActive);
    }
  }

  $effect(() => {
    if (!dialogEl || !inputEl) return;
    const release = trapFocus(dialogEl, { initialFocus: inputEl, onEscape: handleEscape });
    return () => release();
  });

  onDestroy(() => {
    if (remoteTimer !== null) window.clearTimeout(remoteTimer);
    remoteAbort?.abort();
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="cmd-overlay"
  onmousedown={(e) => {
    if (e.target === e.currentTarget) close();
  }}
>
  <div bind:this={dialogEl} class="cmd-dialog" role="dialog" aria-modal="true" aria-label="Command menu">
    <label class="cmd-bar">
      <Icon svg={ICON.command} size={18} className="cmd-icon" />
      <input
        bind:this={inputEl}
        bind:value={query}
        class="cmd-input"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="cmd-list"
        aria-autocomplete="list"
        aria-label="Search commands or type a title to look up"
        aria-activedescendant={items.length ? optionId(safeActive) : ''}
        placeholder="Search titles, p:people, g:genre, y:year, or commands…"
        autocomplete="off"
        spellcheck={false}
        maxlength={120}
        oninput={() => {
          active = 0;
        }}
        onkeydown={onInputKeydown}
      />
      <kbd class="kbd">Esc</kbd>
    </label>

    <ul bind:this={listEl} class="cmd-list" id="cmd-list" role="listbox" aria-label="Results">
      {#if items.length === 0}
        <li class="cmd-empty" role="presentation">{loadingRemote ? 'Searching…' : 'No matching commands or titles.'}</li>
      {:else}
        {#each items as c, i (c.id)}
          {#if i === 0 || items[i - 1]?.group !== c.group}
            <li class="cmd-group-label" role="presentation">{c.group}</li>
          {/if}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            class={["cmd-item", (i === safeActive) && "active"]}
            id={optionId(i)}
            role="option"
            tabindex={-1}
            aria-selected={i === safeActive ? 'true' : 'false'}
            onmousemove={() => {
              if (active !== i) active = i;
            }}
            onclick={() => choose(i)}
          >
            <span>
              {#each highlightMatchRanges(c.label, query) as seg, si (si)}
                {#if seg.hit}<mark class="search-hl">{seg.text}</mark>{:else}{seg.text}{/if}
              {/each}
            </span>
            {#if c.hint}
              <span class="cmd-hint">{c.hint}</span>
            {/if}
          </li>
        {/each}
      {/if}
    </ul>

    <p class="visually-hidden" role="status" aria-live="polite">{liveText}</p>

    <div class="cmd-foot">
      <span><kbd class="kbd">↑</kbd> <kbd class="kbd">↓</kbd> move</span>
      <span><kbd class="kbd">Enter</kbd> choose</span>
      <span><kbd class="kbd">Esc</kbd> {query.trim() ? 'clear' : 'close'}</span>
    </div>
  </div>
</div>

<style>
  @media (max-width: 860px), (pointer: coarse) {
    .cmd-bar .kbd,
    .cmd-foot {
      display: none;
    }
  }
</style>
