// src/lib/tmdb/constants.ts
//
// Shared TMDB genre, keyword, vibe, and era classification tables.
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import type { Era, Genre, Vibe } from '../types.ts';

export const MOVIE_GENRE_MAP: Record<number, Genre> = {
  53: 'thriller', 9648: 'thriller',
  35: 'comedy',
  18: 'drama',
  878: 'scifi',
  14: 'fantasy',
  27: 'horror',
  12: 'adventure', 28: 'adventure', 10752: 'adventure',
  10749: 'romance',
  80: 'crime',
};

export const TV_GENRE_MAP: Record<number, Genre> = {
  9648: 'thriller',
  80: 'crime',
  35: 'comedy',
  18: 'drama',
  10765: 'scifi',
  27: 'horror',
  10759: 'adventure',
  10764: 'reality',
};

export const ANIMATION_GENRE_ID = 16;
export const TV_COMEDY_GENRE_ID = 35;
/** TMDB keyword id for "horror" — TMDB does not have a TV horror genre id (27 is movie-only). */
export const TV_HORROR_KEYWORD_ID = '315058';

/** Verified TMDB keyword IDs for mood options that don't have a shared movie+TV genre id. */
export const MOOD_KEYWORD_MOVIE: Partial<Record<Genre, string>> = {
  true_story: '9672',
  standup: '9716',
  superhero: '9715',
};

export const MOOD_KEYWORD_TV: Partial<Record<Genre, string>> = {
  horror: TV_HORROR_KEYWORD_ID,
  romance: '9840',
  true_story: '9672',
  standup: '9716',
  superhero: '9715',
};

/** Verified TMDB keyword IDs backing additive `vibe` recall (pipe-joined OR). */
export const VIBE_KEYWORD_MAP: Readonly<Record<Vibe, { movie: readonly string[]; tv: readonly string[] }>> = {
  dark: { movie: ['207767', '4565'], tv: ['207767', '4565'] }, // neo-noir | dystopia
  light: { movie: ['10683', '6054'], tv: ['10683', '6054'] }, // coming of age | friendship
  intellectual: { movie: ['4379', '4565'], tv: ['4379', '4565'] }, // time travel | dystopia
  feelgood: { movie: ['6054', '10683'], tv: ['6054', '10683'] }, // friendship | coming of age
  epic: { movie: ['6917', '9715'], tv: ['6917', '9715'] }, // epic | superhero
};

/** Top non-English languages queried in an additive recall lane for `language: 'subtitles'`. */
export const SUBTITLES_RECALL_LANGUAGES = ['ko', 'ja', 'es', 'fr', 'hi'] as const;

export const GENRE_TO_TMDB_MOVIE: Record<Genre, number> = {
  thriller: 53, comedy: 35, drama: 18, scifi: 878, horror: 27, adventure: 12,
  anime: ANIMATION_GENRE_ID, cartoon: ANIMATION_GENRE_ID, sitcom: TV_COMEDY_GENRE_ID,
  romance: 10749, fantasy: 14, crime: 80, true_story: 18, standup: 35, superhero: 28, reality: 99,
};

export const GENRE_TO_TMDB_TV: Record<Genre, number> = {
  thriller: 9648, comedy: 35, drama: 18, scifi: 10765, horror: 27, adventure: 10759,
  anime: ANIMATION_GENRE_ID, cartoon: ANIMATION_GENRE_ID, sitcom: TV_COMEDY_GENRE_ID,
  romance: 18, fantasy: 10765, crime: 80, true_story: 99, standup: 35, superhero: 10759, reality: 10764,
};

export function mapGenres(ids: number[], type: 'movie' | 'tv', originalLanguage: string): Genre[] {
  const map = type === 'movie' ? MOVIE_GENRE_MAP : TV_GENRE_MAP;
  const out = new Set<Genre>();
  for (const id of ids) {
    if (id === ANIMATION_GENRE_ID) {
      out.add(originalLanguage === 'ja' ? 'anime' : 'cartoon');
      continue;
    }
    if (type === 'tv' && id === TV_COMEDY_GENRE_ID) {
      out.add('comedy');
      out.add('sitcom');
      continue;
    }
    const g = map[id];
    if (g) out.add(g);
  }
  return [...out];
}

export function inferVibe(genres: Genre[], voteAverage: number, popularity: number): Vibe[] {
  const out = new Set<Vibe>();
  if (genres.includes('horror') || genres.includes('thriller')) out.add('dark');
  if (genres.includes('comedy') || genres.includes('sitcom')) out.add('light');
  if (genres.includes('drama') && voteAverage >= 7.5) out.add('intellectual');
  if (genres.includes('comedy') || genres.includes('sitcom') || (genres.includes('drama') && voteAverage >= 7)) {
    out.add('feelgood');
  }
  if (genres.includes('adventure') || genres.includes('scifi') || genres.includes('anime')) out.add('epic');
  if (genres.includes('cartoon')) out.add('light');
  if (out.size === 0) out.add(voteAverage >= 7.5 ? 'intellectual' : 'light');
  void popularity;
  return [...out];
}

export function classifyEra(year: number): Era {
  if (year < 2000) return 'classic';
  if (year < 2016) return 'mid';
  return 'recent';
}
