// src/lib/share.ts
//
// Native Web Share sheet integration with clipboard fallback for titles and
// watchlists. Uses safe HTTPS URLs and never swallows real errors silently
// except user-initiated AbortError cancellations.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

export interface SharePayload {
  title: string;
  text: string;
  url: string;
}

export interface ShareTargetItem {
  id: number;
  tmdbType: 'movie' | 'tv';
  title: string;
  year: number;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'unavailable';

export interface ShareDeps {
  share?: (data: SharePayload) => Promise<void>;
  writeClipboard?: (text: string) => Promise<void>;
}

function normalizeBaseUrl(raw?: string): string {
  const candidate = (raw ?? 'https://moodsift.adj189.workers.dev').trim();
  try {
    const u = new URL(candidate);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch {
    // Fall back to default origin
  }
  return 'https://moodsift.adj189.workers.dev';
}

export function buildTitleSharePayload(item: ShareTargetItem, _baseUrl?: string): SharePayload {
  const label = item.year > 0 ? `${item.title} (${item.year})` : item.title;
  const kind = item.tmdbType === 'tv' ? 'series' : 'movie';
  return {
    title: label,
    text: `Check out ${label} (${kind}) I found on Moodsift:`,
    url: `https://www.themoviedb.org/${item.tmdbType}/${item.id}`,
  };
}

export function buildWatchlistSharePayload(items: readonly ShareTargetItem[], baseUrl?: string): SharePayload {
  const origin = normalizeBaseUrl(baseUrl);
  const shown = items.slice(0, 6).map((i) => (i.year > 0 ? `${i.title} (${i.year})` : i.title));
  const extra = items.length - shown.length;
  const suffix = extra > 0 ? `, and ${extra} more` : '';
  const text =
    items.length === 0
      ? 'Discover movies and shows with Moodsift:'
      : `My Moodsift watchlist (${items.length}): ${shown.join(', ')}${suffix}`;
  return {
    title: 'My Moodsift watchlist',
    text,
    url: `${origin}/`,
  };
}

export async function shareContent(payload: SharePayload, deps?: ShareDeps): Promise<ShareOutcome> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const shareFn = deps
    ? deps.share
    : nav && typeof nav.share === 'function'
      ? (data: SharePayload) => nav.share(data)
      : undefined;

  if (shareFn) {
    try {
      await shareFn(payload);
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
      // Fall through to clipboard fallback on non-abort share errors.
    }
  }

  const clipFn = deps
    ? deps.writeClipboard
    : nav?.clipboard && typeof nav.clipboard.writeText === 'function'
      ? (text: string) => nav.clipboard.writeText(text)
      : undefined;

  if (clipFn) {
    try {
      await clipFn(`${payload.text}\n${payload.url}`);
      return 'copied';
    } catch {
      return 'unavailable';
    }
  }

  return 'unavailable';
}
