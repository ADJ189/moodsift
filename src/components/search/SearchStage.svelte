<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { applyContentFilters } from '../../lib/content-filters';
  import { probeRuntimeHealth } from '../../lib/health';
  import { keyOf } from '../../lib/media-key';
  import { historyAsCatalogItems } from '../../lib/profile';
  import { isPersonalizationPaused } from '../../lib/profile';
  import { parseNaturalQuery, type ParsedSearchChip, type SearchSort } from '../../lib/query-parser';
  import { safeGet, safeSet } from '../../lib/storage';
  import type { RichCatalogItem } from '../../lib/taste/spec';
  import { showToast } from '../../lib/toast';
  import {
    discoverByFacets,
    getCredits,
    getDirectorWork,
    getGenreList,
    getPersonBestWork,
    getPersonDetails,
    getSimilarTitles,
    getTitleDetails,
    getTitleEnrichment,
    personImageUrl,
    posterUrl,
    resolveGenreIdsForType,
    searchDirectors,
    searchMulti,
    searchPeople,
    tmdbDetailsUrl,
    TV_HORROR_KEYWORD_ID,
    type TmdbGenreOption,
  } from '../../lib/tmdb';
  import type { CatalogItem, Credits, PersonDetails, PersonSummary, RatingValue } from '../../lib/types';
  import { fuzzyMatchBatch } from '../../lib/wasm/coreBridge';
  import { appState } from '../../state/app.svelte';
  import { profileState } from '../../state/profile.svelte';
  import CreditsRail from '../ui/CreditsRail.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import StarRating from '../ui/StarRating.svelte';
  import WatchedButton from '../ui/WatchedButton.svelte';
  import WatchlistButton from '../ui/WatchlistButton.svelte';
  import WatchProviders from '../ui/WatchProviders.svelte';
  import SeriesTrajectoryTeaser from '../series/SeriesTrajectoryTeaser.svelte';
  import FacetSidebar from './FacetSidebar.svelte';
  import ResultShelves from './ResultShelves.svelte';
  import SearchEmptyState from './SearchEmptyState.svelte';
  import SearchFilterBar from './SearchFilterBar.svelte';
  import SearchInput from './SearchInput.svelte';
  import SentenceFilterBar from './SentenceFilterBar.svelte';

  const RECENT_KEY = 'cinematch-recent-searches:v1';
  const MAX_RECENT = 6;

  type Phase = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'offline' | 'config-error';

  let query = $state('');
  let format = $state<'both' | 'movie' | 'tv'>('both');
  let selectedGenreIds = $state<number[]>([]);
  let genreMatch = $state<'any' | 'all'>('all');
  let yearFrom = $state('');
  let yearTo = $state('');
  let minRating = $state(0);
  let minVotes = $state(0);
  let maxRuntimeMin = $state(0);
  let language = $state('');
  let sort = $state<SearchSort>('relevance');
  let selectedDirector = $state<PersonSummary | null>(null);
  let selectedCast = $state<PersonSummary | null>(null);

  let movieGenres = $state<TmdbGenreOption[]>([]);
  let tvGenres = $state<TmdbGenreOption[]>([]);
  let genresReady: Promise<void> | null = null;
  const genres = $derived.by(() => {
    const seen = new Set<string>();
    const out: TmdbGenreOption[] = [];
    for (const g of [...movieGenres, ...tvGenres]) {
      const k = g.name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(g);
    }
    return out;
  });
  let phase = $state<Phase>('idle');
  let errorMessage = $state('');
  let titles = $state<CatalogItem[]>([]);
  let people = $state<PersonSummary[]>([]);
  let localMatches = $state<CatalogItem[]>([]);
  let recentSearches = $state<string[]>(loadRecents());

  let detailTitle = $state<CatalogItem | null>(null);
  let detailCredits = $state<Credits | null>(null);
  let detailSimilar = $state<CatalogItem[]>([]);
  let detailPerson = $state<PersonDetails | null>(null);
  let detailDirected = $state<CatalogItem[]>([]);
  let detailWork = $state<CatalogItem[]>([]);
  let inputEl = $state<HTMLInputElement | null>(null);

  let reqToken = 0;
  let activeAbort: AbortController | null = null;
  // Refine sheet starts collapsed so the Concept B Top Shelf + poster shelves own the viewport.
  let facetsOpen = $state(false);

  const parsed = $derived(parseNaturalQuery(query));
  const selectedGenreObjects = $derived(
    selectedGenreIds
      .map((id) => genres.find((g) => g.id === id))
      .filter((g): g is TmdbGenreOption => Boolean(g))
  );
  const hasActiveFacets = $derived(
    format !== 'both' ||
      selectedGenreIds.length > 0 ||
      Boolean(yearFrom || yearTo) ||
      minRating > 0 ||
      minVotes > 0 ||
      maxRuntimeMin > 0 ||
      Boolean(language) ||
      sort !== 'relevance' ||
      Boolean(selectedDirector) ||
      Boolean(selectedCast)
  );
  const heroTitle = $derived(titles.length > 0 ? titles[0]! : null);
  const ratingsByKey = $derived.by(() => {
    const map: Record<string, RatingValue | undefined> = {};
    for (const item of titles) map[keyOf(item)] = profileState.ratingFor(item);
    for (const item of localMatches) map[keyOf(item)] = profileState.ratingFor(item);
    for (const item of detailSimilar) map[keyOf(item)] = profileState.ratingFor(item);
    for (const item of detailDirected) map[keyOf(item)] = profileState.ratingFor(item);
    for (const item of detailWork) map[keyOf(item)] = profileState.ratingFor(item);
    if (detailTitle) map[keyOf(detailTitle)] = profileState.ratingFor(detailTitle);
    return map;
  });

  function onRateSearch(item: CatalogItem, value: RatingValue) {
    profileState.rateItem(item, value, 'search');
    void getTitleEnrichment(item.id, item.tmdbType).then((meta) => {
      if (meta) profileState.enrichItem(item, meta);
    });
    const paused = isPersonalizationPaused();
    showToast(
      paused
        ? `Saved ${value}★ for ${item.title}. Taste Memory is paused, so picks won’t change yet.`
        : `Saved ${value}★ for ${item.title} — Taste v2 & v3 will learn from this.`
    );
  }

  function loadRecents(): string[] {
    try {
      const raw = JSON.parse(safeGet(RECENT_KEY) ?? '[]') as unknown;
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
    } catch {
      return [];
    }
  }

  function saveRecent(raw: string) {
    const clean = raw.trim().slice(0, 120);
    if (!clean) return;
    recentSearches = [clean, ...recentSearches.filter((x) => x !== clean)].slice(0, MAX_RECENT);
    safeSet(RECENT_KEY, JSON.stringify(recentSearches));
  }

  function clearRecents() {
    recentSearches = [];
    safeSet(RECENT_KEY, '[]');
  }

  function clearDetail() {
    detailTitle = null;
    detailCredits = null;
    detailSimilar = [];
    detailPerson = null;
    detailDirected = [];
    detailWork = [];
  }

  function syncUrl() {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    if (query.trim()) sp.set('q', query.trim());
    if (format !== 'both') sp.set('type', format);
    if (selectedGenreIds.length > 0) sp.set('genres', selectedGenreIds.join(','));
    if (selectedGenreIds.length > 1 && genreMatch === 'any') sp.set('gmatch', 'any');
    if (yearFrom) sp.set('from', yearFrom);
    if (yearTo) sp.set('to', yearTo);
    if (minRating > 0) sp.set('rating', String(minRating));
    if (minVotes > 0) sp.set('votes', String(minVotes));
    if (maxRuntimeMin > 0) sp.set('runtime', String(maxRuntimeMin));
    if (language) sp.set('lang', language);
    if (sort !== 'relevance') sp.set('sort', sort);
    if (selectedDirector) sp.set('director', String(selectedDirector.id));
    if (selectedCast) sp.set('cast', String(selectedCast.id));
    const qs = sp.toString();
    const target = qs ? `/search?${qs}` : '/search';
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, '', target);
    }
  }

  function hydrateFromUrl() {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const q = sp.get('q');
    if (q) query = q.slice(0, 200);
    const t = sp.get('type');
    if (t === 'movie' || t === 'tv') format = t;
    const g = sp.get('genres');
    if (g) selectedGenreIds = g.split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
    if (sp.get('gmatch') === 'any') genreMatch = 'any';
    yearFrom = sp.get('from') ?? '';
    yearTo = sp.get('to') ?? '';
    minRating = Number(sp.get('rating') ?? 0) || 0;
    minVotes = Number(sp.get('votes') ?? 0) || 0;
    maxRuntimeMin = Number(sp.get('runtime') ?? 0) || 0;
    language = sp.get('lang') ?? '';
    const s = sp.get('sort');
    if (s === 'rating' || s === 'year' || s === 'popularity' || s === 'votes') sort = s;
  }

  async function runLocalFuzzy(text: string, token: number) {
    if (!text.trim()) {
      localMatches = [];
      return;
    }
    const historyItems = historyAsCatalogItems().map((h) => h.item);
    if (historyItems.length === 0) {
      localMatches = [];
      return;
    }
    const scores = await fuzzyMatchBatch(text, historyItems.map((i) => i.title));
    if (token !== reqToken) return;
    localMatches = historyItems
      .map((item, idx) => ({ item, score: scores[idx] ?? 0 }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((x) => x.item);
  }

  async function runSearch(saveToRecent = false) {
    clearDetail();
    syncUrl();
    activeAbort?.abort();
    const token = ++reqToken;
    const controller = new AbortController();
    activeAbort = controller;

    const p = parsed;
    const hasQuery = Boolean(query.trim());
    if (!hasQuery && !hasActiveFacets) {
      phase = 'idle';
      titles = [];
      people = [];
      localMatches = [];
      return;
    }

    if (saveToRecent && hasQuery) saveRecent(query);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      phase = 'offline';
      void runLocalFuzzy(p.text || query, token);
      return;
    }

    phase = 'loading';
    errorMessage = '';
    void runLocalFuzzy(p.text || query, token);

    try {
      const health = await probeRuntimeHealth();
      if (token !== reqToken) return;
      if (health.ok && !health.tmdbConfigured) {
        phase = 'config-error';
        return;
      }
      let dirId = selectedDirector?.id;
      let castId = selectedCast?.id;
      if (!dirId && p.director) {
        const hits = await searchDirectors(p.director, controller.signal);
        if (hits[0]) {
          dirId = hits[0].id;
          selectedDirector = hits[0];
        }
      }
      if (!castId && p.cast) {
        const hits = await searchPeople(p.cast, controller.signal);
        if (hits[0]) {
          castId = hits[0].id;
          selectedCast = hits[0];
        }
      }

      if (genresReady) await genresReady;
      if (token !== reqToken) return;

      const selectedGenreNames = selectedGenreIds
        .map((id) => genres.find((g) => g.id === id)?.name.toLowerCase())
        .filter((n): n is string => Boolean(n));
      const allIncludeNames = [...new Set([...selectedGenreNames, ...p.includeGenres])];
      const includeMovieIds = resolveGenreIdsForType(allIncludeNames, movieGenres);
      const includeTvIds = resolveGenreIdsForType(
        allIncludeNames.filter((g) => g !== 'horror'),
        tvGenres
      );
      const excludeMovieIds = resolveGenreIdsForType(p.excludeGenres, movieGenres);
      const excludeTvIds = resolveGenreIdsForType(
        p.excludeGenres.filter((g) => g !== 'horror'),
        tvGenres
      );
      const tvHorrorRequested = allIncludeNames.includes('horror');
      const effMaxRuntime = p.maxRuntimeMin ?? (maxRuntimeMin > 0 ? maxRuntimeMin : undefined);
      const effMinVotes = p.minVotes ?? (minVotes > 0 ? minVotes : undefined);
      const effFamilySafe = Boolean(p.familySafe);

      const useDiscover =
        Boolean(dirId || castId || selectedGenreIds.length > 0 || p.includeGenres.length > 0 || p.excludeGenres.length > 0 || p.yearFrom || p.yearTo || p.minRating !== undefined || p.minVotes !== undefined || p.maxRuntimeMin || p.language || p.sort || effFamilySafe || hasActiveFacets) &&
        !p.text;

      if (useDiscover) {
        let results = await discoverByFacets(
          {
            format: p.format ?? format,
            genreIdsByType: { movie: includeMovieIds, tv: includeTvIds },
            genreMatch,
            excludeGenreIdsByType: { movie: excludeMovieIds, tv: excludeTvIds },
            keywordsByType: tvHorrorRequested ? { tv: [TV_HORROR_KEYWORD_ID] } : undefined,
            familySafe: effFamilySafe,
            directorId: dirId,
            castId,
            yearFrom: p.yearFrom ?? p.year ?? (yearFrom ? Number(yearFrom) : undefined),
            yearTo: p.yearTo ?? p.year ?? (yearTo ? Number(yearTo) : undefined),
            minRating: p.minRating ?? (minRating > 0 ? minRating : undefined),
            minVotes: effMinVotes,
            maxRuntimeMin: effMaxRuntime,
            language: p.language ?? (language || undefined),
            sort: p.sort ?? sort,
          },
          controller.signal
        );
        if (token !== reqToken) return;
        if (p.excludeGenres.includes('horror')) {
          results = results.filter((i) => !i.genres.includes('horror'));
        }
        if (effFamilySafe) {
          results = await enrichAndApplyContentFilters(results, { familySafeOnly: true, maxRuntimeMin: effMaxRuntime }, controller.signal);
          if (token !== reqToken) return;
        }
        titles = results;
        people = [];
        phase = results.length > 0 ? 'ready' : 'empty';
      } else {
        const text = p.text || query.trim();
        const [titleRes, peopleRes] = await Promise.all([
          searchMulti(text, controller.signal),
          searchPeople(text, controller.signal),
        ]);
        if (token !== reqToken) return;
        const activeFormat = p.format ?? format;
        let filtered = titleRes.filter((item) => activeFormat === 'both' || item.tmdbType === activeFormat);
        const effMinRating = p.minRating ?? (minRating > 0 ? minRating : 0);
        if (effMinRating > 0) filtered = filtered.filter((i) => i.voteAverage >= effMinRating);
        if (effMinVotes && effMinVotes > 0) filtered = filtered.filter((i) => i.voteCount >= effMinVotes);
        const effFrom = p.yearFrom ?? p.year ?? (yearFrom ? Number(yearFrom) : 0);
        const effTo = p.yearTo ?? p.year ?? (yearTo ? Number(yearTo) : 0);
        if (effFrom > 0) filtered = filtered.filter((i) => !i.year || i.year >= effFrom);
        if (effTo > 0) filtered = filtered.filter((i) => !i.year || i.year <= effTo);
        const effLang = p.language ?? language;
        if (effLang) filtered = filtered.filter((i) => i.language === effLang);
        if (allIncludeNames.length > 0) {
          filtered = filtered.filter((i) => {
            const ids = i.tmdbType === 'tv' ? includeTvIds : includeMovieIds;
            const have = new Set(i.genreIds);
            const hasGenreName = (name: string) => i.genres.includes(name as never);
            if (genreMatch === 'any') {
              return ids.some((id) => have.has(id)) || allIncludeNames.some(hasGenreName);
            }
            return allIncludeNames.every((name) => {
              const nameIds = resolveGenreIdsForType([name], i.tmdbType === 'tv' ? tvGenres : movieGenres);
              return nameIds.some((id) => have.has(id)) || hasGenreName(name);
            });
          });
        }
        if (p.excludeGenres.length > 0) {
          filtered = filtered.filter((i) => {
            const ids = i.tmdbType === 'tv' ? excludeTvIds : excludeMovieIds;
            const have = new Set(i.genreIds);
            if (ids.some((id) => have.has(id))) return false;
            if (p.excludeGenres.some((g) => i.genres.includes(g as never))) return false;
            return true;
          });
        }
        if (effFamilySafe || (effMaxRuntime !== undefined && effMaxRuntime > 0)) {
          filtered = await enrichAndApplyContentFilters(
            filtered,
            { familySafeOnly: effFamilySafe, maxRuntimeMin: effMaxRuntime },
            controller.signal,
          );
          if (token !== reqToken) return;
        }
        const effSort = p.sort ?? sort;
        if (effSort === 'rating') filtered = [...filtered].sort((a, b) => b.voteAverage - a.voteAverage);
        else if (effSort === 'year') filtered = [...filtered].sort((a, b) => b.year - a.year);
        else if (effSort === 'votes') filtered = [...filtered].sort((a, b) => b.voteCount - a.voteCount);
        else if (effSort === 'popularity') filtered = [...filtered].sort((a, b) => b.popularity - a.popularity);

        titles = filtered;
        people = peopleRes.slice(0, 8);
        phase = filtered.length + peopleRes.length > 0 ? 'ready' : 'empty';
      }
    } catch (err) {
      if (token !== reqToken) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'Search failed.';
      if (msg.includes('503')) phase = 'config-error';
      else {
        errorMessage = msg;
        phase = 'error';
      }
    }
  }

  async function enrichAndApplyContentFilters(
    items: CatalogItem[],
    spec: { familySafeOnly?: boolean; maxRuntimeMin?: number },
    signal: AbortSignal,
  ): Promise<CatalogItem[]> {
    const targets = items.slice(0, 20);
    let next = 0;
    const worker = async () => {
      while (next < targets.length && !signal.aborted) {
        const entry = targets[next++]!;
        if (entry.certification && entry.runtimeMin) continue;
        const meta = await getTitleEnrichment(entry.id, entry.tmdbType, signal).catch(() => null);
        if (!meta) continue;
        if (meta.certification && !entry.certification) entry.certification = meta.certification;
        if (meta.runtimeMin && !entry.runtimeMin) entry.runtimeMin = meta.runtimeMin;
        if (meta.genreIds.length > 0 && entry.genreIds.length === 0) entry.genreIds = meta.genreIds;
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, targets.length) }, worker));
    const allowed = new Set(
      applyContentFilters(targets as unknown as RichCatalogItem[], spec).map((r) => keyOf(r))
    );
    return targets.filter((i) => allowed.has(keyOf(i)));
  }

  async function openTitle(item: CatalogItem) {
    clearDetail();
    detailTitle = item;
    appState.setActiveSearchTarget({ kind: 'title', tmdbType: item.tmdbType, id: item.id });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
    const [credits, similar] = await Promise.all([
      getCredits(item.id, item.tmdbType).catch(() => null),
      getSimilarTitles(item.id, item.tmdbType).catch(() => []),
    ]);
    if (detailTitle && keyOf(detailTitle) === keyOf(item)) {
      detailCredits = credits;
      detailSimilar = similar.slice(0, 12);
    }
  }

  async function openPerson(person: PersonSummary) {
    clearDetail();
    appState.setActiveSearchTarget({ kind: 'person', id: person.id });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
    const [details, directed, best] = await Promise.all([
      getPersonDetails(person.id).catch(() => null),
      getDirectorWork(person.id, 18).catch(() => []),
      getPersonBestWork(person.id, 12).catch(() => []),
    ]);
    const validDetails = details && typeof details.name === 'string' && details.name.trim() ? details : null;
    detailPerson = validDetails ?? { ...person, biography: '', birthday: null, placeOfBirth: null };
    detailDirected = directed;
    const dirKeys = new Set(directed.map((d) => keyOf(d)));
    detailWork = best.filter((b) => !dirKeys.has(keyOf(b)));
  }

  function removeChip(id: string) {
    if (id === 'director-id') selectedDirector = null;
    else if (id === 'cast-id') selectedCast = null;
    else if (id === 'family') query = query.replace(/\bfamily[- ]?(?:friendly|safe)\b/gi, '').trim();
    else if (id === 'rt-max') query = query.replace(/\bruntime(?:<=|:|<)\d{1,3}m?\b|\bunder\s+\d{1,3}\s*(?:m|min|mins|h|hr|hrs)\b/gi, '').trim();
    else if (id.startsWith('ex-')) {
      const g = id.slice(3);
      query = query.replace(new RegExp(`-genre:${g}\\b|\\b(?:no|not|without)\\s+${g}\\b`, 'gi'), '').trim();
    } else query = query.replace(/\S+/g, (tok) => (tok.toLowerCase().includes(id.split('-')[0] ?? '') ? '' : tok)).trim();
    query = query.replace(/\s+/g, ' ').trim();
    void runSearch();
  }

  function clearAllFilters() {
    format = 'both';
    selectedGenreIds = [];
    genreMatch = 'all';
    yearFrom = '';
    yearTo = '';
    minRating = 0;
    minVotes = 0;
    maxRuntimeMin = 0;
    language = '';
    sort = 'relevance';
    selectedDirector = null;
    selectedCast = null;
    query = '';
    clearDetail();
    phase = 'idle';
    titles = [];
    people = [];
    syncUrl();
  }

  $effect(() => {
    const pending = appState.state.pendingSearchTarget;
    if (!pending) return;
    appState.clearPendingSearchTarget();
    if (pending.kind === 'title') {
      void getTitleDetails(pending.id, pending.tmdbType).then((t) => {
        if (t) void openTitle(t);
      });
    } else if (pending.kind === 'person') {
      void getPersonDetails(pending.id).then((p) => {
        if (p) void openPerson(p);
      });
    } else if (pending.kind === 'query') {
      query = pending.query;
      void runSearch(true);
    }
  });

  onMount(() => {
    genresReady = Promise.all([
      getGenreList('movie')
        .then((list) => { movieGenres = list; })
        .catch(() => {}),
      getGenreList('tv')
        .then((list) => { tvGenres = list; })
        .catch(() => {}),
    ]).then(() => undefined);

    hydrateFromUrl();
    if (appState.state.pendingSearchTarget) return;
    if (query.trim() || hasActiveFacets) {
      void runSearch();
    } else {
      inputEl?.focus({ preventScroll: true });
    }
  });

  function onStageKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === 'Escape') {
      if (detailTitle || detailPerson) {
        e.preventDefault();
        clearDetail();
        inputEl?.focus({ preventScroll: true });
      } else if (query.trim()) {
        e.preventDefault();
        query = '';
        void runSearch();
        inputEl?.focus({ preventScroll: true });
      }
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !detailTitle && !detailPerson) {
      const tiles = [...document.querySelectorAll<HTMLElement>('#search-stage-results .search-focus-tile')];
      if (tiles.length === 0) return;
      const curIdx = tiles.indexOf(document.activeElement as HTMLElement);
      if (document.activeElement === inputEl && e.key === 'ArrowDown') {
        e.preventDefault();
        tiles[0]?.focus();
      } else if (curIdx !== -1) {
        e.preventDefault();
        const nextIdx = e.key === 'ArrowDown' ? (curIdx + 1) % tiles.length : curIdx - 1;
        if (nextIdx < 0) inputEl?.focus();
        else tiles[nextIdx]?.focus();
      }
    }
  }

  onDestroy(() => {
    activeAbort?.abort();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class={['screen search-stage', (detailTitle || detailPerson) && 'has-detail']} aria-label="Search catalog" onkeydown={onStageKeydown}>
  <header class="search-stage-head">
    <h1 tabindex="-1">Search</h1>
    <button
      type="button"
      class="btn btn-ghost toolbar-btn search-facet-toggle"
      aria-expanded={facetsOpen}
      onclick={() => (facetsOpen = !facetsOpen)}
    >
      {facetsOpen ? 'Hide filters' : 'Show filters'}
    </button>
  </header>

  <SearchInput
    bind:value={query}
    loading={phase === 'loading'}
    {recentSearches}
    onSubmit={() => void runSearch(true)}
    onSelectRecent={(q) => {
      query = q;
      void runSearch(true);
    }}
    onClearRecent={clearRecents}
    onInputEl={(el) => (inputEl = el)}
  />

  <SentenceFilterBar
    {format}
    genreNames={selectedGenreObjects}
    {genreMatch}
    {yearFrom}
    {yearTo}
    {sort}
    chips={parsed.chips as ParsedSearchChip[]}
    activeDirectorName={selectedDirector?.name ?? null}
    activeCastName={selectedCast?.name ?? null}
    hasActiveFilters={hasActiveFacets}
    onRemoveChip={removeChip}
    onResetFormat={() => {
      format = 'both';
      void runSearch();
    }}
    onRemoveGenre={(id) => {
      selectedGenreIds = selectedGenreIds.filter((g) => g !== id);
      void runSearch();
    }}
    onResetYear={() => {
      yearFrom = '';
      yearTo = '';
      void runSearch();
    }}
    onClearAll={clearAllFilters}
  />

  <SearchFilterBar
    bind:format
    bind:selectedGenreIds
    bind:genreMatch
    bind:sort
    {genres}
    yearActive={Boolean(yearFrom || yearTo)}
    peopleActive={Boolean(selectedDirector || selectedCast)}
    refineOpen={facetsOpen}
    hasActiveFilters={hasActiveFacets}
    onApply={() => void runSearch()}
    onToggleRefine={() => (facetsOpen = !facetsOpen)}
    onClearAll={clearAllFilters}
  />

  <div class="search-stage-stack">
    {#if facetsOpen}
      <div class="search-refine-sheet">
        <FacetSidebar
          bind:format
          bind:selectedGenreIds
          bind:yearFrom
          bind:yearTo
          bind:minRating
          bind:minVotes
          bind:maxRuntimeMin
          bind:language
          bind:sort
          {genres}
          bind:selectedDirector
          bind:selectedCast
          onApply={() => void runSearch()}
        />
      </div>
    {/if}

    <div class="search-stage-main">
      {#if detailTitle}
        <article class="search-detail-view">
          <button type="button" class="btn-text" onclick={clearDetail}>← Back to results</button>
          <div class="search-detail-hero">
            <div class="search-detail-poster">
              <PosterImage src={posterUrl(detailTitle.posterPath, 'lg')} alt="" fallbackText={detailTitle.title} />
            </div>
            <div>
              <h2>{detailTitle.title}</h2>
              <p class="search-hero-meta">
                {detailTitle.year || '—'} / {detailTitle.tmdbType === 'tv' ? 'TV Series' : 'Movie'}
                {#if detailTitle.voteCount > 0} / TMDB {detailTitle.voteAverage.toFixed(1)} ({detailTitle.voteCount.toLocaleString()} votes){/if}
              </p>
              <p>{detailTitle.overview}</p>
              <SeriesTrajectoryTeaser
                tmdbId={detailTitle.id}
                tmdbType={detailTitle.tmdbType}
                title={detailTitle.title}
                onOpenEpisodes={detailTitle.tmdbType === 'tv'
                  ? () => appState.openEpisodes(detailTitle!.id, 'search')
                  : undefined}
              />
              <div class="search-detail-actions">
                <WatchedButton item={detailTitle} />
                <WatchlistButton item={detailTitle} />
                <a class="btn btn-ghost" href={tmdbDetailsUrl(detailTitle.id, detailTitle.tmdbType)} target="_blank" rel="noopener">
                  View on TMDB
                </a>
                <div class="search-card-rating">
                  <StarRating
                    value={ratingsByKey[keyOf(detailTitle)] ?? 0}
                    title={detailTitle.title}
                    itemKey={keyOf(detailTitle)}
                    size="sm"
                    includeTitleInLabel={true}
                    onRate={(v) => onRateSearch(detailTitle!, v)}
                    onClear={(ratingsByKey[keyOf(detailTitle)] ?? 0) > 0 ? () => profileState.unrateItem(detailTitle!) : undefined}
                  />
                </div>
              </div>
              <WatchProviders id={detailTitle.id} tmdbType={detailTitle.tmdbType} />
            </div>
          </div>
          {#if detailCredits}
            <CreditsRail
              credits={detailCredits}
              onPersonClick={(personId) => {
                void openPerson({ id: personId, name: 'Loading…', profilePath: null, knownForDepartment: '' });
              }}
            />
          {/if}
          {#if detailSimilar.length > 0}
            <ResultShelves
              titles={detailSimilar}
              people={[]}
              {ratingsByKey}
              titlesHeading="Similar titles"
              headingLevel={3}
              onSelectTitle={(t) => void openTitle(t)}
              onSelectPerson={(p) => void openPerson(p)}
              onRateTitle={onRateSearch}
            />
          {/if}
        </article>
      {:else if detailPerson}
        <article class="search-detail-view">
          <button type="button" class="btn-text" onclick={clearDetail}>← Back to results</button>
          <div class="search-detail-hero">
            <div class="search-person-avatar lg">
              {#if detailPerson.profilePath}
                <img src={personImageUrl(detailPerson.profilePath) ?? ''} alt="" />
              {:else}
                <span aria-hidden="true">{(detailPerson.name || '?').charAt(0).toUpperCase()}</span>
              {/if}
            </div>
            <div>
              <h2>{detailPerson.name}</h2>
              <p class="search-hero-meta">{detailPerson.knownForDepartment}{detailPerson.birthday ? ` / Born ${detailPerson.birthday}` : ''}</p>
              {#if detailPerson.biography}<p>{detailPerson.biography.slice(0, 600)}</p>{/if}
            </div>
          </div>
          {#if detailDirected.length > 0}
            <h3>Directed by {detailPerson.name} ({detailDirected.length})</h3>
            <ResultShelves titles={detailDirected} people={[]} {ratingsByKey} titlesHeading={null} onSelectTitle={(t) => void openTitle(t)} onSelectPerson={(p) => void openPerson(p)} onRateTitle={onRateSearch} />
          {/if}
          {#if detailWork.length > 0}
            <h3>Other notable work</h3>
            <ResultShelves titles={detailWork} people={[]} {ratingsByKey} titlesHeading={null} onSelectTitle={(t) => void openTitle(t)} onSelectPerson={(p) => void openPerson(p)} onRateTitle={onRateSearch} />
          {/if}
        </article>
      {:else if phase === 'ready' || (phase === 'loading' && localMatches.length > 0)}
        <ResultShelves
          {titles}
          {people}
          {localMatches}
          {heroTitle}
          {ratingsByKey}
          highlightQuery={parsed.text || parsed.cast || parsed.director || query}
          onSelectTitle={(t) => void openTitle(t)}
          onSelectPerson={(p) => void openPerson(p)}
          onRateTitle={onRateSearch}
        />
        {#if phase === 'loading'}
          <p class="search-streaming-note" role="status" aria-live="polite">Loading live catalog matches…</p>
        {/if}
      {:else}
        <SearchEmptyState {phase} {errorMessage} onRetry={() => void runSearch()} onClearFilters={clearAllFilters} />
      {/if}
    </div>
  </div>
</section>
