/**
 * Sources and credits: where the numbers come from, what the picture and the widgets simplify, and who made what.
 * The data lives in content/sources.ts; the wording is in the locale files.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { APPROXIMATIONS, SOURCES } from '../content/sources'
import './Pages.css'
import './SourcesPage.css'

export function SourcesPage() {
  const { t } = useTranslation()
  return (
    <article className="doc sources">
      <h1 className="doc__title">{t('sources.title')}</h1>
      <p className="doc__lede">{t('sources.lede')}</p>

      <h2 className="doc__h2">{t('sources.factsTitle')}</h2>
      <ul className="sources__list">
        {SOURCES.map((s) => (
          <li key={s.id}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {t(`sources.items.${s.id}.title`)}
              <span className="visually-hidden"> {t('sources.newTab')}</span>
            </a>
            <span>{t(`sources.items.${s.id}.note`)}</span>
          </li>
        ))}
      </ul>

      <h2 className="doc__h2">{t('sources.approxTitle')}</h2>
      <p className="sources__intro">{t('sources.approxLede')}</p>
      <ul className="sources__plain">
        {APPROXIMATIONS.map((a) => (
          <li key={a}>{t(`sources.approx.${a}`)}</li>
        ))}
      </ul>

      <h2 className="doc__h2">{t('sources.creditsTitle')}</h2>
      <ul className="sources__plain">
        <li>{t('sources.credits.made')}</li>
        <li>{t('sources.credits.fonts')}</li>
        <li>{t('sources.credits.tech')}</li>
        <li>{t('sources.credits.original')}</li>
      </ul>

      <div className="doc__actions">
        <Link className="doc__link" to="/">
          {t('quiz.backToStory')}
        </Link>
        <a className="doc__link" href="https://github.com/vipulkumar90/black-hole-explainer">
          {t('footer.source')}
        </a>
      </div>
    </article>
  )
}
