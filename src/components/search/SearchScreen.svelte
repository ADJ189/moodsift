<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { subscribeAiMode } from '../../lib/ai-settings';
  import { applyContentFilters } from '../../lib/content-filters';
  import { hasRating } from '../../lib/card-format';
  import { ICON } from '../../lib/icons';
  import { resolveExternalLink } from '../../lib/link-resolver';
  import { describeLlm, enableLocalAi, generateExplanation, getLlmStatus, subscribeLlm } from '../../lib/llm';
  import { keyOf } from '../../lib/media-key';
  import { recordRating } from '../../lib/profile';
  import { parseNaturalQuery, type ParsedSearchQuery } from '../../lib/query-parser';
  import { extractExpandedGenres } from '../../lib/taste/features';
  import type { ExpandedGenre, RichCatalogItem } from '../../lib/taste/spec';
  import {
    backdropUrl,
    findByImdbId,
    findPersonByImdbId,
    getCredits,
    getPersonBestWork,
    getPersonDetails,
    getSimilarTitles,
    getTitleDetails,
    personImageUrl,
    posterUrl,
    searchMulti,
    searchPeople,
    tmdbDetailsUrl,
    TmdbUnavailableError,
  } from '../../lib/tmdb';
  import type {
    CatalogItem,
    Credits,
    PersonDetails,
    PersonSummary,
    RatingValue,
    ScoredItem,
  } from '../../lib/types';
  import { appState } from '../../state/app.svelte';
  import { appearanceState } from '../../state/appearance.svelte';
  import { uiState } from '../../state/ui.svelte';
  import PosterShelf from '../cards/PosterShelf.svelte';
  import TitleCard from '../cards/TitleCard.svelte';
  import CreditsRail from '../ui/CreditsRail.svelte';
  import Icon from '../ui/Icon.svelte';
  import PosterImage from '../ui/PosterImage.svelte';
  import WatchProviders from '../ui/WatchProviders.svelte';

  const SEARCH_DEBOUNCE_MS = 200;
  const MIN_QUERY = 2;
  const LISTBOX_ID = 'search-suggestions';
  const AI_LIMIT = 8;
  const SEARCH_SVG = `<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8.6" cy="8.6" r="5.6" stroke="currentColor" stroke-width="1.6"/><path d="M17 17l-4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

  type Phase = 'idle' | 'loading' | 'ready' | 'error';
  type Category = 'all' | 'movie' | 'tv' | 'people';
  type DetailView =
    | { kind: 'none' }
    | { kind: 'loading'; message: string }
    | { kind: 'message'; message: string }
    | { kind: 'error'; message: string; retry: () => void }
    | { kind: 'person'; person: PersonDetails; work: ScoredItem[] }
    | { kind: 'title'; source: CatalogItem; similar: ScoredItem[]; failed: boolean; credits: Credits | null };

  function toSimilarItem(item: CatalogItem, source: CatalogItem): ScoredItem {
    const shared = item.genres.filter((g) => source.genres.includes(g));
    const reasons: string[] = [];
    if (shared.length > 0) reasons.push(`Shares ${shared.join(', ')} with ${source.title}`);
    if (item.voteAverage >= 7) reasons.push(`Well-rated: ${item.voteAverage.toFixed(1)}/10 on TMDB`);
    if (reasons.length === 0) reasons.push(`From TMDB's own recommendations for ${source.title}`);
    const overlapPct = source.genres.length > 0 ? Math.round((shared.length / source.genres.length) * 100) : 0;
    return {
      ...item,
      matchPct: overlapPct,
      rankPct: overlapPct,
      score: overlapPct,
      fit: 'good',
      reasons,
      matchedTags: shared.slice(0, 4),
    };
  }

  function toSearchItem(item: CatalogItem): ScoredItem {
    return { ...item, matchPct: 0, rankPct: 0, score: 0, fit: 'good', reasons: [], matchedTags: [] };
  }

  function truncatePerson(text: string): string {
    return text.length <= 600 ? text : `${text.slice(0, text.lastIndexOf(' ', 600))}\u2026`;
  }

  function truncateOverview(text: string): string {
    return text.length > 240 ? `${text.slice(0, text.lastIndexOf(' ', 240))}\u2026` : text;
  }

  let cancelled = false;
  let debounceTimer: number | null = null;
  let searchToken = 0;
  let detailToken = 0;
  let searchAbort: AbortController | null = null;
  let aiRun = 0;
  let aiWasReady = getLlmStatus() === 'ready';
  let ignoreHoverUntil = 0;
  let lastPointerX = Number.NaN;
  let lastPointerY = Number.NaN;

  function onOptionPointerMove(optIdx: number, e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    const moved = e.clientX !== lastPointerX || e.clientY !== lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (!moved || performance.now() < ignoreHoverUntil) return;
    if (activeIdx !== optIdx) setActive(optIdx, false);
  }

  let inputValue = $state('');
  let phase = $state<Phase>('idle');
  let currentQuery = $state('');
  let titles = $state<CatalogItem[]>([]);
  let people = $state<PersonSummary[]>([]);
  let panelOpen = $state(false);
  let fullOpen = $state(false);
  let category = $state<Category>('all');
  let activeIdx = $state(-1);
  let detail = $state<DetailView>({ kind: 'none' });
  let resultRatings = $state<Record<string, RatingValue>>({});
  let aiReasons = $state<Record<string, string>>({});
  let llmTick = $state(0);
  let scrollTabIndex = $state<number | undefined>(undefined);
  let parsedLinkNote = $state<string | null>(null);
  let dismissedChipIds = $state<string[]>([]);
  let dismissedForQuery = $state('');

  let inputEl = $state<HTMLInputElement | null>(null);
  let fieldEl = $state<HTMLElement | null>(null);
  let fullHostEl = $state<HTMLElement | null>(null);
  let panelScrollEl = $state<HTMLElement | null>(null);

  const searchType = $derived(appearanceState.prefs.searchType);
  const validPhase = $derived(phase !== 'idle');
  const showFull = $derived(validPhase && (searchType === 'full-page' || fullOpen));
  const variant = $derived(searchType === 'full-page' ? 'grouped' : searchType);

  const visiblePanelTitles = $derived(titles.slice(0, variant === 'compact' ? 6 : 8));
  const visiblePanelPeople = $derived(people.slice(0, variant === 'compact' ? 3 : 4));

  const flatOptions = $derived.by(() => {
    const out: ({ kind: 'title'; item: CatalogItem } | { kind: 'person'; person: PersonSummary })[] = [];
    for (const item of visiblePanelTitles) out.push({ kind: 'title', item });
    for (const person of visiblePanelPeople) out.push({ kind: 'person', person });
    return out;
  });

  const announcement = $derived.by(() => {
    if (phase === 'loading') return 'Searching\u2026';
    if (phase === 'ready') {
      return titles.length + people.length === 0
        ? 'Nothing found for that search.'
        : `${titles.length} title${titles.length === 1 ? '' : 's'} and ${people.length} ${people.length === 1 ? 'person' : 'people'} found.`;
    }
    return '';
  });

  const expandedPreview = $derived.by(() => {
    if (variant !== 'expanded' || flatOptions.length === 0) return null;
    return flatOptions[activeIdx] ?? flatOptions[0] ?? null;
  });

  const activeDescendant = $derived(
    panelOpen && activeIdx >= 0 && flatOptions[activeIdx] ? `${LISTBOX_ID}-o${activeIdx}` : undefined
  );

  const fullCounts = $derived.by(() => {
    const movies = titles.filter((m) => m.type === 'movie');
    const shows = titles.filter((m) => m.type === 'series');
    const all: [Category, string, number][] = [
      ['all', 'All', titles.length + people.length],
      ['movie', 'Movies', movies.length],
      ['tv', 'TV Shows', shows.length],
      ['people', 'People', people.length],
    ];
    return {
      movies,
      shows,
      available: all.filter(([id, , n]) => id === 'all' || n > 0),
    };
  });

  const activeCategory = $derived(
    fullCounts.available.some(([id]) => id === category) ? category : 'all'
  );

  const fullVisibleTitles = $derived(
    activeCategory === 'movie' ? fullCounts.movies : activeCategory === 'tv' ? fullCounts.shows : titles
  );

  const aiView = $derived.by(() => {
    void llmTick;
    return describeLlm('✨ Summarize with on-device AI');
  });

  function activeParsedFor(raw: string, dismissed: readonly string[]): ParsedSearchQuery & { searchText: string } {
    const parsed = parseNaturalQuery(raw);
    if (dismissed.length === 0) {
      return { ...parsed, searchText: parsed.text || raw.trim() };
    }
    const dismissedSet = new Set(dismissed);
    const activeChips = parsed.chips.filter((c) => !dismissedSet.has(c.id));
    const includeGenres = parsed.includeGenres.filter((g) => !dismissedSet.has(`in-${g}`));
    const excludeGenres = parsed.excludeGenres.filter((g) => !dismissedSet.has(`ex-${g}`));
    const format = parsed.format && !dismissedSet.has(`fmt-${parsed.format}`) ? parsed.format : undefined;
    const era = parsed.era && !dismissedSet.has(`era-${parsed.era}`) ? parsed.era : undefined;
    const year = parsed.year !== undefined && !dismissedSet.has(`year-${parsed.year}`) ? parsed.year : undefined;
    const maxRuntimeMin = parsed.maxRuntimeMin !== undefined && !dismissedSet.has('rt-max') ? parsed.maxRuntimeMin : undefined;
    const familySafe = parsed.familySafe && !dismissedSet.has('family') ? true : undefined;
    const restoredTerms = parsed.chips
      .filter((c) => dismissedSet.has(c.id) && (c.kind === 'genre' || c.kind === 'format' || c.kind === 'year' || c.kind === 'era'))
      .map((c) => c.label);
    const baseText = [parsed.text, ...restoredTerms].filter(Boolean).join(' ').trim();
    return {
      text: parsed.text,
      searchText: baseText || raw.trim(),
      chips: activeChips,
      includeGenres,
      excludeGenres,
      ...(format ? { format } : {}),
      ...(era ? { era } : {}),
      ...(year !== undefined ? { year } : {}),
      ...(maxRuntimeMin !== undefined ? { maxRuntimeMin } : {}),
      ...(familySafe ? { familySafe } : {}),
    };
  }

  function filterSearchTitles(items: CatalogItem[], active: ParsedSearchQuery): CatalogItem[] {
    if (
      !active.era &&
      !active.year &&
      !active.format &&
      !active.maxRuntimeMin &&
      !active.familySafe &&
      active.excludeGenres.length === 0 &&
      active.includeGenres.length === 0
    ) {
      return items;
    }
    const allowed = new Set(
      applyContentFilters(items as unknown as RichCatalogItem[], {
        era: active.era,
        excludedGenres: active.excludeGenres,
        maxRuntimeMin: active.maxRuntimeMin,
        familySafeOnly: active.familySafe,
      }).map((r) => keyOf(r))
    );
    const requiredGenres = new Set<ExpandedGenre>(active.includeGenres);
    return items.filter((item) => {
      if (!allowed.has(keyOf(item))) return false;
      if (active.format && item.tmdbType !== active.format) return false;
      if (active.year !== undefined && item.year !== active.year) return false;
      if (requiredGenres.size > 0) {
        const genres = extractExpandedGenres(item as unknown as RichCatalogItem);
        if (!genres.some((g) => requiredGenres.has(g))) return false;
      }
      return true;
    });
  }

  const parsedChips = $derived.by(() => {
    const q = inputValue.trim();
    if (q.length < MIN_QUERY || resolveExternalLink(q)) return [];
    const activeDismissed = dismissedForQuery === q ? dismissedChipIds : [];
    return activeParsedFor(q, activeDismissed).chips;
  });

  $effect(() => {
    if (!panelScrollEl) {
      scrollTabIndex = undefined;
      return;
    }
    void phase;
    void titles;
    void people;
    requestAnimationFrame(() => {
      if (panelScrollEl && panelScrollEl.scrollHeight > panelScrollEl.clientHeight + 1) {
        scrollTabIndex = 0;
      } else {
        scrollTabIndex = undefined;
      }
    });
  });

  $effect(() => {
    if (activeIdx >= flatOptions.length) activeIdx = -1;
  });

  $effect(() => {
    const pending = appState.state.pendingSearchTarget;
    if (!pending) return;
    untrack(() => {
      appState.clearPendingSearchTarget();
      if (pending.kind === 'person') {
        void selectPerson(pending.id);
      } else if (pending.kind === 'title') {
        void selectTitleById(pending.id, pending.tmdbType);
      } else {
        inputValue = pending.query.slice(0, 120);
        inputEl?.focus({ preventScroll: true });
        void runSearch(inputValue);
      }
    });
  });

  function resetSearch(clearInput: boolean, keepLinkNote = false) {
    searchToken += 1;
    searchAbort?.abort();
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = null;
    phase = 'idle';
    titles = [];
    people = [];
    currentQuery = '';
    panelOpen = false;
    fullOpen = false;
    category = 'all';
    activeIdx = -1;
    if (clearInput) {
      inputValue = '';
      dismissedChipIds = [];
      dismissedForQuery = '';
    }
    if (!keepLinkNote) parsedLinkNote = null;
  }

  function pickTitle(item: CatalogItem) {
    resetSearch(true);
    void selectTitle(item);
  }

  function pickPerson(person: PersonSummary) {
    resetSearch(true);
    void selectPerson(person.id);
  }

  function pickOption(i: number) {
    const opt = flatOptions[i];
    if (!opt) return;
    if (opt.kind === 'title') pickTitle(opt.item);
    else pickPerson(opt.person);
  }

  function setActive(i: number, scrollIntoView: boolean) {
    activeIdx = i;
    if (scrollIntoView) {
      queueMicrotask(() => {
        document.getElementById(`${LISTBOX_ID}-o${i}`)?.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  function openFull() {
    fullOpen = true;
    panelOpen = false;
    category = 'all';
    inputEl?.focus({ preventScroll: true });
  }

  async function runSearch(query: string, force = false) {
    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY) {
      resetSearch(false);
      return;
    }

    if (dismissedForQuery !== trimmed) {
      dismissedForQuery = trimmed;
      dismissedChipIds = [];
    }

    const link = resolveExternalLink(trimmed);
    if (link) {
      if (link.source === 'tmdb') {
        resetSearch(true, true);
        parsedLinkNote = `Opened TMDB ${link.mediaType} link`;
        if (link.mediaType === 'person') void selectPerson(link.id);
        else void selectTitleById(link.id, link.mediaType);
        return;
      }
      if (link.source === 'imdb') {
        const token = ++searchToken;
        searchAbort?.abort();
        const ctrl = new AbortController();
        searchAbort = ctrl;
        currentQuery = link.imdbId;
        phase = 'loading';
        panelOpen = !fullOpen;
        activeIdx = -1;
        parsedLinkNote = `Looking up IMDb ${link.kind} ID: ${link.imdbId}`;
        try {
          if (link.kind === 'title') {
            const match = await findByImdbId(link.imdbId, false, ctrl.signal);
            if (cancelled || token !== searchToken) return;
            if (match) {
              resetSearch(true, true);
              parsedLinkNote = `Opened IMDb title: ${match.title}`;
              void selectTitle(match);
              return;
            }
          } else {
            const person = await findPersonByImdbId(link.imdbId, ctrl.signal);
            if (cancelled || token !== searchToken) return;
            if (person) {
              resetSearch(true, true);
              parsedLinkNote = `Opened IMDb person: ${person.name}`;
              void selectPerson(person.id);
              return;
            }
          }
          parsedLinkNote = `No TMDB match found for IMDb ID: ${link.imdbId}`;
          titles = [];
          people = [];
          phase = 'ready';
        } catch (err) {
          if ((err instanceof DOMException && err.name === 'AbortError') || cancelled || token !== searchToken) return;
          titles = [];
          people = [];
          phase = 'error';
        }
        return;
      }
      parsedLinkNote = `Parsed Letterboxd title: ${link.slug.replace(/-/g, ' ')}`;
    } else {
      parsedLinkNote = null;
    }

    const activeDismissed = dismissedForQuery === trimmed ? dismissedChipIds : [];
    const activeParsed = link?.source === 'letterboxd' ? null : activeParsedFor(trimmed, activeDismissed);
    const searchQuery =
      link?.source === 'letterboxd'
        ? link.slug.replace(/-/g, ' ')
        : activeParsed!.searchText;
    const stateKey = activeParsed
      ? `${searchQuery}|${activeParsed.chips.map((c) => c.id).join(',')}`
      : searchQuery;

    if (!force && stateKey === currentQuery && (phase === 'ready' || phase === 'loading')) {
      return;
    }
    const token = ++searchToken;
    searchAbort?.abort();
    const ctrl = new AbortController();
    searchAbort = ctrl;
    currentQuery = stateKey;
    phase = 'loading';
    panelOpen = !fullOpen;
    activeIdx = -1;
    appState.setActiveSearchTarget({ kind: 'query', query: trimmed });

    try {
      const [rawTitles, pe] = await Promise.all([
        searchMulti(searchQuery, ctrl.signal),
        searchPeople(searchQuery, ctrl.signal).catch((err) => {
          if (ctrl.signal.aborted) throw err;
          return [] as PersonSummary[];
        }),
      ]);
      if (cancelled || token !== searchToken) return;
      titles = activeParsed ? filterSearchTitles(rawTitles, activeParsed) : rawTitles;
      people = pe;
      phase = 'ready';
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || cancelled || token !== searchToken) return;
      titles = [];
      people = [];
      phase = 'error';
    }
  }

  async function selectPerson(id: number) {
    const token = ++detailToken;
    appState.setActiveSearchTarget({ kind: 'person', id });
    detail = { kind: 'loading', message: 'Loading…' };
    try {
      const [person, work] = await Promise.all([getPersonDetails(id), getPersonBestWork(id)]);
      if (cancelled || token !== detailToken) return;
      const items = work.slice(0, 12).map((w) => ({
        ...toSimilarItem(w, { ...w, genres: [] }),
        reasons: ['Best-known work'],
        matchedTags: [],
      }));
      detail = { kind: 'person', person, work: items };
    } catch {
      if (cancelled || token !== detailToken) return;
      detail = {
        kind: 'error',
        message: 'Couldn\u2019t load this person',
        retry: () => void selectPerson(id),
      };
    }
  }

  async function selectTitleById(id: number, tmdbType: 'movie' | 'tv') {
    const token = ++detailToken;
    detail = { kind: 'loading', message: 'Loading\u2026' };
    try {
      const item = await getTitleDetails(id, tmdbType);
      if (cancelled || token !== detailToken) return;
      if (item) void selectTitle(item);
      else detail = { kind: 'message', message: 'We couldn\u2019t find that title.' };
    } catch {
      if (cancelled || token !== detailToken) return;
      detail = {
        kind: 'error',
        message: 'Couldn\u2019t load this title',
        retry: () => void selectTitleById(id, tmdbType),
      };
    }
  }

  async function selectTitle(item: CatalogItem) {
    const token = ++detailToken;
    appState.setActiveSearchTarget({ kind: 'title', id: item.id, tmdbType: item.tmdbType });
    resultRatings = {};
    aiReasons = {};
    detail = { kind: 'loading', message: `Finding titles similar to ${item.title}…` };

    let similar: CatalogItem[] = [];
    let failed = false;
    try {
      similar = await getSimilarTitles(item.id, item.tmdbType);
    } catch (err) {
      failed = err instanceof TmdbUnavailableError;
    }
    if (cancelled || token !== detailToken) return;

    const mapped = similar.slice(0, 24).map((s) => toSimilarItem(s, item));
    detail = { kind: 'title', source: item, similar: mapped, failed, credits: null };

    void getCredits(item.id, item.tmdbType)
      .then((credits) => {
        if (cancelled || token !== detailToken) return;
        if (detail.kind === 'title' && keyOf(detail.source) === keyOf(item)) {
          detail = { ...detail, credits };
        }
      })
      .catch(() => {});

    if (getLlmStatus() === 'ready') {
      void refreshReasons(item, mapped);
    }
  }

  async function refreshReasons(source: CatalogItem, results: ScoredItem[]) {
    const runId = ++aiRun;
    const summary = `titles similar to "${source.title}" (${source.genres.join(', ') || 'no genre data'})`;
    for (const item of results.slice(0, AI_LIMIT)) {
      if (cancelled || runId !== aiRun || getLlmStatus() !== 'ready') return;
      const sentence = await generateExplanation(item, summary);
      if (cancelled || runId !== aiRun) return;
      if (!sentence) continue;
      aiReasons = { ...aiReasons, [keyOf(item)]: sentence };
    }
  }

  async function onAiClick() {
    const status = getLlmStatus();
    if (status === 'disabled') {
      uiState.openAppearancePanel('ai');
      return;
    }
    if (status === 'ready' || status === 'loading') return;
    try {
      await enableLocalAi();
    } catch {
      // Status subscription surfaces failure reason
    }
  }

  function rateCard(item: ScoredItem, value: RatingValue) {
    const k = keyOf(item);
    resultRatings = { ...resultRatings, [k]: value };
    recordRating(item, value, 'result');
  }

  function onInput() {
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    const trimmed = inputValue.trim();
    if (dismissedForQuery !== trimmed) {
      dismissedForQuery = trimmed;
      dismissedChipIds = [];
    }
    if (trimmed.length < MIN_QUERY) {
      debounceTimer = null;
      resetSearch(false);
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void runSearch(inputValue);
    }, SEARCH_DEBOUNCE_MS);
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (phase !== 'ready' || titles.length + people.length === 0 || searchType === 'full-page' || fullOpen) return;
      e.preventDefault();
      if (!panelOpen) panelOpen = true;
      if (flatOptions.length === 0) return;
      ignoreHoverUntil = performance.now() + 250;
      const next =
        e.key === 'ArrowDown'
          ? (activeIdx + 1) % flatOptions.length
          : (activeIdx - 1 + flatOptions.length) % flatOptions.length;
      setActive(next, true);
    } else if (e.key === 'Enter') {
      if (activeIdx >= 0 && flatOptions[activeIdx] && panelOpen) {
        e.preventDefault();
        pickOption(activeIdx);
      } else if (inputValue.trim().length >= MIN_QUERY) {
        e.preventDefault();
        if (debounceTimer !== null) {
          window.clearTimeout(debounceTimer);
          debounceTimer = null;
        }
        fullOpen = true;
        panelOpen = false;
        category = 'all';
        void runSearch(inputValue);
      }
    } else if (e.key === 'Escape' && panelOpen) {
      e.preventDefault();
      e.stopPropagation();
      panelOpen = false;
      activeIdx = -1;
      inputEl?.focus({ preventScroll: true });
    }
  }

  let unsubLlm: () => void = () => {};
  let unsubAiMode: () => void = () => {};

  onMount(() => {
    if (!window.matchMedia('(hover: none)').matches) {
      inputEl?.focus();
    }
    const onOutsidePointer = (e: PointerEvent) => {
      if (!panelOpen || fieldEl?.contains(e.target as Node)) return;
      panelOpen = false;
      activeIdx = -1;
    };
    const onScrollSuppressHover = () => {
      ignoreHoverUntil = performance.now() + 250;
    };
    document.addEventListener('pointerdown', onOutsidePointer);
    window.addEventListener('scroll', onScrollSuppressHover, { passive: true, capture: true });

    unsubLlm = subscribeLlm(() => {
      if (cancelled) return;
      llmTick += 1;
      const ready = getLlmStatus() === 'ready';
      if (ready && !aiWasReady && detail.kind === 'title') {
        void refreshReasons(detail.source, detail.similar);
      }
      aiWasReady = ready;
    });

    unsubAiMode = subscribeAiMode(() => {
      aiRun += 1;
      aiReasons = {};
    });

    return () => {
      document.removeEventListener('pointerdown', onOutsidePointer);
      window.removeEventListener('scroll', onScrollSuppressHover, { capture: true });
    };
  });

  onDestroy(() => {
    cancelled = true;
    aiRun += 1;
    unsubLlm();
    unsubAiMode();
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    searchAbort?.abort();
  });
