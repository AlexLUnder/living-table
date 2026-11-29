import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import it, { type ItDictionary } from './locales/it';
import en from './locales/en';

export type Lang = 'it' | 'en';

export const LANGS: readonly Lang[] = ['it', 'en'];

/** Every valid translation key: `'<namespace>.<name>'`. */
export type TKey = {
  [NS in keyof ItDictionary]: `${NS & string}.${keyof ItDictionary[NS] & string}`;
}[keyof ItDictionary];

type PluralBase<K> = K extends `${infer B}_one` ? (`${B}_other` extends TKey ? B : never) : never;
/** Base of a plural pair: `'<ns>.<name>'` where both `<name>_one` and `<name>_other` exist. */
export type TPluralKey = PluralBase<TKey>;

export type TVars = Record<string, string | number>;

const STORAGE_KEY = 'lt.lang';

const DICTS: Record<Lang, Record<string, Record<string, string>>> = {
  it: it as unknown as Record<string, Record<string, string>>,
  en: en as unknown as Record<string, Record<string, string>>,
};

function lookup(lang: Lang, key: string): string | undefined {
  const dot = key.indexOf('.');
  if (dot < 0) return undefined;
  const ns = key.slice(0, dot);
  const name = key.slice(dot + 1);
  return DICTS[lang][ns]?.[name] ?? DICTS.it[ns]?.[name];
}

function interpolate(text: string, vars?: TVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
  );
}

export function isLang(value: unknown): value is Lang {
  return value === 'it' || value === 'en';
}

/** Saved choice (localStorage `lt.lang`), else browser language ("it*" -> it, otherwise en). */
export function detectLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // localStorage unavailable
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : '';
  return nav.toLowerCase().startsWith('it') ? 'it' : 'en';
}

/** BCP 47 locale for dates/numbers. */
export function localeOf(lang: Lang): 'it-IT' | 'en-US' {
  return lang === 'it' ? 'it-IT' : 'en-US';
}

let currentLang: Lang = typeof window !== 'undefined' ? detectLang() : 'it';

/** Current UI language, for code outside React (kept in sync by LanguageProvider). */
export function getLang(): Lang {
  return currentLang;
}

/** Non-hook translation. Falls back to Italian, then to the key itself. */
export function translate(lang: Lang, key: TKey, vars?: TVars): string {
  return interpolate(lookup(lang, key) ?? key, vars);
}

/** Non-hook plural: picks `<key>_one` when count === 1, else `<key>_other`; `{count}` is available. */
export function translatePlural(lang: Lang, key: TPluralKey, count: number, vars?: TVars): string {
  const full = `${key}_${count === 1 ? 'one' : 'other'}`;
  return interpolate(lookup(lang, full) ?? full, { count, ...vars });
}

/**
 * Display lookup for a dynamic key (e.g. a stored Italian value): returns the
 * translation if the key exists, otherwise `fallback` (usually the raw value).
 */
export function translateOr(lang: Lang, key: string, fallback: string, vars?: TVars): string {
  const found = lookup(lang, key);
  return found === undefined ? fallback : interpolate(found, vars);
}

function applyDocumentLang(lang: Lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.title = translate(lang, 'app.documentTitle');
}

export interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TKey, vars?: TVars) => string;
  tn: (key: TPluralKey, count: number, vars?: TVars) => string;
  tOr: (key: string, fallback: string, vars?: TVars) => string;
  locale: 'it-IT' | 'en-US';
}

const I18nContext = createContext<I18nValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => currentLang);

  useEffect(() => {
    currentLang = lang;
    applyDocumentLang(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // localStorage unavailable
    }
    currentLang = next;
    applyDocumentLang(next);
    setLangState(next);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      t: (key, vars) => translate(lang, key, vars),
      tn: (key, count, vars) => translatePlural(lang, key, count, vars),
      tOr: (key, fallback, vars) => translateOr(lang, key, fallback, vars),
      locale: localeOf(lang),
    }),
    [lang, setLang]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <LanguageProvider>');
  return ctx;
}
