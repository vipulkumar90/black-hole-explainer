/**
 * Translations setup (i18next). All user-facing text lives in src/locales/en.json and ja.json;
 * components read it with t('key'). Language is detected from the saved choice, then the browser.
 */

import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'
import en from '../locales/en.json'
import ja from '../locales/ja.json'

/** Same key as the inline script in index.html (bhx- prefix: github.io projects share localStorage). */
export const LANG_KEY = 'bhx-lang'
export const LANGUAGES = [
  { code: 'en', label: 'EN', name: 'English' },
  { code: 'ja', label: '日本語', name: '日本語' },
] as const
export type Lang = (typeof LANGUAGES)[number]['code']

const syncHtml = (lng: string) => {
  const lang: Lang = lng.startsWith('ja') ? 'ja' : 'en'
  document.documentElement.lang = lang
  if (lang === 'ja') void import('./japaneseFonts')
  document.title = i18n.t('meta.title') + (lang === 'ja' ? ' · Black Hole Explainer' : ' · ブラックホール解説')
}

i18n.on('languageChanged', syncHtml)

// Resources are bundled (no network), so init is synchronous enough to avoid a text flash.
void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en }, ja: { translation: ja } },
    supportedLngs: ['en', 'ja'],
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANG_KEY,
      caches: ['localStorage'],
    },
    react: { useSuspense: false },
  })

export default i18n
