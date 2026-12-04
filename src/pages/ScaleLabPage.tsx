/**
 * Scale ladder: from a planet-mass black hole to a giant one, how big is the horizon?
 * The experiment is components/lab/ScaleLab; this page frames it.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ScaleLab } from '../components/lab/ScaleLab'
import './Pages.css'

export function ScaleLabPage() {
  const { t } = useTranslation()
  return (
    <article className="doc">
      <h1 className="doc__title">{t('lab.cards.scale.title')}</h1>
      <p className="doc__lede">{t('lab.cards.scale.text')}</p>
      <ScaleLab />
      <div className="doc__actions">
        <Link className="doc__link" to="/lab">
          {t('lab.back')}
        </Link>
      </div>
    </article>
  )
}
