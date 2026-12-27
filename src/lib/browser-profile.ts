// src/lib/browser-profile.ts
//
// Browser-engine & form-factor optimization profiles (adapted from CompressZ's
// browserProfile.ts architecture). Maps each real runtime — Blink (Chromium),
// WebKit (Safari / iOS), and Gecko (Firefox / Zen) across Desktop and Mobile —
// to concrete Liquid Glass, scrolling, hover, poster, canvas, and WASM budgets.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

export type BrowserEngine = 'Blink' | 'WebKit' | 'Gecko';

export type BrowserProfileId =
  | 'chromium-desktop'
  | 'chromium-mobile'
  | 'webkit-desktop'
  | 'webkit-mobile'
  | 'gecko-desktop'
  | 'gecko-mobile';

export type BrowserProfileSetting = 'auto' | BrowserProfileId;

export type ChromeStyle = 'crisp-layered' | 'vibrancy-glass' | 'gecko-vibrant';
export type HoverMode = 'fine-pointer' | 'touch-first';
export type ScrollbarStyle = 'native' | 'thin' | 'overlay';

export interface BrowserProfile {
  readonly id: BrowserProfileId;
  readonly label: string;
  readonly shortLabel: string;
  readonly engine: BrowserEngine;
  readonly formFactor: 'desktop' | 'mobile';
  readonly summary: string;
  readonly glass: {
    readonly chromeStyle: ChromeStyle;
    readonly backdropBlurPx: number;
    readonly backdropSaturatePct: number;
    readonly animateLayoutWidth: boolean;
  };
  readonly interaction: {
    readonly hoverMode: HoverMode;
    readonly scrollbarStyle: ScrollbarStyle;
    readonly motionScale: number;
    readonly overscrollBehavior: 'auto' | 'contain';
    readonly eagerPosterCount: number;
  };
  readonly compute: {
    readonly maxCanvasDim: number;
    readonly maxCanvasPixels: number;
    readonly wasmMaxThreads: number;
    readonly preferWebGpu: boolean;
    readonly maxConcurrentFetches: number;
  };
}

export const BROWSER_PROFILE_IDS: readonly BrowserProfileId[] = [
  'chromium-desktop',
  'chromium-mobile',
  'webkit-desktop',
  'webkit-mobile',
  'gecko-desktop',
  'gecko-mobile',
];

export const BROWSER_PROFILES: Readonly<Record<BrowserProfileId, BrowserProfile>> = {
  'chromium-desktop': {
    id: 'chromium-desktop',
    label: 'Chromium (Blink · Desktop)',
    shortLabel: 'Blink Desktop',
    engine: 'Blink',
    formFactor: 'desktop',
    summary: 'Crisp layered Liquid Glass, full SIMD/WebGPU eligibility, overlay scrollbars, and up to 4 WASM threads.',
    glass: { chromeStyle: 'crisp-layered', backdropBlurPx: 20, backdropSaturatePct: 180, animateLayoutWidth: true },
    interaction: { hoverMode: 'fine-pointer', scrollbarStyle: 'overlay', motionScale: 1, overscrollBehavior: 'auto', eagerPosterCount: 24 },
    compute: { maxCanvasDim: 16384, maxCanvasPixels: 268_435_456, wasmMaxThreads: 4, preferWebGpu: true, maxConcurrentFetches: 6 },
  },
  'chromium-mobile': {
    id: 'chromium-mobile',
    label: 'Chromium (Blink · Mobile)',
    shortLabel: 'Blink Mobile',
    engine: 'Blink',
    formFactor: 'mobile',
    summary: 'Lighter backdrop blur, touch-first hover guards, contained overscroll, and bounded 2-thread WASM budget.',
    glass: { chromeStyle: 'crisp-layered', backdropBlurPx: 12, backdropSaturatePct: 135, animateLayoutWidth: false },
    interaction: { hoverMode: 'touch-first', scrollbarStyle: 'native', motionScale: 0.85, overscrollBehavior: 'contain', eagerPosterCount: 10 },
    compute: { maxCanvasDim: 6000, maxCanvasPixels: 36_000_000, wasmMaxThreads: 2, preferWebGpu: false, maxConcurrentFetches: 4 },
  },
  'webkit-desktop': {
    id: 'webkit-desktop',
    label: 'Safari (WebKit · Desktop)',
    shortLabel: 'WebKit Desktop',
    engine: 'WebKit',
    formFactor: 'desktop',
    summary: 'macOS vibrancy glass, width-animation guard, native scrollbars, and conservative 2-thread WASM limit.',
    glass: { chromeStyle: 'vibrancy-glass', backdropBlurPx: 20, backdropSaturatePct: 180, animateLayoutWidth: false },
    interaction: { hoverMode: 'fine-pointer', scrollbarStyle: 'native', motionScale: 1, overscrollBehavior: 'auto', eagerPosterCount: 24 },
    compute: { maxCanvasDim: 8192, maxCanvasPixels: 67_108_864, wasmMaxThreads: 2, preferWebGpu: true, maxConcurrentFetches: 4 },
  },
  'webkit-mobile': {
    id: 'webkit-mobile',
    label: 'Safari (WebKit · Mobile)',
    shortLabel: 'WebKit Mobile',
    engine: 'WebKit',
    formFactor: 'mobile',
    summary: 'iOS 16 MP canvas ceiling, single-thread WASM memory guard, reduced blur, and touch-first vibrancy.',
    glass: { chromeStyle: 'vibrancy-glass', backdropBlurPx: 12, backdropSaturatePct: 135, animateLayoutWidth: false },
    interaction: { hoverMode: 'touch-first', scrollbarStyle: 'native', motionScale: 0.85, overscrollBehavior: 'contain', eagerPosterCount: 8 },
    compute: { maxCanvasDim: 4096, maxCanvasPixels: 16_000_000, wasmMaxThreads: 1, preferWebGpu: false, maxConcurrentFetches: 3 },
  },
  'gecko-desktop': {
    id: 'gecko-desktop',
    label: 'Firefox / Zen (Gecko · Desktop)',
    shortLabel: 'Gecko Desktop',
    engine: 'Gecko',
    formFactor: 'desktop',
    summary: 'Zen/Firefox vibrant chrome, thin scrollbars, smooth backdrop saturation, and multi-thread WASM fallback.',
    glass: { chromeStyle: 'gecko-vibrant', backdropBlurPx: 18, backdropSaturatePct: 160, animateLayoutWidth: true },
    interaction: { hoverMode: 'fine-pointer', scrollbarStyle: 'thin', motionScale: 1, overscrollBehavior: 'auto', eagerPosterCount: 24 },
    compute: { maxCanvasDim: 16384, maxCanvasPixels: 120_000_000, wasmMaxThreads: 4, preferWebGpu: false, maxConcurrentFetches: 5 },
  },
  'gecko-mobile': {
    id: 'gecko-mobile',
    label: 'Firefox (Gecko · Mobile)',
    shortLabel: 'Gecko Mobile',
    engine: 'Gecko',
    formFactor: 'mobile',
    summary: 'Bounded 4K canvas memory guard, lightweight mobile blur, and contained overscroll for Android Gecko.',
    glass: { chromeStyle: 'gecko-vibrant', backdropBlurPx: 12, backdropSaturatePct: 135, animateLayoutWidth: false },
    interaction: { hoverMode: 'touch-first', scrollbarStyle: 'native', motionScale: 0.85, overscrollBehavior: 'contain', eagerPosterCount: 8 },
    compute: { maxCanvasDim: 4096, maxCanvasPixels: 16_777_216, wasmMaxThreads: 2, preferWebGpu: false, maxConcurrentFetches: 3 },
  },
};

