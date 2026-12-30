// src/lib/store.ts
//
// Pure TypeScript pub-sub state container for session state (quiz answers,
// ratings, results, and pending search target). Wrapped by the Svelte 5 runes
// bridge in src/state/app.svelte.ts.

import { RATING_SEEDS, SEED_SIGNALS } from '../data/rating-seeds';
import type { AppState, QuizAnswers, RatingValue, RatingSeed, ScoredItem, Screen, SearchTarget } from './types';

type Listener = (state: AppState) => void;

function createStore() {
  let state: AppState = {
    screen: 'landing',
    quizAnswers: {},
    ratings: {},
    ratingSeeds: RATING_SEEDS,
    ratingSignals: SEED_SIGNALS,
    results: [],
    loading: false,
    error: null,
    pendingSearchTarget: null,
  };

  const listeners = new Set<Listener>();

  function notify() {
    for (const l of listeners) l(state);
  }

  return {
    getState: () => state,
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    setScreen(screen: Screen) {
      state = { ...state, screen, error: null };
      notify();
    },
    setQuizAnswers(answers: QuizAnswers) {
      state = { ...state, quizAnswers: answers };
      notify();
    },
    setRating(id: string, value: RatingValue) {
      state = { ...state, ratings: { ...state.ratings, [id]: value } };
      notify();
    },
    /** Replaces the session ratings wholesale (used after a library
     * re-import so superseded imported ratings don't linger). */
    replaceRatings(ratings: Record<string, RatingValue>) {
      state = { ...state, ratings: { ...ratings } };
      notify();
    },
    importRatings(ratings: Record<string, RatingValue>) {
      state = { ...state, ratings: { ...state.ratings, ...ratings } };
      notify();
    },
    /** Set once the rating screen finishes building its (possibly
     * genre-weighted) calibration list, so the results engine scores
     * against the same seeds/signals the user actually rated. */
    setRatingPool(seeds: RatingSeed[], signals: Record<string, string[]>) {
      state = { ...state, ratingSeeds: seeds, ratingSignals: signals };
      notify();
    },
    setLoading(loading: boolean) {
      state = { ...state, loading };
      notify();
    },
    setError(error: string | null) {
      state = { ...state, error, loading: false };
      notify();
    },
    setResults(results: ScoredItem[]) {
      state = { ...state, results, loading: false, error: null };
      notify();
    },
    /** Switches to the search screen already loaded on a specific title or
     * person — used by "click a cast member" anywhere else in the app,
     * so that action doesn't dead-end on an empty search box. */
    openInSearch(target: SearchTarget) {
      state = { ...state, screen: 'search', pendingSearchTarget: target, error: null };
      notify();
    },
    /** search.ts calls this once it's consumed pendingSearchTarget, so a
     * later plain navigation to the search screen doesn't replay it. */
    clearPendingSearchTarget() {
      if (!state.pendingSearchTarget) return;
      state = { ...state, pendingSearchTarget: null };
      notify();
    },
    reset() {
      state = {
        screen: 'landing',
        quizAnswers: {},
        ratings: {},
        ratingSeeds: RATING_SEEDS,
        ratingSignals: SEED_SIGNALS,
        results: [],
        loading: false,
        error: null,
        pendingSearchTarget: null,
      };
      notify();
    },
  };
}

export const store = createStore();
