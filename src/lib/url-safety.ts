// src/lib/url-safety.ts
//
// Tiny, dependency-free HTTPS URL sanitizer safe for Node 26 strip-only,
// Bun, Cloudflare Workers, and browsers.

/** Allows only valid `https:` URLs for third-party outbound links. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}
