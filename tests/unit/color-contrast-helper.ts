// Shared sRGB / OKLCH parsing and WCAG 2.1 contrast helpers for unit tests.
// Node 26 strip-only safe; zero external dependencies.

export type LinearRgb = [number, number, number];

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Converts CSS oklch(L C H) into clamped linear sRGB (Björn Ottosson OKLab matrix). */
function oklchToLinearRgb(L: number, C: number, hDeg: number): LinearRgb {
  const hRad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

export function parseColor(raw: string): LinearRgb | null {
  const trimmed = raw.trim();
  const hex = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (hex) {
    const clean = hex[1]!;
    return [
      srgbToLinear(Number.parseInt(clean.slice(0, 2), 16) / 255),
      srgbToLinear(Number.parseInt(clean.slice(2, 4), 16) / 255),
      srgbToLinear(Number.parseInt(clean.slice(4, 6), 16) / 255),
    ];
  }
  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(trimmed);
  if (oklch) return oklchToLinearRgb(Number(oklch[1]), Number(oklch[2]), Number(oklch[3]));
  return null;
}

function luminance(rgb: LinearRgb): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export function contrastRatio(a: LinearRgb, b: LinearRgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
