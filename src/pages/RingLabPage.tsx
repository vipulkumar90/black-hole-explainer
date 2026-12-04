/**
 * Einstein-ring toy: line a distant galaxy up behind a heavy lens and watch its light bend into a ring.
 * The experiment is components/lab/RingLab; this page frames it.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { RingLab } from '../components/lab/RingLab'
import './Pages.css'

export function RingLabPage() {
  const { t } = useTranslation()
  return (
    <article className="doc">
      <h1 className="doc__title">{t('lab.cards.ring.title')}</h1>
      <p className="doc__lede">{t('lab.cards.ring.text')}</p>
      <RingLab />
      <p className="doc__note">{t('lab.ring.note')}</p>
      <div className="doc__actions">
        <Link className="doc__link" to="/lab">
          {t('lab.back')}
        </Link>
      </div>
    </article>
  )
}
