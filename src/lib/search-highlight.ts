// src/lib/search-highlight.ts
//
// Pure-TS match-range highlighter for safe Svelte rendering (zero innerHTML).
// Prefers exact contiguous substring matches, falling back to subsequence hits.
// Node 26 strip-only safe, zero Svelte imports.

export interface HighlightSegment {
  readonly text: string;
  readonly hit: boolean;
}

export function highlightMatchRanges(text: string, rawQuery: string): HighlightSegment[] {
  const query = rawQuery.trim();
  if (!text || !query) return text ? [{ text, hit: false }] : [];

  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();

  // Prefer contiguous substring highlight.
  const idx = lowerText.indexOf(lowerQuery);
  if (idx !== -1) {
    const out: HighlightSegment[] = [];
    if (idx > 0) out.push({ text: text.slice(0, idx), hit: false });
    out.push({ text: text.slice(idx, idx + query.length), hit: true });
    if (idx + query.length < text.length) out.push({ text: text.slice(idx + query.length), hit: false });
    return out;
  }

  // Fallback: subsequence character highlights (only if every query char matches).
  const matchedIndices: number[] = [];
  let qi = 0;
  for (let ti = 0; ti < lowerText.length && qi < lowerQuery.length; ti++) {
    if (lowerText.charCodeAt(ti) === lowerQuery.charCodeAt(qi)) {
      matchedIndices.push(ti);
      qi += 1;
    }
  }
  if (qi !== lowerQuery.length) return [{ text, hit: false }];

  const hitSet = new Set(matchedIndices);
  const segments: HighlightSegment[] = [];
  let buf = '';
  let curHit = hitSet.has(0);
  for (let i = 0; i < text.length; i++) {
    const isHit = hitSet.has(i);
    if (isHit !== curHit) {
      if (buf) segments.push({ text: buf, hit: curHit });
      buf = text[i]!;
      curHit = isHit;
    } else {
      buf += text[i]!;
    }
  }
  if (buf) segments.push({ text: buf, hit: curHit });
  return segments;
}
