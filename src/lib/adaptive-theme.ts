// src/lib/adaptive-theme.ts
//
// Artwork-driven adaptive accent color picker with WCAG AA contrast guardrails
// and explicit off switch (Limusic / InnerTune pattern).
// Pure TypeScript, zero Svelte imports, zero DOM imports, Node 26 strip-only safe.

export interface AdaptiveSwatch {
  accent: string;
  foreground: string;
  contrast: number;
  safe: boolean;
}

const DARK_INK = '#0a0714';
const LIGHT_INK = '#ffffff';
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function isValidHex(v: unknown): v is string {
  return typeof v === 'string' && HEX_RE.test(v);
}

function luminance(hex: string): number {
  const h = hex.slice(1);
  const ch = [0, 2, 4].map((i) => {
    const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Computes a WCAG-checked foreground + safety flag for a candidate artwork hex. */
export function guardArtworkAccent(candidateHex: string, surfaceBgHex = '#07050f'): AdaptiveSwatch | null {
  if (!isValidHex(candidateHex) || !isValidHex(surfaceBgHex)) return null;
  const onDark = contrastRatio(DARK_INK, candidateHex);
  const onLight = contrastRatio(LIGHT_INK, candidateHex);
  const foreground = onDark >= onLight ? DARK_INK : LIGHT_INK;
  const bestTextContrast = Math.max(onDark, onLight);
  const bgContrast = contrastRatio(candidateHex, surfaceBgHex);
  return {
    accent: candidateHex.toLowerCase(),
    foreground,
    contrast: bestTextContrast,
    safe: bestTextContrast >= 4.5 && bgContrast >= 2.2,
  };
}

/** Deterministic fallback RGB->Hex average from a sampled RGBA buffer (max 64x64). */
export function dominantColorFromRgba(rgba: Uint8Array | Uint8ClampedArray): string | null {
  if (rgba.byteLength < 4) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const step = Math.max(4, Math.floor(rgba.byteLength / 4096) * 4);
  for (let i = 0; i + 3 < rgba.byteLength; i += step) {
    const a = rgba[i + 3]!;
    if (a < 128) continue;
    const pr = rgba[i]!;
    const pg = rgba[i + 1]!;
    const pb = rgba[i + 2]!;
    // Skip near-black and near-white pixels for vibrant mood tint
    const lum = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
    if (lum < 24 || lum > 235) continue;
    r += pr;
    g += pg;
    b += pb;
    count += 1;
  }
  if (count === 0) return null;
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n / count))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}
