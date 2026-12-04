/**
 * Spin and the shadow: how a black hole's rotation reshapes its shadow. The experiment is components/lab/SpinLab;
 * this page frames it and says plainly what is exact and what the live black hole elsewhere on the site does not do.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SpinLab } from '../components/lab/SpinLab'
import './Pages.css'

export function SpinLabPage() {
  const { t } = useTranslation()
  return (
    <article className="doc">
      <h1 className="doc__title">{t('lab.cards.spin.title')}</h1>
      <p className="doc__lede">{t('lab.cards.spin.text')}</p>
      <SpinLab />
      <p className="doc__note">{t('lab.spin.note')}</p>
      <div className="doc__actions">
        <Link className="doc__link" to="/lab">
          {t('lab.back')}
        </Link>
      </div>
    </article>
  )
}
