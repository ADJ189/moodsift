// src/lib/query-parser.ts
//
// Local, deterministic IMDb-style structured & natural-language search query parser.
// Extracts editable filter chips:
//   - director:"Denis Villeneuve" / dir:nolan
//   - cast:"Cillian Murphy" / actor:"..."
//   - genre:scifi,thriller / -genre:horror / no horror
//   - year:2020-2026 / 1990s / 2024
//   - rating>=7.5 / votes>=1000
//   - runtime<=120 / under 2h
//   - lang:ja / language:en
//   - type:movie|tv / movies / series
//   - sort:rating|year|popularity|votes
// Zero network calls. Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { EXPANDED_GENRES, type ExpandedGenre } from './taste/spec.ts';
import type { Era } from './types.ts';

export type SearchSort = 'relevance' | 'rating' | 'year' | 'popularity' | 'votes';

export interface ParsedSearchChip {
  id: string;
  label: string;
  kind:
    | 'genre'
    | 'exclude-genre'
    | 'era'
    | 'year'
    | 'year-range'
    | 'format'
    | 'runtime-max'
    | 'rating-min'
    | 'votes-min'
    | 'language'
    | 'director'
    | 'cast'
    | 'sort'
    | 'family';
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
  yearFrom?: number;
  yearTo?: number;
  maxRuntimeMin?: number;
  minRating?: number;
  minVotes?: number;
  language?: string;
  director?: string;
  cast?: string;
  sort?: SearchSort;
  familySafe?: boolean;
}

const GENRE_SET = new Set<string>(EXPANDED_GENRES);
const SORT_MAP: Readonly<Record<string, SearchSort>> = {
  relevance: 'relevance',
  rating: 'rating',
  rated: 'rating',
  score: 'rating',
  year: 'year',
  newest: 'year',
  date: 'year',
  popularity: 'popularity',
  popular: 'popularity',
  votes: 'votes',
};

