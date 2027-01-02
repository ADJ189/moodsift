<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { getAiMode, subscribeAiMode } from '../../lib/ai-settings';
  import { shouldSkipAutomaticAiDownload, type NetworkConnectionLike } from '../../lib/ai-policy';
  import { guardArtworkAccent } from '../../lib/adaptive-theme';
  import { extractArtworkPalette } from '../../lib/artwork';
  import { BoundedCatalogCache } from '../../lib/catalog-cache';
  import { resolveBrowserProfile } from '../../lib/browser-profile';
  import { ageTierOf, applyContentFilters, countUnratedFamilyFiltered, matchesAgeTier, shouldAutoEnableFamilySafe } from '../../lib/content-filters';
  import { RecommendationEngine } from '../../lib/engine';
  import { probeRuntimeHealth } from '../../lib/health';
  import { ICON } from '../../lib/icons';
  import { describeLlm, enableLocalAi, generateExplanation, getLlmStatus, subscribeLlm } from '../../lib/llm';
  import { keyOf } from '../../lib/media-key';
  import { fetchExternalRatings, isOmdbConfigured } from '../../lib/omdb';
  import {
    getDismissedKeys,
    getProfileCatalogItems,
    getWatchedKeys,
    historyAsCatalogItems,
    historyRatingFor,
    isPersonalizationPaused,
    recordRating,
  } from '../../lib/profile';
  import { defaultResourceGuard } from '../../lib/resource-guard';
  import { getRegion } from '../../lib/region';
  import {
    fetchRegionProviders,
    getSavedProviderIds,
    toggleSavedProvider,
    type StreamingProviderOption,
  } from '../../lib/streaming-services';
  import { buildHoldoutFingerprint, extractRecallSeeds } from '../../lib/results-controller';
  import { runShadowComparisonAsync, v2ToScoredItem, type EngineMode, type ShadowHoldoutSummary } from '../../lib/taste/shadow';
  import type { RatingSignal, RichCatalogItem } from '../../lib/taste/spec';
  import { runV3ShadowEvaluation } from '../../lib/taste/v3-client';
  import {
    getTasteDiagnostics,
    subscribeTasteDiagnostics,
    updateTasteDiagnostics,
    type TasteDiagnosticsSnapshot,
  } from '../../lib/taste/v3-status';
  import {
    backdropUrl,
    discoverCandidates,
    discoverMultiSourceCandidates,
    getTitleEnrichment,
    isTmdbConfigured,
    posterUrl,
    TmdbUnavailableError,
  } from '../../lib/tmdb';
  import { showToast } from '../../lib/toast';
  import type { CatalogItem, RatingValue, ResultsMode, ScoredItem } from '../../lib/types';
  import { initMoodsiftCore } from '../../lib/wasm/coreBridge';
  import { appState } from '../../state/app.svelte';
  import { appearanceState } from '../../state/appearance.svelte';
  import { compareState } from '../../state/compare.svelte';
  import { profileState } from '../../state/profile.svelte';
  import { uiState } from '../../state/ui.svelte';
  import { workspaceState } from '../../state/workspace.svelte';
  import TitleCard from '../cards/TitleCard.svelte';
  import CompareDialog from '../modals/CompareDialog.svelte';
  import CompareTray from '../modals/CompareTray.svelte';
  import TitleDetailModal from '../modals/TitleDetailModal.svelte';
  import Icon from '../ui/Icon.svelte';
  import MatchMeter from '../ui/MatchMeter.svelte';
  import PosterImage from '../ui/PosterImage.svelte';

  const GROUPED_SIZE = 24;
  const PRECISE_SIZE = 10;
  const PRECISE_MIN_MATCH = 68;
  const AI_REASON_LIMIT = 8;
  const HISTORY_FULL_WEIGHT_COUNT = 12;
  const MAX_PAGE_OFFSET = 18;
  const RATE_DEBOUNCE_MS = 1600;
  const MAX_PINNED_RATED = 6;
  const ENRICH_LIMIT = 24;
  const ENRICH_CONCURRENCY = 6;
  const ENRICH_BUDGET_MS = 6000;
  const DISCOVERY_CACHE = new BoundedCatalogCache<CatalogItem[]>({ maxEntries: 12, ttlMs: 10 * 60_000 });
  const enrichAbort = new AbortController();
  let tasteDiag = $state<TasteDiagnosticsSnapshot>(getTasteDiagnostics());
  let v3ShadowRan = false;
  let v3PromptState = $state<'hidden' | 'prompt' | 'dismissed' | 'skipped-network'>('hidden');
  let metadataTick = $state(0);
  let lastHoldoutFingerprint = '';
  let lastHoldoutSummary: ShadowHoldoutSummary | undefined = undefined;
  let lastMatchedRatings = $state(0);
  const shownCounts: Record<string, number> = {};

  type ViewStatus = 'loading' | 'config-error' | 'outage' | 'error' | 'empty' | 'ready';

  let cancelled = false;
  let drawToken = 0;
  let aiRun = 0;
  let pageOffset = 0;
  let rateTimer: number | null = null;
  let allCandidates: CatalogItem[] = [];
  const itemsByKey = new Map<string, CatalogItem>();
  const shownKeys = new Set<string>();

  let quizAnswers = $state({ ...appState.state.quizAnswers });
  const seedRatings = appState.state.ratings;
  const ratingSeeds = appState.state.ratingSeeds;
  const ratingSignals = appState.state.ratingSignals;

  let viewStatus = $state<ViewStatus>('loading');
  let errorMessage = $state('');
  let phaseIndex = $state(0);
  let runtimeOmdbEnabled = $state(isOmdbConfigured);
  let mode = $state<ResultsMode>('grouped');
  let refreshing = $state(false);
  let curating = $state(false);
  let currentResults = $state<ScoredItem[]>([]);
  let batchNote = $state<string | null>(null);
  let resultRatings = $state<Record<string, RatingValue>>({});
  let resultRatingOrder = $state<string[]>([]);
  let aiReasons = $state<Record<string, string>>({});
  let llmTick = $state(0);
  let aiWasReady = getLlmStatus() === 'ready';

  let detailItem = $state<ScoredItem | null>(null);
  let detailOpener = $state<HTMLElement | undefined>(undefined);
  let compareOpen = $state(false);
  let compareOpener = $state<HTMLElement | null>(null);
  let featuredEl = $state<HTMLElement | null>(null);
  let familySafeFilter = $state(
    workspaceState.activeSpace.familySafeOnly || shouldAutoEnableFamilySafe(appState.state.quizAnswers)
  );
  let shortRuntimeFilter = $state(false);
  let unwatchedFilter = $state(false);
  let streamingOnlyFilter = $state(false);
  let streamingPickerOpen = $state(false);
  let savedProviderIds = $state<number[]>(getSavedProviderIds(getRegion()));
  let regionProviders = $state<StreamingProviderOption[]>([]);
  let providersLoading = $state(false);
  let streamingBackfillNote = $state<string | null>(null);

  const compareFull = () => showToast('You can compare up to 3 titles \u2014 remove one first.');

  function truncate(text: string, max: number): string {
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    return `${cut.slice(0, cut.lastIndexOf(' '))}\u2026`;
  }

  function summarizeQuiz(): string {
    const { mood, vibe, era, company, contentType } = quizAnswers;
    return (
      [mood, vibe, era !== 'any' ? era : null, contentType !== 'live_action' ? contentType : null, company]
        .filter(Boolean)
        .join(', ') || 'no strong preference stated'
    );
  }

  function targetCount(): number {
    return mode === 'precise' ? PRECISE_SIZE : GROUPED_SIZE;
  }

  function filters() {
    const region = getRegion();
    return {
      mood: quizAnswers.mood,
      vibe: quizAnswers.vibe,
      era: quizAnswers.era,
      format: quizAnswers.format,
      language: quizAnswers.language,
      contentType: quizAnswers.contentType,
      ...(streamingOnlyFilter && savedProviderIds.length > 0
        ? { providerIds: savedProviderIds, watchRegion: region }
        : {}),
    };
  }

  async function toggleStreamingPicker() {
    streamingPickerOpen = !streamingPickerOpen;
    if (streamingPickerOpen && regionProviders.length === 0 && !providersLoading) {
      providersLoading = true;
      try {
        regionProviders = (await fetchRegionProviders('movie', getRegion())).slice(0, 16);
      } finally {
        providersLoading = false;
      }
    }
  }

  function rerunDiscovery() {
    allCandidates = [];
    itemsByKey.clear();
    shownKeys.clear();
    pageOffset = 0;
    streamingBackfillNote = null;
    void run();
  }

  function mergeCandidates(items: CatalogItem[]) {
    for (const item of items) {
      const k = keyOf(item);
      if (!itemsByKey.has(k)) {
        itemsByKey.set(k, item);
        allCandidates.push(item);
      }
    }
  }

  function buildEngine(): RecommendationEngine {
    const engine = new RecommendationEngine();
    engine.processQuiz(quizAnswers);
    engine.processRatings(seedRatings, ratingSeeds, ratingSignals);
    for (const [key, rating] of Object.entries(resultRatings)) {
      const item = itemsByKey.get(key);
      if (item) engine.processResultRating(item, rating);
    }
    const countedSeeds = Object.keys(seedRatings).filter((key) => ratingSignals[key] !== undefined);
    const counted = new Set<string>([...countedSeeds, ...Object.keys(resultRatings)]);
    const history = isPersonalizationPaused()
      ? []
      : historyAsCatalogItems().filter(({ item }) => !counted.has(keyOf(item)));
    const importedCount = history.filter((h) => h.imported).length;
    const importScale = Math.min(1, HISTORY_FULL_WEIGHT_COUNT / Math.max(1, importedCount));
    for (const { item, rating, imported } of history) {
      engine.processResultRating(item, rating, imported ? importScale : 1);
    }
    return engine;
  }

  function applyMoodSpaceRanking(items: ScoredItem[]): ScoredItem[] {
    const space = workspaceState.activeSpace;
    const boosted = new Set<string>(space.boostedGenres);
    const penalized = new Set<string>(space.penalizedGenres);
    if (boosted.size === 0 && penalized.size === 0) return items;
    const adjusted = items.map((item) => {
      let delta = 0;
      for (const g of item.genres) {
        const norm = g.toLowerCase();
        if (boosted.has(norm)) delta += 6;
        if (penalized.has(norm)) delta -= 12;
      }
      if (delta === 0) return item;
      const matchPct = Math.max(1, Math.min(99, item.matchPct + delta));
      return {
        ...item,
        score: item.score + delta,
        matchPct,
        fit: (matchPct >= 85 ? 'strong' : matchPct >= 68 ? 'good' : 'stretch') as ScoredItem['fit'],
      };
    });
    adjusted.sort((a, b) => (b.score !== a.score ? b.score - a.score : keyOf(a).localeCompare(keyOf(b))));
    return adjusted;
  }

  function getConfiguredEngineMode(): EngineMode {
    const raw = (appearanceState.prefs as unknown as { engineVersion?: string }).engineVersion;
    return raw === 'v1' || raw === 'v2' || raw === 'v3' ? raw : 'auto';
  }

  function buildRatingSignals(): RatingSignal[] {
    const historySignals: RatingSignal[] = isPersonalizationPaused()
      ? []
      : historyAsCatalogItems().map(({ item, rating, imported, ratedAt }) => ({
          key: keyOf(item),
          value: Math.max(0.5, Math.min(5, rating)),
          source: imported ? 'letterboxd' : 'in-app',
          timestampMs: ratedAt,
        }));
    const sessionRatings: RatingSignal[] = Object.entries(resultRatings).map(([key, value]) => ({
      key,
      value,
      source: 'in-app',
    }));
    const dedup = new Map<string, RatingSignal>();
    for (const s of [...historySignals, ...sessionRatings]) dedup.set(s.key, s);
    return [...dedup.values()];
  }

  function buildProfileCatalog(): RichCatalogItem[] {
    const map = new Map<string, RichCatalogItem>();
    for (const p of isPersonalizationPaused() ? [] : getProfileCatalogItems()) {
      map.set(keyOf(p), p);
    }
    for (const key of Object.keys(resultRatings)) {
      const item = itemsByKey.get(key);
      if (item && !map.has(key)) map.set(key, item as unknown as RichCatalogItem);
    }
    return [...map.values()];
  }

  let shadowDrawToken = 0;

  async function rescore(count: number, opts: { ignoreShown?: boolean; ignorePreciseFloor?: boolean } = {}): Promise<ScoredItem[]> {
    const token = ++shadowDrawToken;
    const dismissed = new Set(getDismissedKeys());
    const watched = new Set(getWatchedKeys());
    const pool = allCandidates.filter(
      (c) =>
        !dismissed.has(keyOf(c)) &&
        !watched.has(keyOf(c)) &&
        !(keyOf(c) in resultRatings) &&
        historyRatingFor(c) === undefined
    );
    const space = workspaceState.activeSpace;
    const allSignals = buildRatingSignals();
    const profileCatalog = buildProfileCatalog();
    const configuredMode = getConfiguredEngineMode();
    const holdoutFp = buildHoldoutFingerprint(configuredMode, quizAnswers, allSignals);
    const reuseHoldout = holdoutFp === lastHoldoutFingerprint && lastHoldoutSummary !== undefined;
    const shadow = await runShadowComparisonAsync(
      pool,
      {
        quiz: quizAnswers,
        ratings: allSignals,
        profileCatalog,
        watchedKeys: [...watched],
        dismissedKeys: [...dismissed],
        shownCounts,
        spaceIntent: {
          label: space.label,
          boostedGenres: space.boostedGenres,
          penalizedGenres: space.penalizedGenres,
        },
        explorationCount: mode === 'precise' ? 0 : workspaceState.explorationCount,
      },
      configuredMode,
      Math.max(count * 3, 24),
      {
        ...(reuseHoldout ? { cachedHoldout: lastHoldoutSummary } : {}),
        isStale: () => cancelled || token !== shadowDrawToken,
      }
    );
    if (!shadow) return [];
    if (!reuseHoldout) {
      lastHoldoutFingerprint = holdoutFp;
      lastHoldoutSummary = {
        v1Holdout: shadow.v1Holdout,
        v2Holdout: shadow.v2Holdout,
        v2BeatsV1: shadow.v2BeatsV1,
      };
    }
    lastMatchedRatings = shadow.profileCoverage.matchedRatings;
    const { v1Items: _v1, v2Items: _v2, ...compSummary } = shadow;
    void _v1;
    void _v2;
    updateTasteDiagnostics({ lastComparison: compSummary });

    const rawScored: ScoredItem[] =
      shadow.activeEngine === 'v2'
        ? shadow.v2Items.map((v2, idx, arr) => v2ToScoredItem(v2, idx, arr.length))
        : applyMoodSpaceRanking(shadow.v1Items);
    let unseen = opts.ignoreShown ? rawScored : rawScored.filter((r) => !shownKeys.has(keyOf(r)));
    if (mode === 'precise' && !opts.ignorePreciseFloor) {
      unseen = unseen.filter((r) => r.matchPct >= PRECISE_MIN_MATCH);
    }
    const batch = unseen.slice(0, count);
    for (const item of batch) {
      const k = keyOf(item);
      shownKeys.add(k);
      shownCounts[k] = (shownCounts[k] ?? 0) + 1;
    }
    return batch;
  }

  async function enrichTopCandidates() {
    const pool = allCandidates.filter((c) => !(keyOf(c) in resultRatings));
    const top = buildEngine().getResults(pool, ratingSignals).slice(0, ENRICH_LIMIT);
    const maxConcurrency = Math.min(
      ENRICH_CONCURRENCY,
      resolveBrowserProfile(appearanceState.prefs.browserEngine).compute.maxConcurrentFetches
    );
    const deadline = Date.now() + ENRICH_BUDGET_MS;

    // 1. Bounded OMDb ratings enrichment (only when OMDB_KEY is configured)
    if (runtimeOmdbEnabled) {
      let next = 0;
      const worker = async () => {
        while (next < top.length && !cancelled && Date.now() < deadline) {
          const entry = top[next++]!;
          if (entry.externalRatings) continue;
          try {
            const ext = await defaultResourceGuard.run(
              'light',
              'omdb',
              () => fetchExternalRatings(entry.title, entry.year, entry.tmdbType),
              { signal: enrichAbort.signal, timeoutMs: ENRICH_BUDGET_MS }
            );
            const original = itemsByKey.get(keyOf(entry));
            if (ext && original) original.externalRatings = ext;
          } catch {
            // Non-fatal: OMDb enrichment is optional secondary metadata
          }
        }
      };
      await Promise.all(Array.from({ length: maxConcurrency }, worker));
    }

    // 2. Bounded TMDB keywords, credits, runtime & certification backfill so
    // Taste v2/v3, Family-safe, and ≤ 2h filters operate on real metadata.
    const tmdbTargets = top
      .slice(0, familySafeFilter || shortRuntimeFilter ? ENRICH_LIMIT : 12)
      .filter((e) => !e.certification || e.runtimeMin === undefined || !e.keywords?.length || !e.peopleIds?.length);
    if (tmdbTargets.length > 0 && !cancelled && Date.now() < deadline) {
      let ti = 0;
      const tmdbWorker = async () => {
        while (ti < tmdbTargets.length && !cancelled && Date.now() < deadline) {
          const entry = tmdbTargets[ti++]!;
          const meta = await getTitleEnrichment(entry.id, entry.tmdbType, enrichAbort.signal).catch(() => null);
          const original = itemsByKey.get(keyOf(entry));
          if (meta && original) {
            if (meta.overview && !original.overview) original.overview = meta.overview;
            if (meta.keywords.length > 0 && !original.keywords?.length) original.keywords = meta.keywords;
            if (meta.genreIds.length > 0 && !original.genreIds?.length) original.genreIds = meta.genreIds;
            if (meta.peopleIds.length > 0 && !original.peopleIds?.length) original.peopleIds = meta.peopleIds;
            if (meta.directorIds?.length && !original.directorIds?.length) original.directorIds = meta.directorIds;
            if (meta.actorIds?.length && !original.actorIds?.length) original.actorIds = meta.actorIds;
            if (meta.voteCount > 0 && !original.voteCount) original.voteCount = meta.voteCount;
            if (meta.runtimeMin !== undefined && original.runtimeMin === undefined) original.runtimeMin = meta.runtimeMin;
            if (meta.certification && !original.certification) original.certification = meta.certification;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, maxConcurrency) }, tmdbWorker));
      if (!cancelled) metadataTick += 1;
    }
  }

  let filterEnrichRunning = false;
  function enrichMissingFilterMetadata() {
    if (cancelled || filterEnrichRunning) return;
    const missing = currentResults.filter((item) => {
      const orig = itemsByKey.get(keyOf(item)) ?? item;
      return (familySafeFilter && !orig.certification) || (shortRuntimeFilter && orig.runtimeMin === undefined);
    });
    if (missing.length === 0) return;
    filterEnrichRunning = true;
    let idx = 0;
    const worker = async () => {
      while (idx < missing.length && !cancelled) {
        const entry = missing[idx++]!;
        const meta = await getTitleEnrichment(entry.id, entry.tmdbType, enrichAbort.signal).catch(() => null);
        const orig = itemsByKey.get(keyOf(entry));
        if (meta && orig) {
          if (meta.runtimeMin !== undefined && orig.runtimeMin === undefined) orig.runtimeMin = meta.runtimeMin;
          if (meta.certification && !orig.certification) orig.certification = meta.certification;
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, worker)).finally(() => {
      filterEnrichRunning = false;
      if (!cancelled) {
        currentResults = currentResults.map((r) => {
          const orig = itemsByKey.get(keyOf(r));
          if (!orig) return r;
          return {
            ...r,
            ...(orig.certification ? { certification: orig.certification } : {}),
            ...(orig.runtimeMin !== undefined ? { runtimeMin: orig.runtimeMin } : {}),
          };
        });
        metadataTick += 1;
      }
    });
  }

  async function ensureBatch(count: number): Promise<{ batch: ScoredItem[]; note: string | null }> {
    let batch = await rescore(count);
    if (batch.length > 0) return { batch, note: null };

    batch = await rescore(count, { ignoreShown: true });
    if (batch.length > 0) return { batch, note: null };

    while (pageOffset <= MAX_PAGE_OFFSET && !cancelled) {
      try {
        const more = await discoverCandidates(filters(), pageOffset);
        pageOffset += 3;
        if (more.length === 0) break;
        mergeCandidates(more);
        await enrichTopCandidates();
        batch = await rescore(count, { ignoreShown: true });
        if (batch.length > 0) return { batch, note: null };
      } catch {
        // Continue to fallback bands
        break;
      }
    }

    if (mode === 'precise') {
      batch = await rescore(count, { ignoreShown: true, ignorePreciseFloor: true });
      if (batch.length > 0) {
        return {
          batch,
          note: "You've rated through every tight match — here are the next-best picks, just outside the Precise cutoff.",
        };
      }
    }

    batch = await rescore(count, { ignoreShown: true, ignorePreciseFloor: true });
    return {
      batch,
      note:
        batch.length > 0
          ? 'You\u2019ve rated your way through everything fresh for this combination \u2014 showing the best matches again. \u201cDifferent picks\u201d or loosening the era/language filter will surface more variety.'
          : null,
    };
  }

  function withPinnedRated(batch: ScoredItem[]): ScoredItem[] {
    const onScreen = new Map<string, ScoredItem>(currentResults.map((r) => [keyOf(r), r]));
    const pinned: ScoredItem[] = [];
    for (const key of [...resultRatingOrder].reverse()) {
      const item = onScreen.get(key);
      if (item) pinned.push(item);
      if (pinned.length >= MAX_PINNED_RATED) break;
    }
    if (pinned.length === 0) return batch;
    const pinnedKeys = new Set(pinned.map(keyOf));
    return [...batch.filter((r) => !pinnedKeys.has(keyOf(r))), ...pinned].sort((a, b) => b.matchPct - a.matchPct);
  }

  function applyBatch(results: ScoredItem[], note: string | null = null) {
    currentResults = results;
    batchNote = note;
    curating = false;
    aiReasons = {};
    viewStatus = 'ready';
    appState.setResults(results);
    if (getLlmStatus() === 'ready') void refreshReasons(results);
    scheduleV3Shadow();
  }

  function getNetworkConnection(): NetworkConnectionLike | null {
    if (typeof navigator === 'undefined') return null;
    const nav = navigator as Navigator & { connection?: NetworkConnectionLike };
    return nav.connection ?? null;
  }

  function startV3ShadowNow() {
    if (cancelled || v3ShadowRan || isPersonalizationPaused()) return;
    if (getAiMode() === 'lightweight') return;
    const signals = buildRatingSignals();
    if (signals.length < 4 || allCandidates.length < 4) return;
    v3ShadowRan = true;
    v3PromptState = 'hidden';
    const profileCatalog = buildProfileCatalog();
    void runV3ShadowEvaluation(allCandidates, signals, quizAnswers, {
      signal: enrichAbort.signal,
      profileCatalog,
      watchedKeys: getWatchedKeys(),
      dismissedKeys: getDismissedKeys(),
      shownCounts,
    });
  }

  function scheduleV3Shadow() {
    if (cancelled || v3ShadowRan || isPersonalizationPaused()) return;
    if (getAiMode() === 'lightweight') {
      v3PromptState = 'hidden';
      updateTasteDiagnostics({ state: 'disabled', fallbackReason: 'lightweight' });
      return;
    }
    const signals = buildRatingSignals();
    if (signals.length < 4 || allCandidates.length < 4) {
      v3PromptState = 'hidden';
      updateTasteDiagnostics({ state: 'fallback', fallbackReason: 'insufficient-ratings' });
      return;
    }
    if (shouldSkipAutomaticAiDownload(getNetworkConnection())) {
      v3PromptState = 'skipped-network';
      return;
    }
    // Only auto-start when the user explicitly opted into v3 in Settings;
    // otherwise ask first before downloading ~34 MB model + runtime assets.
    if (getConfiguredEngineMode() === 'v3') {
      startV3ShadowNow();
      return;
    }
    if (v3PromptState === 'hidden') {
      v3PromptState = 'prompt';
    }
  }

  async function run() {
    if (!isTmdbConfigured) {
      viewStatus = 'config-error';
      return;
    }
    viewStatus = 'loading';
    phaseIndex = 0;
    try {
      const health = await probeRuntimeHealth();
      if (health.ok && !health.tmdbConfigured) {
        viewStatus = 'config-error';
        return;
      }
      runtimeOmdbEnabled = isOmdbConfigured && health.omdbConfigured;
      const cacheKey = `${JSON.stringify(filters())}:0`;
      let candidates = DISCOVERY_CACHE.get(cacheKey);
      if (!candidates) {
        // YouTube-style Stage-1 multi-source recall
        const hist = isPersonalizationPaused() ? [] : historyAsCatalogItems();
        const { topHistoryGenres, lovedSeeds } = extractRecallSeeds(hist);
        candidates = await discoverMultiSourceCandidates(filters(), {
          topHistoryGenres,
          lovedSeeds,
        });
        if (candidates.length === 0 && streamingOnlyFilter && savedProviderIds.length > 0) {
          const fallbackFilters = { ...filters() };
          delete fallbackFilters.providerIds;
          delete fallbackFilters.watchRegion;
          candidates = await discoverMultiSourceCandidates(fallbackFilters, {
            topHistoryGenres,
            lovedSeeds,
          });
          if (candidates.length > 0) {
            streamingBackfillNote = 'No exact flatrate matches found — showing similar picks (not verified on your selected services).';
          }
        }
        if (candidates.length > 0 && !streamingBackfillNote) DISCOVERY_CACHE.set(cacheKey, candidates);
      }
      if (cancelled) return;
      pageOffset = 3;
      mergeCandidates(candidates);

      phaseIndex = 1;
      await enrichTopCandidates();
      if (cancelled) return;

      phaseIndex = 2;
      const { batch } = await ensureBatch(targetCount());
      if (cancelled) return;

      if (batch.length === 0) {
        viewStatus = 'empty';
        return;
      }
      applyBatch(batch);
    } catch (err) {
      if (cancelled) return;
      if (err instanceof TmdbUnavailableError) {
        viewStatus = 'outage';
        return;
      }
      errorMessage = err instanceof Error ? err.message : 'Something went wrong fetching results.';
      appState.setError(errorMessage);
      viewStatus = 'error';
    }
  }

  async function onDifferentPicks() {
    const token = ++drawToken;
    refreshing = true;
    try {
      const { batch, note } = await ensureBatch(targetCount());
      if (cancelled || token !== drawToken) return;
      applyBatch(batch, note);
    } finally {
      if (token === drawToken) refreshing = false;
    }
  }

  async function setMode(next: ResultsMode) {
    if (mode === next) return;
    mode = next;
    shownKeys.clear();
    const token = ++drawToken;
    refreshing = true;
    try {
      const { batch, note } = await ensureBatch(targetCount());
      if (cancelled || token !== drawToken) return;
      applyBatch(batch, note);
    } finally {
      if (token === drawToken) refreshing = false;
    }
  }

  function onRateResult(item: ScoredItem, value: RatingValue) {
    const key = keyOf(item);
    resultRatings = { ...resultRatings, [key]: value };
    resultRatingOrder = [...resultRatingOrder.filter((k) => k !== key), key];
    recordRating(item, value, 'result');
    void getTitleEnrichment(item.id, item.tmdbType, enrichAbort.signal).then((meta) => {
      if (meta && !cancelled) profileState.enrichItem(item, meta);
    });
    profileState.refresh();
    curating = true;

    if (rateTimer !== null) window.clearTimeout(rateTimer);
    const token = ++drawToken;
    rateTimer = window.setTimeout(() => {
      rateTimer = null;
      void (async () => {
        const { batch, note } = await ensureBatch(targetCount());
        if (cancelled || token !== drawToken) return;
        applyBatch(withPinnedRated(batch), note);
      })();
    }, RATE_DEBOUNCE_MS);
  }

  function onClearResult(item: ScoredItem) {
    const key = keyOf(item);
    const nextRatings = { ...resultRatings };
    delete nextRatings[key];
    resultRatings = nextRatings;
    resultRatingOrder = resultRatingOrder.filter((k) => k !== key);
    profileState.unrateItem(item);
    showToast(`Cleared rating for \u201c${item.title}\u201d`);
    curating = true;

    if (rateTimer !== null) window.clearTimeout(rateTimer);
    const token = ++drawToken;
    rateTimer = window.setTimeout(() => {
      rateTimer = null;
      void (async () => {
        const { batch, note } = await ensureBatch(targetCount());
        if (cancelled || token !== drawToken) return;
        applyBatch(withPinnedRated(batch), note);
      })();
    }, RATE_DEBOUNCE_MS);
  }

  function onDismissResult(item: ScoredItem) {
    const key = keyOf(item);
    currentResults = currentResults.filter((r) => keyOf(r) !== key);
    const nextRatings = { ...resultRatings };
    delete nextRatings[key];
    resultRatings = nextRatings;
    resultRatingOrder = resultRatingOrder.filter((k) => k !== key);
    if (rateTimer !== null) {
      window.clearTimeout(rateTimer);
      rateTimer = null;
    }
    const token = ++drawToken;
    void (async () => {
      const { batch, note } = await ensureBatch(targetCount());
      if (cancelled || token !== drawToken) return;
      applyBatch(withPinnedRated(batch), note);
    })();
  }

  async function refreshReasons(results: ScoredItem[]) {
    const runId = ++aiRun;
    const summary = summarizeQuiz();
    for (const item of results.slice(0, AI_REASON_LIMIT)) {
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
      uiState.openAppearancePanel('ai-performance');
      return;
    }
    if (status === 'ready' || status === 'loading') return;
    try {
      await enableLocalAi();
    } catch {
      // Status subscription surfaces failure reason
    }
  }

  function openDetail(item: ScoredItem, opener?: HTMLElement) {
    detailItem = item;
    detailOpener = opener;
  }

  const reducedMotion = () =>
    typeof document !== 'undefined' &&
    (document.documentElement.getAttribute('data-motion') === 'off' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  const flipDuration = (d: number) => (reducedMotion() ? 0 : Math.min(320, Math.max(120, Math.sqrt(d) * 14)));

  function restart() {
    appState.reset();
    appState.setScreen('landing');
  }

  const aiView = $derived.by(() => {
    void llmTick;
    return describeLlm('✨ Explain with on-device AI');
  });

  const hiddenUnratedTvCount = $derived.by(() => {
    void metadataTick;
    if (!familySafeFilter) return 0;
    const hydrated = currentResults.map((r) => {
      const orig = itemsByKey.get(keyOf(r));
      return orig?.certification ? { ...r, certification: orig.certification } : r;
    });
    return countUnratedFamilyFiltered(hydrated as unknown as RichCatalogItem[]);
  });

  const activeAgeTier = $derived(ageTierOf(quizAnswers));

  const filteredResults = $derived.by(() => {
    void metadataTick;
    const hasAgeTier = activeAgeTier !== null && familySafeFilter;
    if (!familySafeFilter && !shortRuntimeFilter && !unwatchedFilter) return currentResults;
    const hydrated = currentResults.map((r) => {
      const orig = itemsByKey.get(keyOf(r));
      if (!orig) return r;
      return {
        ...r,
        ...(orig.certification ? { certification: orig.certification } : {}),
        ...(orig.runtimeMin !== undefined ? { runtimeMin: orig.runtimeMin } : {}),
      };
    });
    const watchedOrRated = new Set<string>([
      ...Object.keys(resultRatings),
      ...profileState.watchedKeys,
    ]);
    const allowed = new Set(
      applyContentFilters(hydrated as unknown as RichCatalogItem[], {
        familySafeOnly: familySafeFilter,
        maxRuntimeMin: shortRuntimeFilter ? 120 : undefined,
        watchStatus: unwatchedFilter ? 'unwatched' : 'all',
        ratedKeys: watchedOrRated,
      })
        .filter((r) => (hasAgeTier && activeAgeTier ? matchesAgeTier(r, activeAgeTier) : true))
        .map((r) => keyOf(r))
    );
    return hydrated.filter((r) => allowed.has(keyOf(r)));
  });

  const grouped = $derived.by(() => {
    const [featured, ...rest] = filteredResults;
    const pops = rest.map((r) => r.popularity).sort((x, y) => x - y);
    const medianPop = pops.length ? pops[Math.floor(pops.length / 2)]! : 0;
    const gems = rest.filter((r) => r.popularity <= medianPop && r.voteAverage >= 7.2 && r.matchPct >= 55).slice(0, 4);
    const gemKeys = new Set(gems.map(keyOf));
    const others = rest.filter((r) => !gemKeys.has(keyOf(r)));
    return {
      featured,
      shelves: [
        { title: 'Strong matches', blurb: 'Closest to what you told us.', items: others.filter((r) => r.fit !== 'stretch') },
        { title: 'Hidden gems', blurb: 'Well-rated, less-obvious picks that still fit.', items: gems },
        { title: 'Worth a stretch', blurb: 'A little outside your usual — close enough to be interesting.', items: others.filter((r) => r.fit === 'stretch') },
      ],
    };
  });

  const featuredSaved = $derived.by(() => {
    if (!grouped.featured) return false;
    const k = keyOf(grouped.featured);
    return profileState.profile.watchlist.some((w) => keyOf(w) === k);
  });

  $effect(() => {
    const feat = grouped.featured;
    const node = featuredEl;
    if (!feat || !node) return;
    if (document.documentElement.getAttribute('data-ambience') === 'off') return;
    untrack(() => {
      void extractArtworkPalette(keyOf(feat), posterUrl(feat.posterPath, 'md')).then((pal) => {
        if (cancelled || !node.isConnected) return;
        if (pal) {
          const guarded1 = guardArtworkAccent(pal[0]);
          const guarded2 = guardArtworkAccent(pal[1]);
          if (guarded1?.safe) node.style.setProperty('--art-1', guarded1.accent);
          else node.style.removeProperty('--art-1');
          if (guarded2?.safe) node.style.setProperty('--art-2', guarded2.accent);
          else node.style.removeProperty('--art-2');
        }
        node.dataset.art = pal ? 'extracted' : 'fallback';
      });
    });
  });

  const loadingSteps = $derived([
    { id: 'fetch', label: 'Finding titles that fit your answers' },
    ...(runtimeOmdbEnabled ? [{ id: 'ratings', label: 'Checking critic ratings' }] : []),
    { id: 'rank', label: 'Ranking against your taste' },
  ]);

  const activeLoadingIdx = $derived(
    runtimeOmdbEnabled ? phaseIndex : phaseIndex === 0 ? 0 : loadingSteps.length - 1
  );

  const ratedResultCount = $derived(Object.keys(resultRatings).length);

  let unsubLlm: () => void = () => {};
  let unsubAiMode: () => void = () => {};
  let unsubTasteDiag: () => void = () => {};

  onMount(() => {
    unsubLlm = subscribeLlm(() => {
      if (cancelled) return;
      llmTick += 1;
      const ready = getLlmStatus() === 'ready';
      if (ready && !aiWasReady) void refreshReasons(currentResults);
      aiWasReady = ready;
    });
    unsubAiMode = subscribeAiMode(() => {
      aiRun += 1;
      aiReasons = {};
    });
    unsubTasteDiag = subscribeTasteDiagnostics(() => {
      if (!cancelled) tasteDiag = getTasteDiagnostics();
    });
    const onVisibility = () => {
      if (document.hidden) DISCOVERY_CACHE.pruneExpired();
    };
    document.addEventListener('visibilitychange', onVisibility);
    void initMoodsiftCore();
    void run();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });

  onDestroy(() => {
    cancelled = true;
    enrichAbort.abort();
    aiRun += 1;
    unsubLlm();
    unsubAiMode();
    unsubTasteDiag();
    if (rateTimer !== null) window.clearTimeout(rateTimer);
    compareState.clear(true);
  });
</script>

<div class="screen results">
  {#if viewStatus === 'config-error'}
    <div class="state-message">
      <h2>TMDB isn’t configured yet</h2>
      <p>
        Add a free TMDB API read token as <code>TMDB_TOKEN</code> (or v3 key as <code>TMDB_KEY</code>) in a local <code>.env</code> / <code>.dev.vars</code> file, or as a Cloudflare Worker secret, then restart. Optional: add <code>OMDB_KEY</code> for Rotten Tomatoes, Metacritic, and IMDb scores.
      </p>
      <button class="btn btn-ghost" type="button" onclick={() => appState.setScreen('landing')}>
        ← Back
      </button>
    </div>
  {:else if viewStatus === 'outage'}
    <div class="state-message" role="alert">
      <h2>We couldn’t reach the movie database</h2>
      <p>That’s a connection or service problem, not your answers — they’re safe. Give it another try.</p>
      <div class="state-message-actions">
        <button class="btn btn-primary" type="button" onclick={() => void run()}>Retry</button>
        <button class="btn btn-ghost" type="button" onclick={() => appState.setScreen('landing')}>← Back</button>
      </div>
    </div>
  {:else if viewStatus === 'error'}
    <div class="state-message" role="alert">
      <h2>Couldn’t load results</h2>
      <p>{errorMessage}</p>
      <button class="btn btn-primary" type="button" onclick={() => void run()}>Try again</button>
    </div>
  {:else if viewStatus === 'empty'}
    <div class="state-message">
      <h2>Nothing quite fits this combination</h2>
      <p>Try loosening one preference — the era and language filters are the strictest.</p>
      <div class="state-message-actions">
        <button
          class="btn btn-primary"
          type="button"
          onclick={() => {
            quizAnswers = { ...quizAnswers, era: 'any', language: 'any_lang' };
            allCandidates = [];
            itemsByKey.clear();
            shownKeys.clear();
            pageOffset = 0;
            void run();
          }}
        >
          Broaden my matches
        </button>
        <button class="btn btn-ghost" type="button" onclick={() => appState.setScreen('quiz')}>
          ← Change answers
        </button>
      </div>
    </div>
  {:else if viewStatus === 'loading'}
    <div class="curating">
      <div class="curating-panel" role="status" aria-live="polite">
        <p class="eyebrow">building your picks</p>
        <h2>Finding films that fit your answers…</h2>
        <ol class="curate-steps" aria-label="Progress">
          {#each loadingSteps as st, i (st.id)}
            <li
              class={["curate-step", (i < activeLoadingIdx) && "done", (i === activeLoadingIdx) && "active"]}
              data-phase={st.id}
            >
              <span class="curate-dot" aria-hidden="true"></span>
              {st.label}
            </li>
          {/each}
        </ol>
      </div>
      <div class="results-grid">
        {#each Array.from({ length: 8 }, (_, i) => i) as i (i)}
          <div
            class="result-card skeleton-card stagger-in"
            style={`--stagger: ${i}`}
            aria-hidden="true"
          >
            <div class="result-poster skeleton"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div>
      <div class="results-header">
        <p class="eyebrow">your picks</p>
        <h2>Your matches</h2>
        <p class="results-subline">
          {mode === 'precise'
            ? `${filteredResults.length} tightly-matched titles (${PRECISE_MIN_MATCH}%+ match).`
            : `${filteredResults.length} titles, scored against your answers.`}
          {ratedResultCount > 0
            ? ` You've rated ${ratedResultCount} result${ratedResultCount === 1 ? '' : 's'} — picks keep adjusting.`
            : ''}
          {' '}
          <span class={["curating-indicator", (curating) && "visible"]} role="status">
            Updating your picks…
          </span>
        </p>

        <div class="results-toolbar">
          <div class="mode-toggle" role="tablist" aria-label="Results mode">
            <button
              class={["mode-btn", (mode === 'grouped') && "active"]}
              type="button"
              role="tab"
              aria-selected={mode === 'grouped' ? 'true' : 'false'}
              onclick={() => void setMode('grouped')}
            >
              Grouped
            </button>
            <button
              class={["mode-btn", (mode === 'precise') && "active"]}
              type="button"
              role="tab"
              aria-selected={mode === 'precise' ? 'true' : 'false'}
              onclick={() => void setMode('precise')}
            >
              Precise
            </button>
          </div>

          <div class="toolbar-group">
            <button
              class="btn btn-ghost toolbar-btn"
              type="button"
              disabled={refreshing}
              onclick={() => void onDifferentPicks()}
            >
              {#if refreshing}
                Finding more…
              {:else}
                <Icon svg={ICON.shuffle} size={14} /> Give me another
              {/if}
            </button>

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

            <button class="btn btn-ghost toolbar-btn" type="button" onclick={restart}>
              Start over
            </button>
          </div>
        </div>

        <p class="ai-status" role="status" aria-live={aiView.busy ? 'off' : 'polite'}>
          {aiView.status}
        </p>

        <div class="workspace-filter-bar" role="group" aria-label="Space and filters">
          <div class="chip-row" aria-label="Mood space">
            {#each (['solo', 'date', 'friends', 'family'] as const) as space (space)}
              <button
                type="button"
                class={['chip chip-btn', workspaceState.activeSpaceId === space && 'active']}
                aria-pressed={workspaceState.activeSpaceId === space ? 'true' : 'false'}
                onclick={() => {
                  workspaceState.setActiveSpace(space);
                  familySafeFilter = workspaceState.activeSpace.familySafeOnly;
                  if (allCandidates.length > 0 && viewStatus === 'ready') {
                    shownKeys.clear();
                    void onDifferentPicks();
                  }
                }}
              >
                {space.charAt(0).toUpperCase() + space.slice(1)}
              </button>
            {/each}
          </div>
          <div class="chip-row" aria-label="Quick filters">
            <button
              type="button"
              class={['chip chip-btn', familySafeFilter && 'active']}
              aria-pressed={familySafeFilter ? 'true' : 'false'}
              onclick={() => {
                familySafeFilter = !familySafeFilter;
                if (familySafeFilter) enrichMissingFilterMetadata();
              }}
            >
              Family-safe
            </button>
            <button
              type="button"
              class={['chip chip-btn', shortRuntimeFilter && 'active']}
              aria-pressed={shortRuntimeFilter ? 'true' : 'false'}
              onclick={() => {
                shortRuntimeFilter = !shortRuntimeFilter;
                if (shortRuntimeFilter) enrichMissingFilterMetadata();
              }}
            >
              ≤ 2h
            </button>
            <button
              type="button"
              class={['chip chip-btn', unwatchedFilter && 'active']}
              aria-pressed={unwatchedFilter ? 'true' : 'false'}
              onclick={() => (unwatchedFilter = !unwatchedFilter)}
            >
              Unwatched
            </button>
            <button
              type="button"
              class={['chip chip-btn', streamingOnlyFilter && 'active']}
              aria-pressed={streamingOnlyFilter ? 'true' : 'false'}
              data-streaming-filter-chip
              onclick={() => {
                savedProviderIds = getSavedProviderIds(getRegion());
                if (savedProviderIds.length === 0) {
                  void toggleStreamingPicker();
                  return;
                }
                streamingOnlyFilter = !streamingOnlyFilter;
                rerunDiscovery();
              }}
            >
              On my services{savedProviderIds.length > 0 ? ` (${savedProviderIds.length})` : ''}
            </button>
            <button
              type="button"
              class="chip chip-btn"
              aria-expanded={streamingPickerOpen ? 'true' : 'false'}
              onclick={() => void toggleStreamingPicker()}
            >
              Services
            </button>
            {#if workspaceState.upNext.length > 0}
              <span class="chip" aria-label="Up Next queue count">
                Up Next: {workspaceState.upNext.length}
              </span>
            {/if}
          </div>
          {#if streamingPickerOpen}
            <div class="chip-row" role="group" aria-label="Pick streaming services">
              {#if providersLoading}
                <span class="chip">Loading {getRegion()} services…</span>
              {:else if regionProviders.length === 0}
                <span class="chip">No provider list available for {getRegion()}.</span>
              {:else}
                {#each regionProviders as prov (prov.providerId)}
                  <button
                    type="button"
                    class={['chip chip-btn', savedProviderIds.includes(prov.providerId) && 'active']}
                    aria-pressed={savedProviderIds.includes(prov.providerId) ? 'true' : 'false'}
                    onclick={() => {
                      savedProviderIds = toggleSavedProvider(getRegion(), prov.providerId);
                      streamingOnlyFilter = savedProviderIds.length > 0;
                    }}
                  >
                    {prov.name}
                  </button>
                {/each}
                <button type="button" class="btn btn-ghost" onclick={() => { streamingPickerOpen = false; rerunDiscovery(); }}>
                  Apply
                </button>
              {/if}
            </div>
          {/if}
        </div>

        {#if getAiMode() !== 'lightweight' && v3PromptState === 'prompt'}
          <p class="results-note stagger-in" role="status" data-taste-banner="prompt">
            <Icon svg={ICON.cpu} size={13} />
            Optional Taste v3 semantic embeddings download ~34 MB model + ~15–30 MB runtime (kept on this device).
            <button type="button" class="btn-text" onclick={startV3ShadowNow}>Load Taste v3</button>
            <button type="button" class="btn-text" onclick={() => (v3PromptState = 'dismissed')}>Not now</button>
          </p>
        {:else if getAiMode() !== 'lightweight' && v3PromptState === 'skipped-network'}
          <p class="results-note stagger-in" role="status" data-taste-banner="skipped-network">
            <Icon svg={ICON.cpu} size={13} />
            Taste v3 download skipped on Data Saver or cellular connection.
            <button type="button" class="btn-text" onclick={startV3ShadowNow}>Load anyway</button>
          </p>
        {:else if getAiMode() !== 'lightweight' && (tasteDiag.state === 'downloading' || tasteDiag.state === 'embedding' || tasteDiag.state === 'ready' || (tasteDiag.state === 'fallback' && tasteDiag.fallbackReason && tasteDiag.fallbackReason !== 'insufficient-ratings'))}
          <p class="results-note stagger-in" role="status" aria-live="polite" data-taste-banner={tasteDiag.state}>
            <Icon svg={ICON.cpu} size={13} />
            {#if tasteDiag.state === 'downloading'}
              Loading Taste v3 embeddings (~34 MB, MIT, on-device {tasteDiag.backend === 'webgpu' ? 'WebGPU' : 'WASM'})… using Taste v2 meanwhile.
            {:else if tasteDiag.state === 'embedding'}
              Analyzing semantic similarity locally on this device…
            {:else if tasteDiag.state === 'ready'}
              Taste v3 ready ({tasteDiag.backend === 'webgpu' ? (tasteDiag.shaderF16 ? 'WebGPU f16' : 'WebGPU') : 'WASM'}).
            {:else}
              Using Taste v2 fallback ({tasteDiag.fallbackReason}).
            {/if}
          </p>
        {/if}

        {#if lastMatchedRatings < 4}
          <p class="results-note stagger-in" data-confidence="early">
            <Icon svg={ICON.info} size={13} /> Early guess — mark a few watched &amp; rated titles in Settings → Profile &amp; Taste to sharpen recommendations.
          </p>
        {/if}

        {#if batchNote}
          <p class="results-note stagger-in">
            <Icon svg={ICON.info} size={13} /> {batchNote}
          </p>
        {/if}

        {#if streamingBackfillNote}
          <p class="results-note stagger-in" data-streaming-backfill-note>
            <Icon svg={ICON.info} size={13} /> {streamingBackfillNote}
          </p>
        {/if}

        {#if familySafeFilter && hiddenUnratedTvCount > 0}
          <p class="results-note stagger-in" data-unrated-tv-note>
            <Icon svg={ICON.info} size={13} /> {hiddenUnratedTvCount} TV title{hiddenUnratedTvCount === 1 ? '' : 's'} without age ratings {hiddenUnratedTvCount === 1 ? 'was' : 'were'} hidden to stay family-safe.
          </p>
        {/if}
      </div>

      <div class="results-body">
        {#if filteredResults.length === 0}
          <div class="state-message state-message-inline stagger-in">
            {#if currentResults.length > 0}
              <h3>No picks match the active filters</h3>
              <p>Try clearing a quick filter or switching Mood space to see all {currentResults.length} scored picks.</p>
              <div class="state-message-actions">
                <button
                  class="btn btn-primary"
                  type="button"
                  onclick={() => {
                    familySafeFilter = false;
                    shortRuntimeFilter = false;
                    unwatchedFilter = false;
                  }}
                >
                  Clear filters
                </button>
              </div>
            {:else}
              <h3>Nothing new left for this exact combination</h3>
              <p>You’ve been through everything the live pool had. Try another batch, or loosen the era, language or mode.</p>
              <div class="state-message-actions">
                <button class="btn btn-primary" type="button" onclick={() => void onDifferentPicks()}>
                  Give me another
                </button>
                <button class="btn btn-ghost" type="button" onclick={() => appState.setScreen('quiz')}>
                  ← Change answers
                </button>
              </div>
            {/if}
          </div>
        {:else}
          {#if grouped.featured}
            {const feat = $derived(grouped.featured)}
            {const featKey = $derived(keyOf(feat))}
            {const backdrop = $derived(backdropUrl(feat.backdropPath))}
            {const featCompared = $derived(compareState.isCompared(feat))}
            <article
              bind:this={featuredEl}
              class="featured featured-reveal stagger-in"
              data-item={featKey}
              style={backdrop ? `--feat-bg: url('${backdrop}')` : undefined}
            >
              <div class="featured-poster">
                <PosterImage
                  src={posterUrl(feat.posterPath, 'md')}
                  alt={`${feat.title} poster`}
                  fallbackText={feat.title.slice(0, 1)}
                  eager={true}
                />
              </div>
              <div class="featured-info">
                <p class="search-hero-badge">Your top pick</p>
                <h3 class="featured-title">{feat.title} ({feat.year})</h3>
                <MatchMeter item={feat} size="lg" />
                {#if feat.matchedTags.length > 0}
                  <ul class="chip-row" aria-label="Why it matched">
                    {#each feat.matchedTags as tag (tag)}
                      <li class="chip">{tag}</li>
                    {/each}
                  </ul>
                {/if}
                <p class="featured-overview">
                  {feat.overview ? truncate(feat.overview, 220) : 'No synopsis available.'}
                </p>
                <ul class="result-reasons" data-reasons={featKey}>
                  {#if aiReasons[featKey]}
                    <li class="ai-reason">{aiReasons[featKey]}</li>
                  {:else}
                    {#each feat.reasons as r (r)}
                      <li>{r}</li>
                    {/each}
                  {/if}
                </ul>
                <div class="featured-actions">
                  <button
                    class="btn btn-primary"
                    type="button"
                    onclick={(e) => openDetail(feat, e.currentTarget)}
                  >
                    See why it fits
                  </button>
                  <button
                    class="btn btn-ghost"
                    type="button"
                    aria-pressed={featuredSaved ? 'true' : 'false'}
                    onclick={() => {
                      const saved = profileState.toggleWatchlistItem(feat);
                      showToast(
                        saved
                          ? `Saved \u201c${feat.title}\u201d to your watchlist`
                          : `Removed \u201c${feat.title}\u201d from your watchlist`
                      );
                    }}
                  >
                    {featuredSaved ? '✓ In watchlist' : '+ Watchlist'}
                  </button>
                  <button
                    class={["compare-btn", (featCompared) && "active"]}
                    type="button"
                    aria-pressed={featCompared ? 'true' : 'false'}
                    aria-label={`${featCompared ? 'Remove' : 'Add'} ${feat.title} ${featCompared ? 'from' : 'to'} comparison`}
                    onclick={(e) => {
                      e.stopPropagation();
                      if (compareState.toggle(feat) === 'full') compareFull();
                    }}
                  >
                    <Icon svg={featCompared ? ICON.check : ICON.compare} size={14} />
                    <span>{featCompared ? 'Comparing' : 'Compare'}</span>
                  </button>
                </div>
              </div>
            </article>
          {/if}

          {#each grouped.shelves as shelf (shelf.title)}
            {#if shelf.items.length > 0}
              <section class="shelf">
                <div class="shelf-head">
                  <h3>{shelf.title}</h3>
                  <p>{shelf.blurb}</p>
                </div>
                <div class="results-grid">
                  {#each shelf.items as item, i (keyOf(item))}
                    {const k = $derived(keyOf(item))}
                    <div class="result-flip-wrap" animate:flip={{ duration: flipDuration }}>
                      <TitleCard
                        {item}
                        index={i + 1}
                        variant="result"
                        rating={resultRatings[k] ?? historyRatingFor(item)}
                        aiReason={aiReasons[k]}
                        onOpen={(trigger) => openDetail(item, trigger)}
                        onRate={(v) => onRateResult(item, v)}
                        onCompareFull={compareFull}
                      />
                    </div>
                  {/each}
                </div>
              </section>
            {/if}
          {/each}
        {/if}
      </div>
    </div>
  {/if}

  <CompareTray
    onOpen={(opener) => {
      compareOpener = opener;
      compareOpen = true;
    }}
  />

  {#if detailItem}
    {const activeKey = $derived(keyOf(detailItem))}
    <TitleDetailModal
      item={detailItem}
      rating={resultRatings[activeKey] ?? historyRatingFor(detailItem)}
      opener={detailOpener}
      onRate={(v) => detailItem && onRateResult(detailItem, v)}
      onClear={() => detailItem && onClearResult(detailItem)}
      onDismiss={() => detailItem && onDismissResult(detailItem)}
      onClose={() => {
        detailItem = null;
        detailOpener = undefined;
      }}
    />
  {/if}

  {#if compareOpen}
    <CompareDialog
      opener={compareOpener}
      onClose={() => {
        compareOpen = false;
        compareOpener = null;
      }}
    />
  {/if}
</div>
