// src/lib/i18n/messages.ts
//
// Zero-dependency lazy message-pack loader reading standard Inlang/Paraglide
// `messages/<lang>.json` catalogs. Unused locales stay out of the main bundle
// via Vite dynamic import chunks, with English fallback for any missing key.

import enMessages from '../../../messages/en.json' with { type: 'json' };
import { getBaseLanguage, getLocale, type SupportedLocale } from './locale.ts';

export type MessageKey = keyof typeof enMessages;
export type MessageDict = Record<string, string>;

const FALLBACK: MessageDict = enMessages as MessageDict;
const LOADED = new Map<string, MessageDict>([['en', FALLBACK]]);

const LOADERS: Readonly<Record<string, () => Promise<{ default: MessageDict }>>> = {
  hi: () => import('../../../messages/hi.json', { with: { type: 'json' } }),
  es: () => import('../../../messages/es.json', { with: { type: 'json' } }),
  fr: () => import('../../../messages/fr.json', { with: { type: 'json' } }),
  pt: () => import('../../../messages/pt.json', { with: { type: 'json' } }),
  de: () => import('../../../messages/de.json', { with: { type: 'json' } }),
  ja: () => import('../../../messages/ja.json', { with: { type: 'json' } }),
  ko: () => import('../../../messages/ko.json', { with: { type: 'json' } }),
  zh: () => import('../../../messages/zh.json', { with: { type: 'json' } }),
  ar: () => import('../../../messages/ar.json', { with: { type: 'json' } }),
  ta: () => import('../../../messages/ta.json', { with: { type: 'json' } }),
  te: () => import('../../../messages/te.json', { with: { type: 'json' } }),
  tr: () => import('../../../messages/tr.json', { with: { type: 'json' } }),
  ru: () => import('../../../messages/ru.json', { with: { type: 'json' } }),
  id: () => import('../../../messages/id.json', { with: { type: 'json' } }),
};

export const SUPPORTED_MESSAGE_LANGS = ['en', ...Object.keys(LOADERS)] as const;

export async function loadLocaleMessages(locale: SupportedLocale = getLocale()): Promise<MessageDict> {
  const lang = getBaseLanguage(locale);
  const existing = LOADED.get(lang);
  if (existing) return existing;
  const loader = LOADERS[lang];
  if (!loader) return FALLBACK;
  try {
    const mod = await loader();
    const dict = { ...FALLBACK, ...mod.default };
    LOADED.set(lang, dict);
    return dict;
  } catch {
    return FALLBACK;
  }
}

export function formatMessage(
  template: string,
  params?: Readonly<Record<string, string | number>>
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match
  );
}

export function t(
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
  locale: SupportedLocale = getLocale()
): string {
  const dict = LOADED.get(getBaseLanguage(locale)) ?? FALLBACK;
  const raw = dict[key] ?? FALLBACK[key] ?? key;
  return formatMessage(raw, params);
}
