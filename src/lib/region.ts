// src/lib/region.ts — which country's streaming availability to show.
//
// TMDB's /watch/providers (JustWatch data underneath) returns a different
// answer per region because of real licensing differences — the same
// title can be on one service in one country and unavailable, or on a
// different service entirely, in another. tmdb.ts used to guess this
// once from the browser's locale and never let the user change it, which
// breaks for anyone whose OS/browser language doesn't match where they
// actually subscribe (a US Netflix account with the OS set to en-GB, a
// traveler checking what's available at home, someone who just prefers
// a different language locale than their country). This module makes
// that pick explicit and overridable, persisted the same way theme.ts
// persists dark/light: a plain localStorage string, read fresh each call
// so it stays in sync with whatever the region selector last set.

import { safeGet, safeRemove, safeSet } from './storage.ts';

export interface RegionOption {
  code: string;
  name: string;
}

// TMDB/JustWatch supports many more territories than this, but the full
// list is >100 entries of long-tail coverage; this is the set of markets
// JustWatch has substantial catalog data for. "More on TMDB" isn't
// offered here — the region only controls which provider list we render,
// and a wrong-but-close guess (e.g. defaulting to US) is more useful than
// a 100-entry dropdown for a feature most people will never open.
export const REGIONS: RegionOption[] = [
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'AU', name: 'Australia' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'IE', name: 'Ireland' },
  { code: 'IN', name: 'India' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'ES', name: 'Spain' },
  { code: 'IT', name: 'Italy' },
  { code: 'PT', name: 'Portugal' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'BE', name: 'Belgium' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'AT', name: 'Austria' },
  { code: 'SE', name: 'Sweden' },
  { code: 'NO', name: 'Norway' },
  { code: 'DK', name: 'Denmark' },
  { code: 'FI', name: 'Finland' },
  { code: 'PL', name: 'Poland' },
  { code: 'CZ', name: 'Czech Republic' },
  { code: 'GR', name: 'Greece' },
  { code: 'TR', name: 'Turkey' },
  { code: 'RU', name: 'Russia' },
  { code: 'UA', name: 'Ukraine' },
  { code: 'ZA', name: 'South Africa' },
  { code: 'NG', name: 'Nigeria' },
  { code: 'EG', name: 'Egypt' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'IL', name: 'Israel' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'CN', name: 'China' },
  { code: 'HK', name: 'Hong Kong' },
  { code: 'TW', name: 'Taiwan' },
  { code: 'SG', name: 'Singapore' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'TH', name: 'Thailand' },
  { code: 'ID', name: 'Indonesia' },
  { code: 'PH', name: 'Philippines' },
  { code: 'VN', name: 'Vietnam' },
  { code: 'PK', name: 'Pakistan' },
  { code: 'BR', name: 'Brazil' },
  { code: 'MX', name: 'Mexico' },
  { code: 'AR', name: 'Argentina' },
  { code: 'CL', name: 'Chile' },
  { code: 'CO', name: 'Colombia' },
  { code: 'PE', name: 'Peru' },
];

const STORAGE_KEY = 'cinematch-region';

const VALID_REGION_CODES = new Set(REGIONS.map((r) => r.code));

/** Best-effort guess from the browser's locale (e.g. "en-GB" → "GB", "zh-Hans-CN" → "CN").
 * Falls back to US when the locale carries no supported 2-letter region. */
export function guessBrowserRegion(): string {
  try {
    const raw = navigator.languages?.[0] ?? navigator.language;
    if (!raw) return 'US';
    let candidate: string | undefined;
    if (typeof Intl !== 'undefined' && typeof Intl.Locale === 'function') {
      const parsed = new Intl.Locale(raw);
      candidate = parsed.region ?? parsed.maximize().region;
    } else {
      const parts = raw.split('-');
      candidate = parts.slice(1).find((p) => /^[a-zA-Z]{2}$/.test(p));
    }
    const upper = candidate?.toUpperCase();
    return upper && VALID_REGION_CODES.has(upper) ? upper : 'US';
  } catch {
    return 'US';
  }
}

/** The region actually used for provider lookups: a manually-picked
 * override if one is stored, else the browser-locale guess. Always
 * returns a valid 2-letter code — never assume localStorage works. */
export function getRegion(): string {
  return getRegionOverride() ?? guessBrowserRegion();
}

/** Just the explicit override, or null if the user hasn't picked one
 * (i.e. still on the auto-detected region). Used by the region selector
 * to show "Auto-detected" vs a specific chosen country. */
export function getRegionOverride(): string | null {
  const stored = safeGet(STORAGE_KEY);
  return stored && REGIONS.some((r) => r.code === stored) ? stored : null;
}

/** Pass null to clear the override and go back to auto-detecting. */
export function setRegion(code: string | null): void {
  if (code) safeSet(STORAGE_KEY, code);
  else safeRemove(STORAGE_KEY);
}

export function regionName(code: string): string {
  return REGIONS.find((r) => r.code === code)?.name ?? code;
}
