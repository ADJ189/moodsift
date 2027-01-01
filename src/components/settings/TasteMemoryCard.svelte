<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    applyTasteMemoryImport,
    eraseTasteMemory,
    exportTasteMemory,
    getTasteMemoryInfo,
    MAX_IMPORT_CHARS,
    parseTasteMemoryImport,
    previewWatchlistMerge,
    setPersonalizationPaused,
    subscribeTasteMemory,
    type TasteMemoryPreview,
  } from '../../lib/profile';
  import { showToast } from '../../lib/toast';

  const STATUS_TEXT = {
    saved: 'Saved on this device.',
    session:
      'Session only — your last change could not be saved (browser storage may be full). Export a backup to keep it.',
    unavailable:
      'Not saved — browser storage is unavailable, so your taste memory only lasts until you close this tab.',
  } as const;

  const plural = (n: number, one: string, many = `${one}s`) =>
    `${n.toLocaleString()} ${n === 1 ? one : many}`;

  let tick = $state(0);
  let importMsg = $state('');
  let preview = $state<TasteMemoryPreview | null>(null);
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let unsub: () => void = () => {};

  const info = $derived.by(() => {
    void tick;
    return getTasteMemoryInfo();
  });

  const mergeImpact = $derived.by(() => {
    void tick;
    return preview ? previewWatchlistMerge(preview.profile.watchlist) : null;
  });

  onMount(() => {
    unsub = subscribeTasteMemory(() => {
      tick += 1;
    });
  });

  onDestroy(() => {
    unsub();
  });

  function togglePause() {
    const next = !info.paused;
    const saved = setPersonalizationPaused(next);
    showToast(
      next
        ? 'Personalization paused. Applies to the next picks you generate.'
        : 'Personalization resumed.'
    );
    if (!saved) showToast('That choice could not be saved on this device.');
  }

  function downloadBackup() {
    const blob = new Blob([exportTasteMemory()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moodsift-taste-memory-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function onFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    preview = null;
    importMsg = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_CHARS * 3) {
      importMsg = 'That file is too large to be a Moodsift backup.';
      return;
    }
    const result = parseTasteMemoryImport(await file.text());
    if (!result.ok) {
      importMsg = result.error;
      return;
    }
    preview = result.preview;
  }

  function applyBackup(mode: 'replace' | 'merge') {
    if (!preview) return;
    if (mode === 'merge' && mergeImpact && mergeImpact.removedFromCurrent > 0) {
      const backupNote =
        mergeImpact.removedFromBackup > 0
          ? ` and ${plural(mergeImpact.removedFromBackup, 'older title')} from the backup will not be added`
          : '';
      if (
        !confirm(
          `Merging will remove ${plural(mergeImpact.removedFromCurrent, 'existing title')} from your current watchlist to stay within the 1,500 limit${backupNote}. Continue?`
        )
      ) {
        return;
      }
    }
    const saved = applyTasteMemoryImport(preview.profile, mode);
    preview = null;
    importMsg = saved
      ? 'Backup restored.'
      : 'Backup restored for this session, but it could not be saved on this device.';
    tick += 1;
  }

  function erase() {
    if (
      !confirm(
        'Erase your taste memory? This deletes your saved ratings, watchlist and personalization settings from this browser. It cannot be undone — export a backup first if you want to keep a copy.'
      )
    ) {
      return;
    }
    eraseTasteMemory();
    showToast('Taste memory erased from this browser.');
  }
</script>

<div class="ap-section ap-personal" data-tm-card="">
  <div class="setting">
    <div class="setting-label">Local taste memory</div>
    <p class="setting-hint">
      Your ratings and watchlist are stored only in this browser as plain local data. They are not uploaded, and no AI model receives them. This is not encryption, so anyone with access to this browser profile can read it.
    </p>
    <p class="tm-status" role="status" aria-live="polite" data-state={info.status}>
      {STATUS_TEXT[info.status]}
    </p>
    <p class="setting-hint warn" role="status" hidden={!info.loadIssue}>
      {info.loadIssue ?? ''}
    </p>
    <dl class="ai-diag-facts">
      <dt>Rated titles</dt>
      <dd>
        {info.ratedCount === 0
          ? 'None yet'
          : `${info.ratedCount.toLocaleString()} (${info.deliberateCount.toLocaleString()} rated in Moodsift, ${info.importedCount.toLocaleString()} imported)`}
      </dd>
      <dt>Watchlist</dt>
      <dd>{plural(info.watchlistCount, 'title')}</dd>
      <dt>Most recent rating</dt>
      <dd>{info.mostRecentRatingAt ? new Date(info.mostRecentRatingAt).toLocaleDateString() : '—'}</dd>
      <dt>Storage used</dt>
      <dd>
        {info.storedChars !== null
          ? `${info.storedChars.toLocaleString()} characters stored (plain JSON). Characters are what the browser counts toward its storage limit.`
          : 'Not measured yet'}
      </dd>
    </dl>
  </div>

  <div class="setting">
    <div class="setting-label">Personalization</div>
    <button
      class="tm-switch"
      type="button"
      role="switch"
      aria-checked={info.paused ? 'true' : 'false'}
      data-tm="pause"
      onclick={togglePause}
    >
      {info.paused ? 'Personalization is paused' : 'Pause personalization'}
    </button>
    <p class="setting-hint">
      {info.paused
        ? 'Your saved ratings are kept but are not used to rank new picks. Ratings you give during a quiz still count for that quiz. Resume any time.'
        : 'Stop your saved ratings from influencing new picks without deleting them.'}
    </p>
  </div>

  <div class="setting">
    <div class="setting-label">Backup and restore</div>
    <p class="setting-hint">
      Export a readable JSON file, or restore one. You see what is in a file before anything changes.
    </p>
    <div class="ai-diag-actions">
      <button class="btn btn-ghost" type="button" data-tm="export" onclick={downloadBackup}>
        Export taste memory
      </button>
      <button
        class="btn btn-ghost"
        type="button"
        data-tm="import"
        onclick={() => fileInputEl?.click()}
      >
        Import from backup
      </button>
    </div>
    <input
      bind:this={fileInputEl}
      type="file"
      accept=".json,application/json"
      class="visually-hidden"
      aria-label="Choose a taste-memory backup file"
      onchange={(e) => void onFileChange(e)}
    />
    <p class="setting-hint" role="status" aria-live="polite">{importMsg}</p>
    <div class="tm-preview">
      {#if preview}
        <p class="setting-hint">
          This backup has {plural(preview.ratedCount, 'rated title')} ({preview.importedCount.toLocaleString()} imported) and {plural(preview.watchlistCount, 'watchlist title')}.{preview.skippedRows > 0 ? ` ${plural(preview.skippedRows, 'row')} could not be used and will be skipped.` : ''}{(preview.trimmedWatchlist ?? 0) > 0 ? ` ${plural(preview.trimmedWatchlist ?? 0, 'older watchlist title')} in this backup exceed the 1,500 limit and will not be kept.` : ''}
        </p>
        {#if mergeImpact && (mergeImpact.removedFromCurrent > 0 || mergeImpact.removedFromBackup > 0)}
          <p
            class={mergeImpact.removedFromCurrent > 0 ? 'setting-hint warn' : 'setting-hint'}
            role={mergeImpact.removedFromCurrent > 0 ? 'alert' : 'status'}
            data-tm="merge-warning"
          >
            {mergeImpact.removedFromCurrent > 0
              ? `Merging will remove ${plural(mergeImpact.removedFromCurrent, 'existing title')} from your current watchlist to stay within the 1,500 limit.`
              : ''}{mergeImpact.removedFromCurrent > 0 && mergeImpact.removedFromBackup > 0 ? ' ' : ''}{mergeImpact.removedFromBackup > 0
              ? `${plural(mergeImpact.removedFromBackup, 'title')} from this backup will not be kept due to the 1,500 limit.`
              : ''}
          </p>
        {/if}
        <div class="ai-diag-actions">
          <button
            class="btn btn-primary"
            type="button"
            data-tm="merge"
            onclick={() => applyBackup('merge')}
          >
            Merge into current
          </button>
          <button
            class="btn btn-ghost"
            type="button"
            data-tm="replace"
            onclick={() => applyBackup('replace')}
          >
            Replace current
          </button>
          <button class="btn btn-ghost" type="button" onclick={() => (preview = null)}>
            Cancel
          </button>
        </div>
      {/if}
    </div>
  </div>

  <div class="setting ap-danger-zone">
    <div class="setting-label">Erase taste memory</div>
    <p class="setting-hint">
      Deletes your saved ratings, watchlist and personalization settings from this browser. Appearance settings and your AI engine choice are not affected.
    </p>
    <button class="btn-text-danger" type="button" data-tm="erase" onclick={erase}>
      Erase my taste memory
    </button>
  </div>
</div>
