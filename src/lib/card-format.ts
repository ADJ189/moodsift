import type { CatalogItem, FitLevel } from './types';

const GENRE_LABEL: Record<string, string> = {
  thriller: 'Thriller',
  comedy: 'Comedy',
  drama: 'Drama',
  scifi: 'Sci-fi',
  horror: 'Horror',
  adventure: 'Adventure',
  anime: 'Anime',
  cartoon: 'Cartoon',
  sitcom: 'Sitcom',
};

export const FIT_LABEL: Record<FitLevel, string> = {
  strong: 'Strong fit',
  good: 'Good fit',
  stretch: 'A stretch',
};

/** "Movie · Thriller" / "TV series" — a concise type + first-genre label. */
export function kindLabel(item: CatalogItem): string {
  const type = item.type === 'series' ? 'TV series' : 'Movie';
  const genre = item.genres[0];
  return genre ? `${type} \u00b7 ${GENRE_LABEL[genre] ?? genre}` : type;
}

/** The TMDB average, only when TMDB actually has votes for the title. */
export function hasRating(item: CatalogItem): boolean {
  return item.voteCount > 0 && item.voteAverage > 0;
}

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(' ', max);
  return `${text.slice(0, cut > max * 0.6 ? cut : max)}\u2026`;
}
