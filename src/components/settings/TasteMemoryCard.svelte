<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    applyTasteMemoryImport,
    eraseTasteMemory,
    exportTasteMemory,
    getTasteMemoryInfo,
    MAX_IMPORT_CHARS,
    parseTasteMemoryImport,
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
      Your ratings and watchlist are stored only in this browser. They are not uploaded, and no AI model receives them. Storage is compressed to save space — that is not encryption, so anyone with access to this browser profile can still read it.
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
        {info.rawChars !== null && info.storedChars !== null
          ? `${info.storedChars.toLocaleString()} characters stored, down from ${info.rawChars.toLocaleString()} uncompressed (${Math.round((info.storedChars / Math.max(1, info.rawChars)) * 100)}% of the original). Characters are what the browser counts toward its storage limit.`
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
          This backup has {plural(preview.ratedCount, 'rated title')} ({preview.importedCount.toLocaleString()} imported) and {plural(preview.watchlistCount, 'watchlist title')}.{preview.skippedRows > 0 ? ` ${plural(preview.skippedRows, 'row')} could not be used and will be skipped.` : ''}
        </p>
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
