/**
 * Merger lab: hear and see two black holes spiral together, the kind of signal LIGO detected as GW150914.
 * The experiment is components/lab/MergerLab; this page frames it and states the facts it is based on.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { MergerLab } from '../components/lab/MergerLab'
import './Pages.css'

export function MergerLabPage() {
  const { t } = useTranslation()
  return (
    <article className="doc">
      <h1 className="doc__title">{t('lab.cards.merger.title')}</h1>
      <p className="doc__lede">{t('lab.cards.merger.text')}</p>
      <MergerLab />
      <p className="doc__note">{t('lab.merger.note')}</p>
      <div className="doc__actions">
        <Link className="doc__link" to="/lab">
          {t('lab.back')}
        </Link>
      </div>
    </article>
  )
}