function stripQuotes(raw: string): string {
  return raw.replace(/^["']|["']$/g, '').trim();
}

export function parseNaturalQuery(rawInput: string): ParsedSearchQuery {
  const input = rawInput.slice(0, 300).trim();
  const chips: ParsedSearchChip[] = [];
  const includeGenres = new Set<ExpandedGenre>();
  const excludeGenres = new Set<ExpandedGenre>();
  let working = input;
  let format: 'movie' | 'tv' | undefined;
  let era: Era | undefined;
  let year: number | undefined;
  let yearFrom: number | undefined;
  let yearTo: number | undefined;
  let maxRuntimeMin: number | undefined;
  let minRating: number | undefined;
  let minVotes: number | undefined;
  let language: string | undefined;
  let director: string | undefined;
  let cast: string | undefined;
  let sort: SearchSort | undefined;
  let familySafe = false;

  // Structured director token: director:"Denis Villeneuve" or dir:nolan
  working = working.replace(/\b(?:director|dir):(?:"([^"]+)"|'([^']+)'|(\S+))/gi, (_full, dq, sq, bare) => {
    const val = stripQuotes(String(dq || sq || bare || '')).slice(0, 80);
    if (val) {
      director = val;
      chips.push({ id: 'director', label: `Director: ${val}`, kind: 'director', value: val });
    }
    return ' ';
  });

  // Structured cast/actor token: cast:"Cillian Murphy" or actor:keanu
  working = working.replace(/\b(?:cast|actor|star):(?:"([^"]+)"|'([^']+)'|(\S+))/gi, (_full, dq, sq, bare) => {
    const val = stripQuotes(String(dq || sq || bare || '')).slice(0, 80);
    if (val) {
      cast = val;
      chips.push({ id: 'cast', label: `Cast: ${val}`, kind: 'cast', value: val });
    }
    return ' ';
  });

  // Structured negated genres: -genre:horror
  working = working.replace(/-genre:([a-z,-]+)/gi, (_full, list: string) => {
    for (const part of list.split(',')) {
      const g = part.trim().toLowerCase();
      if (GENRE_SET.has(g)) {
        excludeGenres.add(g as ExpandedGenre);
        chips.push({ id: `ex-${g}`, label: `No ${g}`, kind: 'exclude-genre', value: g });
      }
    }
    return ' ';
  });

  // Structured positive genres: genre:scifi,thriller
  working = working.replace(/\bgenre:([a-z,-]+)/gi, (_full, list: string) => {
    for (const part of list.split(',')) {
      const g = part.trim().toLowerCase();
      if (GENRE_SET.has(g) && !excludeGenres.has(g as ExpandedGenre)) {
        includeGenres.add(g as ExpandedGenre);
        chips.push({ id: `in-${g}`, label: g, kind: 'genre', value: g });
      }
    }
    return ' ';
  });

  // Structured year range: year:2010-2024 or year:2018
  working = working.replace(/\byear:(\d{4})(?:-(\d{4}))?\b/gi, (_full, start: string, end?: string) => {
    const y1 = Number(start);
    if (end) {
      const y2 = Number(end);
      if (y1 >= 1900 && y2 >= y1 && y2 <= 2035) {
        yearFrom = y1;
        yearTo = y2;
        chips.push({ id: 'year-range', label: `${y1}–${y2}`, kind: 'year-range', value: `${y1}-${y2}` });
      }
    } else if (y1 >= 1900 && y1 <= 2035) {
      year = y1;
      chips.push({ id: `year-${y1}`, label: String(y1), kind: 'year', value: String(y1) });
    }
    return ' ';
  });

  // Structured rating threshold: rating>=7.5 or rating:8
  working = working.replace(/\brating(?:>=|:|>)(\d(?:\.\d)?)\b/gi, (_full, val: string) => {
    const r = Number(val);
    if (Number.isFinite(r) && r >= 0 && r <= 10) {
      minRating = r;
      chips.push({ id: 'rating-min', label: `Rating ≥ ${r}`, kind: 'rating-min', value: String(r) });
    }
    return ' ';
  });

  // Structured vote threshold: votes>=1000
  working = working.replace(/\bvotes(?:>=|:|>)(\d{1,7})\b/gi, (_full, val: string) => {
    const v = Number(val);
    if (Number.isFinite(v) && v >= 0) {
      minVotes = v;
      chips.push({ id: 'votes-min', label: `Votes ≥ ${v}`, kind: 'votes-min', value: String(v) });
    }
    return ' ';
  });

  // Structured runtime ceiling: runtime<=120
  working = working.replace(/\bruntime(?:<=|:|<)(\d{1,3})m?\b/gi, (_full, val: string) => {
    const m = Number(val);
    if (Number.isFinite(m) && m > 0) {
      maxRuntimeMin = Math.min(360, m);
      chips.push({ id: 'rt-max', label: `≤ ${maxRuntimeMin} min`, kind: 'runtime-max', value: String(maxRuntimeMin) });
    }
    return ' ';
  });

  // Structured language: lang:ja / language:fr
  working = working.replace(/\b(?:lang|language):([a-z]{2})\b/gi, (_full, code: string) => {
    language = code.toLowerCase();
    chips.push({ id: 'lang', label: `Lang: ${language.toUpperCase()}`, kind: 'language', value: language });
    return ' ';
  });

  // Structured type: type:movie|tv
  working = working.replace(/\btype:(movie|film|tv|series|show)\b/gi, (_full, rawType: string) => {
    const t = rawType.toLowerCase();
    format = t === 'tv' || t === 'series' || t === 'show' ? 'tv' : 'movie';
    chips.push({
      id: `fmt-${format}`,
      label: format === 'movie' ? 'Movies' : 'TV Series',
      kind: 'format',
      value: format,
    });
    return ' ';
  });

  // Hyprland launcher shorthand prefixes: p:"Nolan" / g:scifi / y:2014
  working = working.replace(/\bp:(?:"([^"]+)"|'([^']+)'|([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9.'-]*))/gi, (_full, dq: string, sq: string, bare: string) => {
    const val = (dq || sq || bare || '').trim();
    if (val) {
      cast = val;
      chips.push({ id: 'cast', label: `Person: ${val}`, kind: 'cast', value: val });
    }
    return ' ';
  });

  working = working.replace(/\bg:([a-z-]+)\b/gi, (_full, rawG: string) => {
    const g = rawG.toLowerCase();
    if (GENRE_SET.has(g)) {
      includeGenres.add(g as ExpandedGenre);
      chips.push({ id: `in-${g}`, label: g, kind: 'genre', value: g });
      return ' ';
    }
    return ' ';
  });

  working = working.replace(/\by:(\d{4})(?:-(\d{4}))?\b/gi, (_full, y1: string, y2: string) => {
    const n1 = Number(y1);
    const n2 = y2 ? Number(y2) : 0;
    if (n1 >= 1900 && n1 <= 2035) {
      if (n2 >= 1900 && n2 <= 2035) {
        yearFrom = Math.min(n1, n2);
        yearTo = Math.max(n1, n2);
        chips.push({ id: 'year-range', label: `${yearFrom}–${yearTo}`, kind: 'year-range', value: `${yearFrom}-${yearTo}` });
      } else {
        year = n1;
        chips.push({ id: `year-${n1}`, label: String(n1), kind: 'year', value: String(n1) });
      }
    }
    return ' ';
  });

  // Structured sort: sort:rating|year|popularity|votes (L-02: Object.hasOwn guards prototype keys)
  working = working.replace(/\bsort:([a-z]+)\b/gi, (_full, rawSort: string) => {
    const key = rawSort.toLowerCase();
    const mapped = Object.hasOwn(SORT_MAP, key) ? SORT_MAP[key] : undefined;
    if (mapped) {
      sort = mapped;
      chips.push({ id: 'sort', label: `Sort: ${mapped}`, kind: 'sort', value: mapped });
    }
    return ' ';
  });

  // Natural-language negated genres: "no horror", "not anime"
  working = working.replace(/\b(?:no|not|without)\s+([a-z-]+)\b/gi, (full, word: string) => {
    const g = word.toLowerCase();
    if (GENRE_SET.has(g)) {
      excludeGenres.add(g as ExpandedGenre);
      chips.push({ id: `ex-${g}`, label: `No ${g}`, kind: 'exclude-genre', value: g });
      return ' ';
    }
    return full;
  });

  // Natural-language runtime ceiling: "under 90m" / "under 2h"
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
  if (!format) {
    if (/\b(?:movies?|films?)\b/i.test(working)) {
      format = 'movie';
      chips.push({ id: 'fmt-movie', label: 'Movies', kind: 'format', value: 'movie' });
      working = working.replace(/\b(?:movies?|films?)\b/gi, ' ');
    } else if (/\b(?:shows?|series|tv)\b/i.test(working)) {
      format = 'tv';
      chips.push({ id: 'fmt-tv', label: 'TV Series', kind: 'format', value: 'tv' });
      working = working.replace(/\b(?:shows?|series|tv)\b/gi, ' ');
    }
  }

  // Exact year or decade cue
  if (!year && !yearFrom) {
    const decadeMatch = working.match(/\b((?:19|20)?\d0)s\b/i);
    if (decadeMatch) {
      const raw = Number(decadeMatch[1]);
      const d = raw < 100 ? (raw >= 30 ? 1900 + raw : 2000 + raw) : raw;
      era = d < 1990 ? 'classic' : d < 2010 ? 'mid' : 'recent';
      yearFrom = d;
      yearTo = d + 9;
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
  }

  // Positive bare genres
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
    ...(yearFrom ? { yearFrom } : {}),
    ...(yearTo ? { yearTo } : {}),
    ...(maxRuntimeMin ? { maxRuntimeMin } : {}),
    ...(minRating !== undefined ? { minRating } : {}),
    ...(minVotes !== undefined ? { minVotes } : {}),
    ...(language ? { language } : {}),
    ...(director ? { director } : {}),
    ...(cast ? { cast } : {}),
    ...(sort ? { sort } : {}),
    ...(familySafe ? { familySafe } : {}),
  };
}
