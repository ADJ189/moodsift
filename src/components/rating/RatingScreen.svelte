<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { detectImportFormat, parseImdbCsv } from '../../lib/imdb';
  import { parseLetterboxdCsv } from '../../lib/letterboxd';
  import { keyOf, parseMediaKey } from '../../lib/media-key';
  import {
    getProfile,
    hasDeliberateRating,
    recordImportedRatings,
    recordSeedRating,
    type ImportProvider,
  } from '../../lib/profile';
  import { buildRatingPool } from '../../lib/rating-pool';
  import { findByImdbId, findCatalogItem, isTmdbConfigured, posterUrl, searchTitle } from '../../lib/tmdb';
  import type { CatalogItem, RatingSeed, RatingValue } from '../../lib/types';
  import { appState } from '../../state/app.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';

  const MIN_RATINGS_TO_CONTINUE = 3;
  const CONTINUE_LABEL = 'Get my recommendations →';
  const IMPORT_CAP = 400;
  const IMPORT_CONCURRENCY = 5;
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

  let cancelled = false;
  const abort = new AbortController();
  let importQueue: Promise<void> = Promise.resolve();

  let poolLoaded = $state(false);
  let seeds = $state<RatingSeed[]>(appState.state.ratingSeeds);
  let resolvedPosters = $state<Record<string, string>>({});
  let justRatedKeys = $state<Record<string, number>>({});
  let libraryKeys = $state<Set<string>>(new Set());
  let pendingImports = $state(0);
  let importStatus = $state('');
  let importInputEl = $state<HTMLInputElement | null>(null);

  const mood = $derived(appState.state.quizAnswers.mood);
  const subtitle = $derived(
    mood && mood !== 'surprise'
      ? `Mostly ${mood} picks, tuned to what you just told us — rate at least ${MIN_RATINGS_TO_CONTINUE}.`
      : `Rate at least ${MIN_RATINGS_TO_CONTINUE} — this is what actually tunes the engine.`
  );

  const ratedCount = $derived.by(() => {
    const keys = new Set<string>(Object.keys(appState.state.ratings));
    for (const k of libraryKeys) keys.add(k);
    return keys.size;
  });

  const canContinue = $derived(pendingImports === 0 && ratedCount >= MIN_RATINGS_TO_CONTINUE);

  onMount(async () => {
    const pool = await buildRatingPool(mood === 'surprise' ? undefined : mood);
    if (cancelled) return;
    seeds = pool.seeds;
    appState.setRatingPool(pool.seeds, pool.signals);
    poolLoaded = true;

    for (const seed of pool.seeds) {
      if (!seed.posterPath && isTmdbConfigured) {
        const k = keyOf(seed);
        searchTitle(seed.title, seed.tmdbType, seed.year)
          .then((res) => {
            if (!cancelled && res?.posterPath) {
              const url = posterUrl(res.posterPath, 'md');
              if (url) resolvedPosters = { ...resolvedPosters, [k]: url };
            }
          })
          .catch(() => {});
      }
    }
  });

  onDestroy(() => {
    cancelled = true;
    abort.abort();
  });

  function rate(seed: RatingSeed, value: RatingValue) {
    const key = keyOf(seed);
    appState.setRating(key, value);
    justRatedKeys = { ...justRatedKeys, [key]: (justRatedKeys[key] ?? 0) + 1 };
    const signals = appState.state.ratingSignals[key] ?? [];
    recordSeedRating(seed, signals, value);
  }

  function setImportStatus(message: string) {
    const waiting = pendingImports - 1;
    importStatus = waiting > 0 ? `${message} (${waiting} more queued)` : message;
  }

  function onImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';

    if (pendingImports > 0) importStatus = 'Another import is still running \u2014 yours is queued.';
    pendingImports += 1;
    importQueue = importQueue
      .then(() => (cancelled ? undefined : runImport(file)))
      .catch(() => {
        if (!cancelled) setImportStatus('Import failed \u2014 please try again.');
      })
      .finally(() => {
        pendingImports -= 1;
      });
  }

  function applyImport(imported: Record<string, RatingValue>, replace = true) {
    const inProfile = replace ? new Set<string>(getProfile().history.map((h) => keyOf(h))) : null;
    const next: Record<string, RatingValue> = {};
    for (const [k, v] of Object.entries(appState.state.ratings)) {
      const ref = parseMediaKey(k);
      if (!replace || (ref && hasDeliberateRating(ref)) || inProfile?.has(k)) next[k] = v;
    }
    Object.assign(next, imported);
    appState.replaceRatings(next);
  }

  async function runImport(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) {
      setImportStatus('That file is too large to read in the browser (10 MB limit). Export your ratings CSV and try again.');
      return;
    }
    const text = await file.text();
    if (cancelled) return;

    interface ImportRow {
      title: string;
      year: number;
      stars: number;
      rating: number;
      imdbId?: string;
      tv?: boolean;
      raw: { rating: number; scaleMax: 5 | 10 };
    }

    const provider: ImportProvider = detectImportFormat(text) === 'imdb' ? 'imdb-csv' : 'letterboxd-csv';
    let rows: ImportRow[];
    let skippedNote = '';
    if (provider === 'imdb-csv') {
      const parsed = parseImdbCsv(text);
      rows = parsed.rows.slice(-IMPORT_CAP).map((r) => ({
        title: r.title,
        year: r.year,
        stars: r.stars,
        rating: r.rating,
        imdbId: r.imdbId,
        tv: r.tv,
        raw: { rating: r.rawRating, scaleMax: 10 as const },
      }));
      const n = parsed.skipped.unsupportedType + parsed.skipped.invalidRating + parsed.skipped.invalidId;
      if (n > 0) skippedNote = ` ${n} row${n === 1 ? '' : 's'} skipped (episodes, games or invalid ratings).`;
    } else {
      rows = parseLetterboxdCsv(text)
        .slice(-IMPORT_CAP)
        .map((r) => ({
          title: r.title,
          year: r.year,
          stars: r.stars,
          rating: r.rating,
          raw: { rating: r.stars, scaleMax: 5 as const },
        }));
    }

    if (rows.length === 0) {
      setImportStatus('That file didn\u2019t look like a Letterboxd ratings.csv or an IMDb ratings export (IMDb \u2192 Your Ratings \u2192 Export).');
      return;
    }

    let unmatched = 0;
    let failed = 0;
    let done = 0;

    if (!isTmdbConfigured) {
      const imported: Record<string, RatingValue> = {};
      for (const row of rows) {
        const seed = seeds.find((s) => s.title.toLowerCase() === row.title.toLowerCase() && (!row.year || s.year === row.year));
        if (!seed) {
          unmatched++;
          continue;
        }
        if (hasDeliberateRating(seed)) continue;
        imported[keyOf(seed)] = row.rating as RatingValue;
      }
      applyImport(imported);
      setImportStatus(`Matched ${Object.keys(imported).length} of ${rows.length}. Add a TMDB key to match the rest of your library.`);
      return;
    }

    type Matched = { item: CatalogItem; stars: number; raw: ImportRow['raw'] };
    const slots = Array.from({ length: rows.length }, (): Matched | null => null);
    let next = 0;
    const worker = async () => {
      while (next < rows.length && !cancelled) {
        const index = next++;
        const row = rows[index]!;
        try {
          const item = row.imdbId
            ? ((await findByImdbId(row.imdbId, row.tv === true, abort.signal)) ??
              (row.tv ? null : await findCatalogItem(row.title, row.year, abort.signal)))
            : await findCatalogItem(row.title, row.year, abort.signal);
          if (item) slots[index] = { item, stars: row.stars, raw: row.raw };
          else unmatched++;
        } catch {
          failed++;
        }
        done++;
        if (!cancelled) setImportStatus(`Matching your library\u2026 ${done} of ${rows.length}`);
      }
    };
    await Promise.all(Array.from({ length: IMPORT_CONCURRENCY }, worker));
    if (cancelled) return;

    const matched = slots.filter((m): m is Matched => m !== null);
    const replace = failed === 0 && matched.length > 0;
    const keptIds = recordImportedRatings(matched, replace, provider);

    const imported: Record<string, RatingValue> = {};
    for (const m of matched) {
      const k = keyOf(m.item);
      if (keptIds.has(k)) continue;
      if (seeds.some((s) => keyOf(s) === k)) {
        imported[k] = Math.max(1, Math.min(5, Math.round(m.stars))) as RatingValue;
      }
    }
    applyImport(imported, replace);

    const nextLib = new Set(libraryKeys);
    if (replace) {
      const inProfile = new Set<string>(getProfile().history.map((h) => keyOf(h)));
      for (const k of nextLib) {
        if (!inProfile.has(k)) nextLib.delete(k);
      }
    }
    for (const m of matched) nextLib.add(keyOf(m.item));
    libraryKeys = nextLib;

    const retryNote =
      failed > 0 ? ` ${failed} lookup${failed === 1 ? '' : 's'} failed, so your earlier import was kept \u2014 try again.` : '';
    setImportStatus(
      `Imported ${rows.length} ${provider === 'imdb-csv' ? 'titles' : 'films'} \u00b7 matched ${matched.length} \u00b7 couldn\u2019t identify ${unmatched}.${skippedNote}${retryNote}`
    );
  }

  function onContinue() {
    if (pendingImports > 0) return;
    appState.setScreen('results');
  }
