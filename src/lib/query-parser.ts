// src/lib/query-parser.ts
//
// Local, deterministic natural-language search query parser producing editable
// filter chips (including negations like "no horror", "not anime", decade/year,
// runtime ceilings, and format cues). Zero network calls.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { EXPANDED_GENRES, type ExpandedGenre } from './taste/spec.ts';
import type { Era } from './types.ts';

export interface ParsedSearchChip {
  id: string;
  label: string;
  kind: 'genre' | 'exclude-genre' | 'era' | 'year' | 'format' | 'runtime-max' | 'family';
  value: string;
}

export interface ParsedSearchQuery {
  text: string;
  chips: ParsedSearchChip[];
  includeGenres: ExpandedGenre[];
  excludeGenres: ExpandedGenre[];
  format?: 'movie' | 'tv';
  era?: Era;
  year?: number;
  maxRuntimeMin?: number;
  familySafe?: boolean;
}

const GENRE_SET = new Set<string>(EXPANDED_GENRES);

export function parseNaturalQuery(rawInput: string): ParsedSearchQuery {
  const input = rawInput.slice(0, 300).trim();
  const chips: ParsedSearchChip[] = [];
  const includeGenres = new Set<ExpandedGenre>();
  const excludeGenres = new Set<ExpandedGenre>();
  let working = input;
  let format: 'movie' | 'tv' | undefined;
  let era: Era | undefined;
  let year: number | undefined;
  let maxRuntimeMin: number | undefined;
  let familySafe = false;

  // Negated genres: "no horror", "not anime", "-thriller"
  working = working.replace(/\b(?:no|not|without)\s+([a-z-]+)\b/gi, (full, word: string) => {
    const g = word.toLowerCase();
    if (GENRE_SET.has(g)) {
      excludeGenres.add(g as ExpandedGenre);
      chips.push({ id: `ex-${g}`, label: `No ${g}`, kind: 'exclude-genre', value: g });
      return ' ';
    }
    return full;
  });

  // Runtime ceiling: "under 90m" / "under 2h"
  working = working.replace(/\bunder\s+(\d{1,3})\s*(m|min|mins|h|hr|hrs)\b/gi, (_full, num: string, unit: string) => {
    const n = Number(num);
    if (Number.isFinite(n) && n > 0) {
      const mins = unit.toLowerCase().startsWith('h') ? n * 60 : n;
      maxRuntimeMin = Math.min(360, mins);
      chips.push({ id: 'rt-max', label: `≤ ${maxRuntimeMin} min`, kind: 'runtime-max', value: String(maxRuntimeMin) });
    }
    return ' ';
  });

  // Family-safe cue
  working = working.replace(/\bfamily[- ]?(?:friendly|safe)\b/gi, () => {
    familySafe = true;
    chips.push({ id: 'family', label: 'Family safe', kind: 'family', value: 'true' });
    return ' ';
  });

  // Format cues
  if (/\b(?:movies?|films?)\b/i.test(working)) {
    format = 'movie';
    chips.push({ id: 'fmt-movie', label: 'Movies', kind: 'format', value: 'movie' });
    working = working.replace(/\b(?:movies?|films?)\b/gi, ' ');
  } else if (/\b(?:shows?|series|tv)\b/i.test(working)) {
    format = 'tv';
    chips.push({ id: 'fmt-tv', label: 'TV Series', kind: 'format', value: 'tv' });
    working = working.replace(/\b(?:shows?|series|tv)\b/gi, ' ');
  }

  // Exact year or decade cue (supports both "1990s" and "90s" / "00s")
  const decadeMatch = working.match(/\b((?:19|20)?\d0)s\b/i);
  if (decadeMatch) {
    const raw = Number(decadeMatch[1]);
    const d = raw < 100 ? (raw >= 30 ? 1900 + raw : 2000 + raw) : raw;
    era = d < 1990 ? 'classic' : d < 2010 ? 'mid' : 'recent';
    chips.push({ id: `era-${era}`, label: `${d}s`, kind: 'era', value: era });
    working = working.replace(decadeMatch[0], ' ');
  } else {
    const yearMatch = working.match(/\b(19\d{2}|20\d{2})\b/);
    if (yearMatch) {
      const y = Number(yearMatch[1]);
      if (y >= 1900 && y <= 2035) {
        year = y;
        chips.push({ id: `year-${y}`, label: String(y), kind: 'year', value: String(y) });
        working = working.replace(yearMatch[0], ' ');
      }
    }
  }

  // Positive genres
  working = working.replace(/\b([a-z]+)\b/gi, (full, word: string) => {
    const g = word.toLowerCase();
    if (GENRE_SET.has(g) && !excludeGenres.has(g as ExpandedGenre)) {
      includeGenres.add(g as ExpandedGenre);
      chips.push({ id: `in-${g}`, label: g, kind: 'genre', value: g });
      return ' ';
    }
    return full;
  });

  const text = working.replace(/\s+/g, ' ').trim();
  return {
    text,
    chips,
    includeGenres: [...includeGenres],
    excludeGenres: [...excludeGenres],
    ...(format ? { format } : {}),
    ...(era ? { era } : {}),
    ...(year ? { year } : {}),
    ...(maxRuntimeMin ? { maxRuntimeMin } : {}),
    ...(familySafe ? { familySafe } : {}),
  };
}
