/**
 * EN | 日本語 switch. Changing language re-renders every translated string instantly;
 * the choice is saved to localStorage by i18next (key "bhx-lang", see src/i18n).
 */

import { useTranslation } from 'react-i18next'
import { LANGUAGES } from '../i18n'
import './LanguageToggle.css'

/** Segmented EN | 日本語 switch. Both options always visible: no guessing what a flag means. */
export function LanguageToggle() {
  const { t, i18n } = useTranslation()
  const active = i18n.resolvedLanguage ?? 'en'
  return (
    <div className="lang-toggle" role="group" aria-label={t('nav.language')}>
      {LANGUAGES.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-pressed={active === l.code}
          onClick={() => void i18n.changeLanguage(l.code)}
        >
          {l.label}
        </button>
      ))}
    </div>
  )
}
