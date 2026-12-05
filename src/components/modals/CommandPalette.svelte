<script lang="ts">
  import { trapFocus } from '../../lib/a11y';
  import { randomizePalette, undo } from '../../lib/appearance';
  import { ICON } from '../../lib/icons';
  import { getTheme, toggleTheme } from '../../lib/theme';
  import { showToast } from '../../lib/toast';
  import { appState } from '../../state/app.svelte';
  import { uiState } from '../../state/ui.svelte';
  import Icon from '../ui/Icon.svelte';

  interface Command {
    id: string;
    label: string;
    hint?: string;
    keywords: string;
    run: () => void;
  }

  let query = $state('');
  let active = $state(0);
  let dialogEl = $state<HTMLElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLElement | null>(null);

  const optionId = (i: number) => `cmd-opt-${i}`;

  function baseCommands(): Command[] {
    return [
      { id: 'home', label: 'Go to home', keywords: 'landing start', run: () => appState.setScreen('landing') },
      { id: 'quiz', label: 'Take the quiz', hint: '7 questions', keywords: 'find recommend start', run: () => appState.setScreen('quiz') },
      { id: 'search', label: 'Search for a title', keywords: 'find movie show similar', run: () => appState.setScreen('search') },
      { id: 'appearance', label: 'Open appearance settings', keywords: 'theme palette font colour color customize', run: () => uiState.openAppearancePanel() },
      { id: 'sidebar', label: 'Toggle compact sidebar', hint: 'Ctrl+B', keywords: 'zen rail collapse sidebar', run: () => appState.toggleSidebar() },
      {
        id: 'mode',
        label: getTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        keywords: 'theme dark light toggle',
        run: () => {
          toggleTheme();
        },
      },
      {
        id: 'surprise',
        label: 'Try a random look',
        keywords: 'surprise random palette theme',
        run: () => {
          randomizePalette();
          showToast('Tried a random look', { action: { label: 'Undo', run: undo } });
        },
      },
      {
        id: 'help',
        label: 'Keyboard shortcuts',
        hint: '?',
        keywords: 'keys help shortcuts',
        run: () => window.setTimeout(() => uiState.openShortcutHelp(), 0),
      },
    ];
  }

  const items = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const cmds = baseCommands();
    const matches = q ? cmds.filter((c) => `${c.label} ${c.keywords}`.toLowerCase().includes(q)) : cmds;
    if (q.length >= 2) {
      const trimmed = query.trim();
      const searchCmd: Command = {
        id: 'q',
        label: `Search titles for \u201c${trimmed.slice(0, 50)}\u201d`,
        keywords: '',
        run: () => appState.openInSearch({ kind: 'query', query: trimmed }),
      };
      if (matches.length > 0) return [...matches, searchCmd];
      return [searchCmd, ...matches];
    }
    return matches;
  });

  const safeActive = $derived(items.length === 0 ? 0 : Math.min(active, items.length - 1));
  const liveText = $derived(
    items.length === 0 ? 'No matching commands' : `${items.length} result${items.length === 1 ? '' : 's'}`
  );

  function close() {
    uiState.closeCommandPalette();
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
    const release = trapFocus(dialogEl, { initialFocus: inputEl, onEscape: close });
    return () => release();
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
    <div class="cmd-bar">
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
        placeholder="Type a command, or a title to search…"
        autocomplete="off"
        spellcheck={false}
        maxlength={120}
        oninput={() => {
          active = 0;
        }}
        onkeydown={onInputKeydown}
      />
      <kbd class="kbd">Esc</kbd>
    </div>

    <ul bind:this={listEl} class="cmd-list" id="cmd-list" role="listbox" aria-label="Results">
      {#if items.length === 0}
        <li class="cmd-empty" role="presentation">No matching commands.</li>
      {:else}
        {#each items as c, i (c.id)}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <li
            class="cmd-item"
            class:active={i === safeActive}
            id={optionId(i)}
            role="option"
            tabindex={-1}
            aria-selected={i === safeActive ? 'true' : 'false'}
            onmousemove={() => {
              if (active !== i) active = i;
            }}
            onclick={() => choose(i)}
          >
            <span>{c.label}</span>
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
    </div>
  </div>
</div>
