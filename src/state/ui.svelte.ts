// src/state/ui.svelte.ts — Svelte 5 overlay & keyboard-shortcut coordinator
// for Settings Drawer, Command Palette, and Shortcut Help.

export type SettingsSection =
  | 'overview'
  | 'cards'
  | 'search'
  | 'theme'
  | 'readability'
  | 'motion'
  | 'ai'
  | 'memory'
  | 'advanced';

type LegacyTab = 'themes' | 'typography' | 'layout' | 'accessibility';
const LEGACY: Record<LegacyTab, SettingsSection> = {
  themes: 'theme',
  typography: 'readability',
  layout: 'cards',
  accessibility: 'readability',
};

function createUiState() {
  let settingsOpen = $state(false);
  let settingsClosing = $state(false);
  let settingsSession = $state(0);
  let settingsInitial = $state<SettingsSection>('overview');
  let commandPaletteOpen = $state(false);
  let shortcutHelpOpen = $state(false);
  let shortcutsBound = false;

  function anyDialogOpen(): boolean {
    return (
      commandPaletteOpen ||
      shortcutHelpOpen ||
      settingsOpen ||
      !!document.querySelector('.modal-overlay')
    );
  }

  function isTypingTarget(t: EventTarget | null): boolean {
    if (!(t instanceof HTMLElement)) return false;
    return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
  }

  function openAppearancePanel(initial: SettingsSection | LegacyTab = 'overview'): void {
    if (settingsOpen && !settingsClosing) return;
    settingsInitial =
      initial in LEGACY ? LEGACY[initial as LegacyTab] : (initial as SettingsSection);
    settingsClosing = false;
    settingsOpen = true;
    settingsSession += 1;
  }

  function markAppearanceClosing(): void {
    settingsClosing = true;
  }

  function closeAppearancePanel(session?: number): void {
    if (typeof session === 'number' && session !== settingsSession) return;
    settingsClosing = false;
    settingsOpen = false;
  }

  function openCommandPalette(): void {
    if (commandPaletteOpen || anyDialogOpen()) return;
    commandPaletteOpen = true;
  }

  function closeCommandPalette(): void {
    commandPaletteOpen = false;
  }

  function openShortcutHelp(): void {
    if (shortcutHelpOpen || anyDialogOpen()) return;
    shortcutHelpOpen = true;
  }

  function closeShortcutHelp(): void {
    shortcutHelpOpen = false;
  }

  function initShortcuts(): void {
    if (shortcutsBound) return;
    shortcutsBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      if (mod || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === '/') {
        e.preventDefault();
        openCommandPalette();
      } else if (e.key === '?') {
        e.preventDefault();
        openShortcutHelp();
      }
    });
  }

  return {
    get settingsOpen(): boolean {
      return settingsOpen;
    },
    get settingsSession(): number {
      return settingsSession;
    },
    get settingsInitial(): SettingsSection {
      return settingsInitial;
    },
    get commandPaletteOpen(): boolean {
      return commandPaletteOpen;
    },
    get shortcutHelpOpen(): boolean {
      return shortcutHelpOpen;
    },
    isAppearanceOpen: () => settingsOpen && !settingsClosing,
    openAppearancePanel,
    markAppearanceClosing,
    closeAppearancePanel,
    openCommandPalette,
    closeCommandPalette,
    openShortcutHelp,
    closeShortcutHelp,
    initShortcuts,
  };
}

export const uiState = createUiState();
