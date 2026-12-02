import en from './locales/en.json';
import hi from './locales/hi.json';
import gu from './locales/gu.json';

export type SupportedLanguage = 'en' | 'hi' | 'gu';
export type TranslationKey = keyof typeof en;
export type TranslationDictionary = Record<TranslationKey, string>;

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['en', 'hi', 'gu'];

export const LOCALE_DICTIONARIES: Record<SupportedLanguage, TranslationDictionary> = {
  en,
  hi,
  gu,
};

export function isSupportedLanguage(value: string | null | undefined): value is SupportedLanguage {
  return value === 'en' || value === 'hi' || value === 'gu';
}

export function translate(
  language: SupportedLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const dictionary = LOCALE_DICTIONARIES[language] ?? LOCALE_DICTIONARIES.en;
  let text = dictionary[key] ?? LOCALE_DICTIONARIES.en[key] ?? key;

  if (params) {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      text = text.replaceAll(`{{${paramKey}}}`, String(paramValue));
    }
  }
  return text;
}
