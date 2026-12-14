export type Lang = 'en' | 'ko' | 'ru';
export const LANGS: readonly Lang[] = ['en', 'ko', 'ru'];
export const LANG_NAMES: Record<Lang, string> = { en: 'English', ko: '한국어', ru: 'Русский' };

type Dict = Record<string, string>;
export type Pack = Record<Lang, Dict>;

const dicts: Pack = { en: {}, ko: {}, ru: {} };
let current: Lang = 'en';

/** Each string module registers its own keys. Every key must exist in all three languages. */
export function registerStrings(pack: Pack): void {
  for (const lang of LANGS) Object.assign(dicts[lang], pack[lang]);
}

export const getLang = (): Lang => current;

export function setLang(lang: Lang): void {
  current = lang;
  document.documentElement.lang = lang;
}

export function detectLang(): Lang {
  const nav = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return (LANGS as readonly string[]).includes(nav) ? (nav as Lang) : 'en';
}

type Vars = Record<string, string | number>;

const fill = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

/** Translate a key; falls back to English, then to the key itself. */
export function t(key: string, vars?: Vars): string {
  return fill(dicts[current][key] ?? dicts.en[key] ?? key, vars);
}

/**
 * Plural-aware translate. Looks up `${key}.${category}` where category comes from
 * Intl.PluralRules (en: one/other, ru: one/few/many/other, ko: other), then `${key}.other`.
 * `{n}` is filled with the formatted count.
 */
export function tn(key: string, n: number, vars?: Vars): string {
  const cat = new Intl.PluralRules(current).select(n);
  const d = dicts[current];
  const s = d[`${key}.${cat}`] ?? d[`${key}.other`] ?? dicts.en[`${key}.other`] ?? key;
  return fill(s, { n: fmtNum(n), ...vars });
}

export function fmtNum(n: number, digits = 0): string {
  return new Intl.NumberFormat(current, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

/** Milliseconds as a localized string with unit, e.g. "312 ms" (non-breaking space, so it never wraps). */
export const fmtMs = (ms: number | null): string => (ms == null ? '–' : `${fmtNum(Math.round(ms))}\u00a0${t('unit.ms')}`);

export const fmtPct = (ratio: number): string => `${fmtNum(Math.round(ratio * 100))}%`;
