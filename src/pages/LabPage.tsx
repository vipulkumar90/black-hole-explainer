/**
 * The Lab: small experiments to poke at, separate from the story. This page is the hub; each card opens one
 * experiment on its own page (so nothing here touches the story or the sandbox). More cards arrive over time.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import './Pages.css'
import './LabPage.css'

/** The experiments, in order. `to` is the route; the text is in the locale files under lab.cards.<id>. */
const CARDS = [
  { id: 'rays', to: '/lab/rays' },
  { id: 'ring', to: '/lab/ring' },
  { id: 'merger', to: '/lab/merger' },
  { id: 'scale', to: '/lab/scale' },
  { id: 'spin', to: '/lab/spin' },
] as const

export function LabPage() {
  const { t } = useTranslation()
  return (
    <article className="doc lab">
      <h1 className="doc__title">{t('lab.title')}</h1>
      <p className="doc__lede">{t('lab.lede')}</p>
      <ul className="lab__cards">
        {CARDS.map((c) => (
          <li key={c.id}>
            <Link to={c.to} className="lab__card">
              <span className="lab__card-title">{t(`lab.cards.${c.id}.title`)}</span>
              <span className="lab__card-text">{t(`lab.cards.${c.id}.text`)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="doc__actions">
        <Link className="doc__link" to="/">
          {t('quiz.backToStory')}
        </Link>
        <Link className="doc__link" to="/sandbox">
          {t('nav.sandbox')}
        </Link>
      </div>
    </article>
  )
}
