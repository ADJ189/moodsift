// src/lib/router.ts
//
// History API router supporting deep links & Back/refresh state restoration
// (adapted from CompressZ's router.ts). Pure parsing/formatting helpers are
// DOM-free so Node/Bun unit tests can fuzz every route safely.

export type AppRoute =
  | { name: 'landing' }
  | { name: 'quiz' }
  | { name: 'rating' }
  | { name: 'results' }
  | { name: 'search'; query?: string }
  | { name: 'title'; mediaType: 'movie' | 'tv'; id: number }
  | { name: 'episodes'; id: number }
  | { name: 'person'; id: number }
  | { name: 'settings'; section?: string };

const SAFE_SECTION_RE = /^[a-z-]{1,32}$/;

function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return end === path.length ? path : path.slice(0, end);
}

export function parseRoute(pathname: string, search = ''): AppRoute {
  const basePath = (pathname || '/').split('?')[0]!.split('#')[0]!;
  const cleanPath = stripTrailingSlashes(basePath) || '/';
  const params = new URLSearchParams(search.startsWith('?') ? search : search ? `?${search}` : '');

  if (cleanPath === '/' || cleanPath === '/home') return { name: 'landing' };
  if (cleanPath === '/quiz') return { name: 'quiz' };
  if (cleanPath === '/rating') return { name: 'rating' };
  if (cleanPath === '/results') return { name: 'results' };
  if (cleanPath === '/search') {
    const q = params.get('q')?.trim().slice(0, 200);
    return q ? { name: 'search', query: q } : { name: 'search' };
  }

  const segs = cleanPath.split('/').filter(Boolean);
  if (segs[0] === 'title' && (segs[1] === 'movie' || segs[1] === 'tv') && /^\d+$/.test(segs[2] ?? '')) {
    const id = Number(segs[2]);
    if (Number.isSafeInteger(id) && id > 0) {
      if (segs.length === 4 && segs[1] === 'tv' && segs[3] === 'episodes') {
        return { name: 'episodes', id };
      }
      if (segs.length === 3) {
        return { name: 'title', mediaType: segs[1], id };
      }
    }
  }
  if (segs[0] === 'person' && /^\d+$/.test(segs[1] ?? '')) {
    const id = Number(segs[1]);
    if (Number.isSafeInteger(id) && id > 0) return { name: 'person', id };
  }
  if (segs[0] === 'settings') {
    const section = segs[1] && SAFE_SECTION_RE.test(segs[1]) ? segs[1] : undefined;
    return section ? { name: 'settings', section } : { name: 'settings' };
  }
  return { name: 'landing' };
}

export function formatRoute(route: AppRoute): string {
  switch (route.name) {
    case 'landing':
      return '/';
    case 'quiz':
      return '/quiz';
    case 'rating':
      return '/rating';
    case 'results':
      return '/results';
    case 'search':
      return route.query ? `/search?q=${encodeURIComponent(route.query.slice(0, 200))}` : '/search';
    case 'title':
      return `/title/${route.mediaType}/${route.id}`;
    case 'episodes':
      return `/title/tv/${route.id}/episodes`;
    case 'person':
      return `/person/${route.id}`;
    case 'settings':
      return route.section && SAFE_SECTION_RE.test(route.section) ? `/settings/${route.section}` : '/settings';
  }
}

export function navigateToRoute(route: AppRoute, replace = false, state: unknown = null): void {
  if (typeof window === 'undefined' || !window.history) return;
  const target = formatRoute(route);
  if (`${window.location.pathname}${window.location.search}` === target) return;
  if (replace) window.history.replaceState(state, '', target);
  else window.history.pushState(state, '', target);
}