export interface BrowserDetectInput {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
}

/**
 * Pure detector returning one of the 6 canonical BrowserProfileIds.
 * On iOS/iPadOS every browser runs WebKit under the hood, so iOS always
 * maps to `webkit-mobile` regardless of CriOS/FxiOS tokens.
 */
export function detectBrowserProfileId(input?: BrowserDetectInput): BrowserProfileId {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const ua = input?.userAgent ?? nav?.userAgent ?? '';
  const platform = input?.platform ?? nav?.platform ?? '';
  const maxTouch = input?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;

  const isIpadDesktopMode = platform === 'MacIntel' && maxTouch > 1;
  const isIos = /iPhone|iPad|iPod/i.test(ua) || isIpadDesktopMode;
  if (isIos) return 'webkit-mobile';

  const isMobile = /Android|Mobile|Silk|Kindle|Opera Mini|IEMobile/i.test(ua);
  const isGecko = /Firefox|FxiOS|Gecko\/\d+/i.test(ua) && !/like Gecko/i.test(ua);
  if (isGecko) return isMobile ? 'gecko-mobile' : 'gecko-desktop';

  const isWebKit = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Brave|Vivaldi/i.test(ua);
  if (isWebKit) return isMobile ? 'webkit-mobile' : 'webkit-desktop';

  return isMobile ? 'chromium-mobile' : 'chromium-desktop';
}

export function resolveBrowserProfile(
  setting: BrowserProfileSetting = 'auto',
  input?: BrowserDetectInput
): BrowserProfile {
  if (setting !== 'auto' && setting in BROWSER_PROFILES) {
    return BROWSER_PROFILES[setting];
  }
  return BROWSER_PROFILES[detectBrowserProfileId(input)];
}

export function applyBrowserProfileDom(profile: BrowserProfile): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-browser-profile', profile.id);
  root.setAttribute('data-browser-engine', profile.engine.toLowerCase());
  root.setAttribute('data-chrome-style', profile.glass.chromeStyle);
  root.setAttribute('data-hover-mode', profile.interaction.hoverMode);
  root.setAttribute('data-scrollbar-style', profile.interaction.scrollbarStyle);
  root.style.setProperty('--profile-blur-px', `${profile.glass.backdropBlurPx}px`);
  root.style.setProperty('--profile-saturate-pct', `${profile.glass.backdropSaturatePct}%`);
  root.style.setProperty('--profile-motion-scale', String(profile.interaction.motionScale));
  root.style.setProperty('--profile-overscroll', profile.interaction.overscrollBehavior);
}

/** Zero-network WASM SIMD probe using the minimal valid SIMD v128 module. */
let cachedSimdSupport: boolean | null = null;
export function supportsWasmSimd(): boolean {
  if (cachedSimdSupport !== null) return cachedSimdSupport;
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.validate !== 'function') {
    cachedSimdSupport = false;
    return false;
  }
  try {
    // Minimal module containing a single `v128.const` instruction.
    cachedSimdSupport = WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0,
        253, 15, 253, 98, 11,
      ])
    );
  } catch {
    cachedSimdSupport = false;
  }
  return cachedSimdSupport;
}
