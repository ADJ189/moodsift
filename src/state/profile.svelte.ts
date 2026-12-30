// src/state/profile.svelte.ts — Svelte 5 runes bridge over src/lib/profile.ts.

import {
  clearRating,
  enrichProfileEntry,
  getProfile,
  getStats,
  getWatchedKeys,
  historyRatingFor,
  isPersistenceAvailable,
  isWatched,
  recordRating,
  removeFromWatchlist,
  resetProfile,
  setAvatar,
  setDisplayName,
  subscribeTasteMemory,
  toggleWatched,
  toggleWatchlist,
  type LocalProfile,
} from '../lib/profile';
import type { CatalogItem, RatingValue } from '../lib/types';

function createProfileBridge() {
  let version = $state(0);

  subscribeTasteMemory(() => {
    version += 1;
  });

  return {
    get profile(): LocalProfile {
      void version;
      return getProfile();
    },
    get stats(): { ratedCount: number; watchlistCount: number; sinceDays: number } {
      void version;
      return getStats();
    },
    get persisted(): boolean {
      void version;
      return isPersistenceAvailable();
    },
    refresh(): void {
      version += 1;
    },
    setDisplayName(name: string): void {
      setDisplayName(name);
      version += 1;
    },
    setAvatar(color: string, emoji: string | undefined): void {
      setAvatar(color, emoji);
      version += 1;
    },
    removeWatchlistItem(item: { id: number; tmdbType: 'movie' | 'tv' }): void {
      removeFromWatchlist(item);
      version += 1;
    },
    toggleWatchlistItem(item: CatalogItem): boolean {
      const added = toggleWatchlist(item);
      version += 1;
      return added;
    },
    ratingFor(item: { id: number; tmdbType: 'movie' | 'tv' }): RatingValue | undefined {
      void version;
      return historyRatingFor(item);
    },
    isWatched(item: { id: number; tmdbType: 'movie' | 'tv' }): boolean {
      void version;
      return isWatched(item);
    },
    get watchedKeys(): Set<string> {
      void version;
      return new Set(getWatchedKeys());
    },
    toggleWatchedItem(item: CatalogItem): boolean {
      const added = toggleWatched(item);
      version += 1;
      return added;
    },
    unrateItem(item: { id: number; tmdbType: 'movie' | 'tv' }): void {
      clearRating(item);
      version += 1;
    },
    enrichItem(
      ref: { id: number; tmdbType: 'movie' | 'tv' },
      meta: { overview?: string; keywords?: string[]; genreIds?: number[]; peopleIds?: number[]; voteCount?: number }
    ): void {
      enrichProfileEntry(ref, meta);
      version += 1;
    },
    rateItem(item: CatalogItem, rating: RatingValue, source: 'calibration' | 'result' | 'search'): void {
      recordRating(item, rating, source);
      version += 1;
    },
    reset(): void {
      resetProfile();
      version += 1;
    },
  };
}

export const profileState = createProfileBridge();
