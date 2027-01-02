// src/lib/i18n/locale.ts
//
// Client-side locale registry & persistence for global TMDB display text
// and UI message packs. Pure TypeScript, zero Svelte imports, Node 26 safe.

import { safeGet, safeRemove, safeSet } from '../storage.ts';

export const LOCALE_STORAGE_KEY = 'cinematch-locale:v1';

export interface LocaleDescriptor {
  readonly code: SupportedLocale;
  readonly label: string;
  readonly nativeLabel: string;
  readonly rtl?: boolean;
}

export const SUPPORTED_LOCALES = [
  { code: 'en-US', label: 'English', nativeLabel: 'English' },
  { code: 'hi-IN', label: 'Hindi', nativeLabel: 'हिन्दी' },
  { code: 'es-ES', label: 'Spanish', nativeLabel: 'Español' },
  { code: 'fr-FR', label: 'French', nativeLabel: 'Français' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)', nativeLabel: 'Português' },
  { code: 'de-DE', label: 'German', nativeLabel: 'Deutsch' },
  { code: 'it-IT', label: 'Italian', nativeLabel: 'Italiano' },
  { code: 'ja-JP', label: 'Japanese', nativeLabel: '日本語' },
  { code: 'ko-KR', label: 'Korean', nativeLabel: '한국어' },
  { code: 'zh-CN', label: 'Chinese (Simplified)', nativeLabel: '简体中文' },
  { code: 'ar-SA', label: 'Arabic', nativeLabel: 'العربية', rtl: true },
  { code: 'ta-IN', label: 'Tamil', nativeLabel: 'தமிழ்' },
  { code: 'te-IN', label: 'Telugu', nativeLabel: 'తెలుగు' },
  { code: 'bn-BD', label: 'Bengali', nativeLabel: 'বাংলা' },
  { code: 'ml-IN', label: 'Malayalam', nativeLabel: 'മലയാളം' },
  { code: 'tr-TR', label: 'Turkish', nativeLabel: 'Türkçe' },
  { code: 'ru-RU', label: 'Russian', nativeLabel: 'Русский' },
  { code: 'id-ID', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia' },
  { code: 'th-TH', label: 'Thai', nativeLabel: 'ไทย' },
  { code: 'pl-PL', label: 'Polish', nativeLabel: 'Polski' },
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]['code'];

const LOCALE_SET = new Set<string>(SUPPORTED_LOCALES.map((l) => l.code));
const LOCALE_BY_BASE = new Map<string, SupportedLocale>();
for (const entry of SUPPORTED_LOCALES) {
  const base = entry.code.split('-')[0]!.toLowerCase();
  if (!LOCALE_BY_BASE.has(base)) LOCALE_BY_BASE.set(base, entry.code);
}

type Listener = (locale: SupportedLocale) => void;
const listeners = new Set<Listener>();

export function isSupportedLocale(raw: unknown): raw is SupportedLocale {
  return typeof raw === 'string' && LOCALE_SET.has(raw);
}

export function isRtlLocale(locale: SupportedLocale): boolean {
  return locale.startsWith('ar-');
}

export function getBaseLanguage(locale: SupportedLocale): string {
  return locale.split('-')[0]!.toLowerCase();
}

export function normalizeLocale(raw: string | undefined | null): SupportedLocale | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replaceAll('_', '-');
  if (isSupportedLocale(trimmed)) return trimmed;
  const base = trimmed.split('-')[0]?.toLowerCase() ?? '';
  return LOCALE_BY_BASE.get(base) ?? null;
}

export function detectLocale(): SupportedLocale {
  if (typeof navigator === 'undefined') return 'en-US';
  const candidates = [...(Array.isArray(navigator.languages) ? navigator.languages : []), navigator.language];
  for (const cand of candidates) {
    const matched = normalizeLocale(cand);
    if (matched) return matched;
  }
  return 'en-US';
}

export function getLocaleOverride(): SupportedLocale | null {
  const saved = safeGet(LOCALE_STORAGE_KEY);
  return isSupportedLocale(saved) ? saved : null;
}

export function getLocale(): SupportedLocale {
  return getLocaleOverride() ?? detectLocale();
}

export function applyLocaleToDocument(locale: SupportedLocale): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.lang = locale;
  document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
}

export function setLocale(locale: SupportedLocale | null): SupportedLocale {
  if (locale === null) safeRemove(LOCALE_STORAGE_KEY);
  else if (isSupportedLocale(locale)) safeSet(LOCALE_STORAGE_KEY, locale);
  const effective = getLocale();
  applyLocaleToDocument(effective);
  for (const fn of listeners) fn(effective);
  return effective;
}

export function subscribeLocale(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
