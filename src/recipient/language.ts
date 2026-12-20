import type { Language } from './strings';

const LANGUAGE_KEY = 'farfield/lang';

export const languageNames = {
  en: 'English',
  fr: 'Français',
  ht: 'Kreyòl ayisyen',
  es: 'Español',
  pt: 'Português',
  uk: 'Українська',
  ru: 'Русский',
  ar: 'العربية',
  prs: 'دری',
  ps: 'پښتو',
  tr: 'Türkçe',
  sw: 'Kiswahili',
  so: 'Soomaali',
  am: 'አማርኛ',
  ha: 'Hausa',
  bn: 'বাংলা',
  my: 'မြန်မာ',
  tl: 'Filipino',
} as const satisfies Record<Language, string>;

export function direction(language: Language) {
  return language === 'ar' || language === 'prs' || language === 'ps' ? 'rtl' : 'ltr';
}

function isLanguage(value: string | null | undefined): value is Language {
  return !!value && Object.prototype.hasOwnProperty.call(languageNames, value);
}

function matchLanguage(locale: string) {
  const [base, ...parts] = locale.toLowerCase().split('-');
  if (base === 'fa' && (parts[0] === 'af' || (parts[0] === 'arab' && parts[1] === 'af'))) return 'prs';
  if (base === 'fil') return 'tl';
  return base;
}

type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function createLanguagePreference(languages: readonly string[], getStorage: () => LanguageStorage) {
  let storage: LanguageStorage | undefined;
  let saved: string | null | undefined;
  try {
    const candidate = getStorage();
    saved = candidate.getItem(LANGUAGE_KEY);
    storage = candidate;
  } catch { /* The choice can still be remembered in memory. */ }
  let language = isLanguage(saved) ? saved
    : languages.map(matchLanguage).find(isLanguage) ?? 'en';

  return {
    get language() { return language; },
    get dir() { return direction(language); },
    select(next: Language): void {
      language = next;
      try { storage?.setItem(LANGUAGE_KEY, next); } catch { /* Keep the current choice in memory. */ }
    },
  };
}

export type LanguagePreference = Pick<ReturnType<typeof createLanguagePreference>, 'language' | 'select'>;

export function browserLanguage(): LanguagePreference {
  const preference = createLanguagePreference(navigator.languages ?? [], () => window.localStorage);
  function apply() {
    document.documentElement.lang = preference.language;
    document.documentElement.dir = preference.dir;
  }
  apply();
  return {
    get language() { return preference.language; },
    select(language) {
      preference.select(language);
      apply();
    },
  };
}
