// src/state/profile.svelte.ts — Svelte 5 runes bridge over src/lib/profile.ts.

import {
  getProfile,
  getStats,
  historyRatingFor,
  isPersistenceAvailable,
  recordRating,
  removeFromWatchlist,
  resetProfile,
  setAvatar,
  setDisplayName,
  subscribeTasteMemory,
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
