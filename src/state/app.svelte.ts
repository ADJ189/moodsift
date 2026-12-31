// src/state/app.svelte.ts — Svelte 5 runes bridge over the framework-free
// pub-sub store in src/lib/store.ts, plus spatial shell UI state.

import { store } from '../lib/store';
import type { AppState, QuizAnswers, RatingSeed, RatingValue, ScoredItem, Screen, SearchTarget } from '../lib/types';

function createAppBridge() {
  let current = $state<AppState>(store.getState());
  let sidebarCollapsed = $state(false);
  let compactMode = $state(false);
  let activeSearchTarget = $state<SearchTarget | null>(null);
  let activeEpisodesId = $state<number | null>(null);
  let episodesReturnScreen = $state<'results' | 'search' | 'landing'>('landing');

  store.subscribe((next) => {
    current = next;
  });

  return {
    get state(): AppState {
      return current;
    },
    get screen(): Screen {
      return current.screen;
    },
    get sidebarCollapsed(): boolean {
      return sidebarCollapsed;
    },
    get compactMode(): boolean {
      return compactMode;
    },
    get activeSearchTarget(): SearchTarget | null {
      return activeSearchTarget;
    },
    get activeEpisodesId(): number | null {
      return activeEpisodesId;
    },
    get episodesReturnScreen(): 'results' | 'search' | 'landing' {
      return episodesReturnScreen;
    },
    setActiveSearchTarget(target: SearchTarget | null): void {
      activeSearchTarget = target;
    },
    openEpisodes(tmdbId: number, from?: 'results' | 'search' | 'landing'): void {
      if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) return;
      episodesReturnScreen =
        from ?? (current.screen === 'results' || current.screen === 'search' ? current.screen : 'landing');
      activeEpisodesId = tmdbId;
      store.setScreen('episodes');
    },
    leaveEpisodes(): void {
      const id = activeEpisodesId;
      activeEpisodesId = null;
      if (episodesReturnScreen === 'results' && current.results.length > 0) {
        store.setScreen('results');
      } else if (id) {
        activeSearchTarget = { kind: 'title', tmdbType: 'tv', id };
        store.openInSearch({ kind: 'title', tmdbType: 'tv', id });
      } else {
        store.setScreen('landing');
      }
    },
    toggleSidebar(): void {
      sidebarCollapsed = !sidebarCollapsed;
    },
    setSidebarCollapsed(value: boolean): void {
      sidebarCollapsed = value;
    },
    toggleCompactMode(): void {
      compactMode = !compactMode;
    },
    setCompactMode(value: boolean): void {
      compactMode = value;
    },
    setScreen(screen: Screen): void {
      if (screen !== 'search') activeSearchTarget = null;
      if (screen !== 'episodes') activeEpisodesId = null;
      store.setScreen(screen);
    },
    setQuizAnswers(answers: QuizAnswers): void {
      store.setQuizAnswers(answers);
    },
    setRating(id: string, value: RatingValue): void {
      store.setRating(id, value);
    },
    replaceRatings(ratings: Record<string, RatingValue>): void {
      store.replaceRatings(ratings);
    },
    importRatings(ratings: Record<string, RatingValue>): void {
      store.importRatings(ratings);
    },
    setRatingPool(seeds: RatingSeed[], signals: Record<string, string[]>): void {
      store.setRatingPool(seeds, signals);
    },
    setLoading(loading: boolean): void {
      store.setLoading(loading);
    },
    setError(error: string | null): void {
      store.setError(error);
    },
    setResults(results: ScoredItem[]): void {
      store.setResults(results);
    },
    openInSearch(target: SearchTarget): void {
      activeSearchTarget = target;
      store.openInSearch(target);
    },
    clearPendingSearchTarget(): void {
      store.clearPendingSearchTarget();
    },
    reset(): void {
      activeSearchTarget = null;
      activeEpisodesId = null;
      store.reset();
    },
  };
}

export const appState = createAppBridge();