</script>

<div class="screen search-screen">
  <div>
    <div class="search-header">
      <button class="btn btn-ghost toolbar-btn" type="button" onclick={() => appState.setScreen('landing')}>
        <Icon svg={ICON.chevronLeft} size={14} /> Back
      </button>
      <h2>Search for a title</h2>
      <p class="search-sub">
        Find a movie or show you already like, and see what’s actually similar — pulled straight from TMDB’s own recommendation data, not re-run through your quiz answers, since taste shifts session to session.
      </p>

      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        bind:this={fieldEl}
        class="search-field"
        data-search-type={searchType}
        onfocusout={(e) => {
          const next = e.relatedTarget as Node | null;
          if (!next || fieldEl?.contains(next) || !panelOpen) return;
          panelOpen = false;
          activeIdx = -1;
        }}
      >
        <div class="search-bar">
          <Icon svg={SEARCH_SVG} size={18} />
          <input
            bind:this={inputEl}
            bind:value={inputValue}
            class="search-input"
            type="search"
            role="combobox"
            placeholder="Search a movie, show or person…"
            autocomplete="off"
            spellcheck={false}
            aria-label="Search for a title"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={!showFull && panelOpen && validPhase && flatOptions.length > 0 ? 'true' : 'false'}
            aria-controls={LISTBOX_ID}
            aria-activedescendant={activeDescendant}
            oninput={onInput}
            onkeydown={onInputKeydown}
            onfocus={() => {
              if (phase !== 'idle' && !fullOpen && searchType !== 'full-page' && !panelOpen) {
                panelOpen = true;
              }
            }}
          />
        </div>

        {#if parsedLinkNote || parsedChips.length > 0}
          <div class="parsed-query-bar" role="status" aria-label="Parsed search cues">
            {#if parsedLinkNote}
              <span class="chip parsed-chip">{parsedLinkNote}</span>
            {/if}
            {#each parsedChips as chip (chip.id)}
              <button
                type="button"
                class="chip chip-btn parsed-chip"
                aria-label={`Remove ${chip.label}`}
                onclick={() => {
                  const trimmed = inputValue.trim();
                  if (dismissedForQuery !== trimmed) {
                    dismissedForQuery = trimmed;
                    dismissedChipIds = [chip.id];
                  } else {
                    dismissedChipIds = [...dismissedChipIds, chip.id];
                  }
                  void runSearch(inputValue, true);
                }}
              >
                {chip.label} ×
              </button>
            {/each}
          </div>
        {/if}

        <div class="search-panel-host">
          {#if !showFull && panelOpen && validPhase}
            <div class="search-panel" data-variant={variant}>
              <div class="search-panel-body">
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <div
                  bind:this={panelScrollEl}
                  class="search-panel-scroll"
                  aria-busy={phase === 'loading' ? 'true' : undefined}
                  tabindex={scrollTabIndex}
                >
                  {#if phase === 'loading'}
                    {#each Array.from({ length: variant === 'compact' ? 4 : 5 }, (_, i) => i) as i (i)}
                      <div class="search-skel-row" aria-hidden="true">
                        <span class="skeleton search-skel-poster"></span>
                        <span class="search-skel-lines">
                          <span class="skeleton"></span>
                          <span class="skeleton"></span>
                        </span>
                      </div>
                    {/each}
                  {:else if phase === 'error'}
                    <div class="search-state" role="alert">
                      <p>Search failed — check your connection and try again.</p>
                      <button
                        class="btn btn-ghost toolbar-btn"
                        type="button"
                        onclick={() => void runSearch(inputValue, true)}
                      >
                        Retry
                      </button>
                    </div>
                  {:else if titles.length + people.length === 0}
                    <p class="search-state">No matches — try a different spelling.</p>
                  {:else}
                    <div class="search-listbox" role="listbox" id={LISTBOX_ID} aria-label="Search suggestions">
                      {#if visiblePanelTitles.length > 0}
                        <div class="search-group" role="group" aria-labelledby="search-g-titles">
                          <div class="search-group-label" id="search-g-titles">Movies &amp; TV Shows</div>
                          {#each visiblePanelTitles as m, i (`t:${keyOf(m)}`)}
                            {const optIdx = $derived(i)}
                            {const label = $derived(`${m.title}${m.year ? ` (${m.year})` : ''}, ${m.type === 'series' ? 'TV series' : 'movie'}`)}
                            <!-- svelte-ignore a11y_click_events_have_key_events -->
                            <div
                              class="search-option search-option-title"
                              role="option"
                              tabindex={-1}
                              id={`${LISTBOX_ID}-o${optIdx}`}
                              aria-selected={optIdx === activeIdx ? 'true' : 'false'}
                              aria-label={label}
                              data-index={optIdx}
                              onmousedown={(e) => e.preventDefault()}
                              onclick={() => pickOption(optIdx)}
                              onpointermove={(e) => onOptionPointerMove(optIdx, e)}
                            >
                              <PosterImage
                                src={posterUrl(m.posterPath, 'xs')}
                                alt=""
                                fallbackText={m.title.slice(0, 1)}
                              />
                              <span class="search-result-meta">
                                <span class="search-result-title">{m.title}</span>
                                <span class="search-result-type">
                                  {m.year ? `${m.year} · ${m.type === 'series' ? 'TV series' : 'Movie'}` : m.type === 'series' ? 'TV series' : 'Movie'}
                                  {#if hasRating(m)}
                                    {' '}
                                    <span class="search-result-rating">
                                      <span aria-hidden="true">
                                        <Icon svg={ICON.starFilled} size={11} /> {m.voteAverage.toFixed(1)}
                                      </span>
                                      <span class="visually-hidden">
                                        TMDB rating {m.voteAverage.toFixed(1)} out of 10
                                      </span>
                                    </span>
                                  {/if}
                                </span>
                              </span>
                              {#if variant === 'compact'}
                                <span class="search-tag" aria-hidden="true">
                                  {m.type === 'series' ? 'TV' : 'Movie'}
                                </span>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {/if}

                      {#if visiblePanelPeople.length > 0}
                        <div class="search-group" role="group" aria-labelledby="search-g-people">
                          <div class="search-group-label" id="search-g-people">People</div>
                          {#each visiblePanelPeople as p, i (`p:${p.id}`)}
                            {const optIdx = $derived(visiblePanelTitles.length + i)}
                            {const label = $derived(`${p.name}, ${p.knownForDepartment}`)}
                            <!-- svelte-ignore a11y_click_events_have_key_events -->
                            <div
                              class="search-option search-option-person"
                              role="option"
                              tabindex={-1}
                              id={`${LISTBOX_ID}-o${optIdx}`}
                              aria-selected={optIdx === activeIdx ? 'true' : 'false'}
                              aria-label={label}
                              data-index={optIdx}
                              onmousedown={(e) => e.preventDefault()}
                              onclick={() => pickOption(optIdx)}
                              onpointermove={(e) => onOptionPointerMove(optIdx, e)}
                            >
                              <PosterImage
                                src={personImageUrl(p.profilePath)}
                                alt=""
                                fallbackText={p.name.slice(0, 1)}
                              />
                              <span class="search-result-meta">
                                <span class="search-result-title">{p.name}</span>
                                <span class="search-result-type">{p.knownForDepartment}</span>
                                {#if p.knownFor && variant !== 'compact'}
                                  <span class="search-result-known">Known for {p.knownFor.join(', ')}</span>
                                {/if}
                              </span>
                              {#if variant === 'compact'}
                                <span class="search-tag" aria-hidden="true">Person</span>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>

                {#if variant === 'expanded' && phase === 'ready' && flatOptions.length > 0}
                  <aside class="search-preview" aria-hidden="true">
                    {#if expandedPreview?.kind === 'title'}
                      {const m = $derived(expandedPreview.item)}
                      <PosterImage
                        src={posterUrl(m.posterPath, 'md')}
                        alt=""
                        fallbackText={m.title.slice(0, 1)}
                      />
                      <h4>{m.title}{m.year ? ` (${m.year})` : ''}</h4>
                      <p class="search-result-type">{m.type === 'series' ? 'TV series' : 'Movie'}</p>
                      {#if hasRating(m)}
                        <p class="search-result-type">TMDB {m.voteAverage.toFixed(1)} / 10</p>
                      {/if}
                      <p class="search-preview-overview">
                        {m.overview ? truncateOverview(m.overview) : 'No synopsis available.'}
                      </p>
                    {:else if expandedPreview?.kind === 'person'}
                      {const p = $derived(expandedPreview.person)}
                      <PosterImage
                        src={personImageUrl(p.profilePath)}
                        alt=""
                        fallbackText={p.name.slice(0, 1)}
                      />
                      <h4>{p.name}</h4>
                      <p class="search-result-type">{p.knownForDepartment}</p>
                      {#if p.knownFor}
                        <p class="search-preview-overview">Known for {p.knownFor.join(', ')}</p>
                      {/if}
                    {/if}
                  </aside>
                {/if}
              </div>

              {#if phase === 'ready' && flatOptions.length > 0}
                <div class="search-panel-foot">
                  <button class="search-see-all" type="button" onclick={openFull}>
                    See all results for “{currentQuery}”
                  </button>
                </div>
              {/if}
            </div>
          {/if}
        </div>

        <div class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </div>

      <div bind:this={fullHostEl} class="search-full-host">
        {#if showFull}
          {#if phase === 'loading'}
            <section class="search-full" aria-label="Search results" aria-busy="true">
              <div class="results-grid">
                {#each Array.from({ length: 6 }, (_, i) => i) as i (i)}
                  <div class="result-card skeleton-card" aria-hidden="true">
                    <div class="result-poster skeleton"></div>
                  </div>
                {/each}
              </div>
            </section>
          {:else if phase === 'error'}
            <div class="state-message state-message-inline" role="alert">
              <h3>Search failed</h3>
              <p>Check your connection and try again.</p>
              <button class="btn btn-primary" type="button" onclick={() => void runSearch(currentQuery, true)}>
                Retry
              </button>
            </div>
          {:else if titles.length + people.length === 0}
            <div class="state-message state-message-inline">
              <h3>No matches</h3>
              <p>Try a different spelling.</p>
            </div>
          {:else}
            <section class="search-full" aria-label="Search results">
              <div class="search-full-head">
                <h3>Results for “{currentQuery}”</h3>
                <div class="search-filters" role="group" aria-label="Filter results">
                  {#each fullCounts.available as [id, label, n] (id)}
                    <button
                      class={["search-filter", (activeCategory === id) && "active"]}
                      type="button"
                      aria-pressed={activeCategory === id ? 'true' : 'false'}
                      data-filter={id}
                      onclick={() => {
                        category = id;
                        queueMicrotask(() => {
                          fullHostEl?.querySelector<HTMLElement>(`[data-filter="${id}"]`)?.focus({ preventScroll: true });
                        });
                      }}
                    >
                      {label} <span class="search-filter-count">{n}</span>
                    </button>
                  {/each}
                </div>
              </div>

              {#if (activeCategory === 'all' || activeCategory === 'movie' || activeCategory === 'tv') && fullVisibleTitles.length > 0}
                <div class="search-full-group">
                  {#if activeCategory === 'all'}
                    <h3 class="search-full-heading">Movies &amp; TV Shows</h3>
                  {/if}
                  <div class="results-grid">
                    {#each fullVisibleTitles as m, i (keyOf(m))}
                      <TitleCard
                        item={toSearchItem(m)}
                        index={i}
                        variant="search"
                        rating={resultRatings[keyOf(m)]}
                        onOpen={() => pickTitle(m)}
                        onRate={(v) => rateCard(toSearchItem(m), v)}
                      />
                    {/each}
                  </div>
                </div>
              {/if}

              {#if (activeCategory === 'all' || activeCategory === 'people') && people.length > 0}
                <div class="search-full-group">
                  {#if activeCategory === 'all'}
                    <h3 class="search-full-heading">People</h3>
                  {/if}
                  <div class="search-people-grid">
                    {#each people as p (p.id)}
                      <button class="search-person-card" type="button" onclick={() => pickPerson(p)}>
                        <PosterImage
                          src={personImageUrl(p.profilePath)}
                          alt=""
                          fallbackText={p.name.slice(0, 1)}
                        />
                        <span class="search-result-meta">
                          <span class="search-result-title">{p.name}</span>
                          <span class="search-result-type">{p.knownForDepartment}</span>
                          {#if p.knownFor}
                            <span class="search-result-known">Known for {p.knownFor.join(', ')}</span>
                          {/if}
                        </span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
            </section>
          {/if}
        {/if}
      </div>
    </div>

    <div class="search-detail-host">
      {#if detail.kind === 'loading'}
        <p class="search-loading" role="status">{detail.message}</p>
      {:else if detail.kind === 'message'}
        <p class="search-loading">{detail.message}</p>
      {:else if detail.kind === 'error'}
        <div class="state-message" role="alert">
          <h3>{detail.message}</h3>
          <button class="btn btn-primary" type="button" onclick={detail.retry}>Retry</button>
        </div>
      {:else if detail.kind === 'person'}
        {const person = $derived(detail.person)}
        <div class="search-hero">
          <div class="search-hero-inner">
            <PosterImage
              src={personImageUrl(person.profilePath)}
              alt={person.name}
              fallbackText={person.name.slice(0, 1)}
            />
            <div class="search-hero-info">
              <h3>{person.name}</h3>
              <p class="search-result-type">
                {[person.knownForDepartment, person.birthday ? `born ${person.birthday}` : '', person.placeOfBirth ?? '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p class="search-hero-overview">
                {person.biography ? truncatePerson(person.biography) : 'No biography available.'}
              </p>
            </div>
          </div>
        </div>

        <div class="search-similar-section">
          {#if detail.work.length > 0}
            <PosterShelf title="Best known for" label="Best known for">
              {#each detail.work as item, i (keyOf(item))}
                {const k = $derived(keyOf(item))}
                <TitleCard
                  {item}
                  index={i}
                  variant="search"
                  rating={resultRatings[k]}
                  onOpen={() => void selectTitle(item)}
                  onRate={(v) => rateCard(item, v)}
                />
              {/each}
            </PosterShelf>
          {:else}
            <div class="search-similar-header">
              <h3>Best known for</h3>
            </div>
            <p class="search-loading">No credits found.</p>
          {/if}
        </div>
      {:else if detail.kind === 'title'}
        {const source = $derived(detail.source)}
        {const backdrop = $derived(backdropUrl(source.backdropPath))}
        <div class="search-hero" style={backdrop ? `--hero-bg: url('${backdrop}')` : undefined}>
          <div class="search-hero-inner">
            <PosterImage
              src={posterUrl(source.posterPath, 'md')}
              alt={`${source.title} poster`}
              fallbackText={source.title.slice(0, 1)}
            />
            <div class="search-hero-info">
              <h3>{source.title} ({source.year})</h3>
              <p class="search-hero-overview">{source.overview || 'No synopsis available.'}</p>
              <a
                class="btn btn-ghost"
                href={tmdbDetailsUrl(source.id, source.tmdbType)}
                target="_blank"
                rel="noopener"
              >
                View on TMDB ↗
              </a>
              <div class="search-hero-credits">
                {#if detail.credits}
                  <CreditsRail
                    credits={detail.credits}
                    onPersonClick={(personId) => void selectPerson(personId)}
                  />
                {/if}
              </div>
              <div class="search-hero-providers">
                <WatchProviders id={source.id} tmdbType={source.tmdbType} />
              </div>
            </div>
          </div>
        </div>

        <div class="search-similar-section">
          <div class="search-similar-header">
            <h3>Similar to {source.title}</h3>
            <button
              class="btn btn-ghost toolbar-btn"
              type="button"
              disabled={aiView.busy}
              aria-busy={aiView.busy ? 'true' : 'false'}
              title={aiView.status}
              onclick={() => void onAiClick()}
            >
              {aiView.label}
            </button>
          </div>
          <p class="ai-status" role="status" aria-live={aiView.busy ? 'off' : 'polite'}>
            {aiView.status}
          </p>

          {#if detail.similar.length > 0}
            <PosterShelf title={`Similar to ${source.title}`} label={`Titles similar to ${source.title}`}>
              {#each detail.similar as item, i (keyOf(item))}
                {const k = $derived(keyOf(item))}
                <TitleCard
                  {item}
                  index={i}
                  variant="search"
                  rating={resultRatings[k]}
                  aiReason={aiReasons[k]}
                  onOpen={() => void selectTitle(item)}
                  onRate={(v) => rateCard(item, v)}
                />
              {/each}
            </PosterShelf>
          {:else if detail.failed}
            <div class="state-message state-message-inline" role="alert">
              <h3>We couldn’t reach the movie database</h3>
              <button class="btn btn-primary" type="button" onclick={() => void selectTitle(source)}>
                Retry
              </button>
            </div>
          {:else}
            <p class="search-loading">TMDB doesn’t have similar-title data for this one yet.</p>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>