</script>

<div class="screen rating">
  <div class="rating-header">
    <h2>Rate a few you know</h2>
    <p>{subtitle}</p>
    <button
      class="btn btn-ghost"
      type="button"
      onclick={() => importInputEl?.click()}
    >
      Import ratings (Letterboxd or IMDb CSV)
    </button>
    <input
      bind:this={importInputEl}
      type="file"
      accept=".csv"
      class="visually-hidden"
      aria-label="Import ratings CSV file (Letterboxd or IMDb)"
      onchange={onImportFile}
    />
    <p class="import-status" role="status" aria-live="polite">{importStatus}</p>
  </div>

  <div class="rating-grid">
    {#if !poolLoaded}
      {#each Array.from({ length: 15 }, (_, i) => i) as i (i)}
        <div class="rating-card stagger-in" style={`--stagger: ${i}`}>
          <div class="rating-poster skeleton"></div>
          <p class="rating-title skeleton-text">&nbsp;</p>
        </div>
      {/each}
    {:else}
      {#each seeds as seed, i (keyOf(seed))}
        {const key = $derived(keyOf(seed))}
        {const ratingVal = $derived(appState.state.ratings[key] ?? 0)}
        {const src = $derived(resolvedPosters[key] ?? posterUrl(seed.posterPath, 'md'))}
        <div
          class={["rating-card stagger-in", (ratingVal > 0) && "is-rated", ((justRatedKeys[key] ?? 0) > 0) && "just-rated"]}
          data-item={key}
          style={`--stagger: ${i}`}
        >
          <div class="rating-poster">
            <PosterImage {src} alt={`${seed.title} poster`} fallbackText={seed.title.slice(0, 1)} />
          </div>
          <p class="rating-title">{seed.title} ({seed.year})</p>
          <StarRating
            value={ratingVal}
            title={seed.title}
            size="md"
            includeTitleInLabel={true}
            onRate={(n) => rate(seed, n)}
          />
        </div>
      {/each}
    {/if}
  </div>

  <div class="rating-footer glass-pill">
    <span class="rating-count">{ratedCount} rated</span>
    <button class="btn btn-primary" type="button" disabled={!canContinue} onclick={onContinue}>
      {pendingImports > 0 ? 'Importing your library\u2026' : CONTINUE_LABEL}
    </button>
  </div>
</div>
