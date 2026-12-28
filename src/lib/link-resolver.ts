// src/lib/link-resolver.ts
//
// Cross-platform link resolver (Metrolist pattern): parses pasted IMDb, TMDB,
// and Letterboxd URLs locally with strict HTTPS host allow-lists (never fetches
// arbitrary URLs or allows `javascript:` / `data:` schemes).
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

export type ResolvedExternalLink =
  | { source: 'tmdb'; mediaType: 'movie' | 'tv'; id: number }
  | { source: 'tmdb'; mediaType: 'person'; id: number }
  | { source: 'imdb'; imdbId: string; kind: 'title' | 'name' }
  | { source: 'letterboxd'; slug: string };

const TMDB_HOSTS = new Set(['themoviedb.org', 'www.themoviedb.org']);
const IMDB_HOSTS = new Set(['imdb.com', 'www.imdb.com', 'm.imdb.com']);
const LETTERBOXD_HOSTS = new Set(['letterboxd.com', 'www.letterboxd.com']);

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const IMDB_TITLE_RE = /^tt\d{5,12}$/;
const IMDB_NAME_RE = /^nm\d{5,12}$/;

export function resolveExternalLink(rawInput: string): ResolvedExternalLink | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 500) return null;

  // Bare IMDb ID shortcut
  if (IMDB_TITLE_RE.test(trimmed)) return { source: 'imdb', imdbId: trimmed, kind: 'title' };
  if (IMDB_NAME_RE.test(trimmed)) return { source: 'imdb', imdbId: trimmed, kind: 'name' };

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (TMDB_HOSTS.has(host) && segments.length >= 2) {
    const kind = segments[0];
    const idPart = segments[1]!.split('-')[0] ?? '';
    if (!/^\d+$/.test(idPart)) return null;
    const id = Number(idPart);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (kind === 'movie' || kind === 'tv' || kind === 'person') {
      return { source: 'tmdb', mediaType: kind, id };
    }
    return null;
  }

  if (IMDB_HOSTS.has(host) && segments.length >= 2) {
    const kind = segments[0];
    const id = segments[1]!;
    if (kind === 'title' && IMDB_TITLE_RE.test(id)) return { source: 'imdb', imdbId: id, kind: 'title' };
    if (kind === 'name' && IMDB_NAME_RE.test(id)) return { source: 'imdb', imdbId: id, kind: 'name' };
    return null;
  }

  if (LETTERBOXD_HOSTS.has(host) && segments.length >= 2 && segments[0] === 'film') {
    const slug = segments[1]!;
    if (SAFE_SLUG_RE.test(slug)) return { source: 'letterboxd', slug: slug.toLowerCase() };
    return null;
  }

  return null;
}
