/**
 * Light-ray lab: fire beams of light past a black hole and see which escape, which loop around, which are swallowed.
 * The experiment is components/lab/RayLab; this page frames it and keeps track of which challenges have been met.
 */

import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { RayChallenges } from '../components/lab/RayChallenges'
import { RayLab } from '../components/lab/RayLab'
import { CHALLENGES, challengeMet, type ChallengeId } from '../components/lab/rayLabModel'
import type { RayResult } from '../physics/rays'
import '../components/lab/RayChallenges.css'
import './Pages.css'

export function RayLabPage() {
  const { t } = useTranslation()
  const [done, setDone] = useState<Record<ChallengeId, boolean>>({ pass: false, turn: false, edge: false })
  // Every aim is checked against each challenge; once met, a challenge stays done for this visit.
  const onAim = useCallback((b: number, r: RayResult) => {
    setDone((d) => {
      const next = { ...d }
      for (const id of CHALLENGES) if (!d[id] && challengeMet(id, b, r)) next[id] = true
      return CHALLENGES.some((id) => next[id] !== d[id]) ? next : d // unchanged: no re-render
    })
  }, [])
  return (
    <article className="doc">
      <h1 className="doc__title">{t('lab.cards.rays.title')}</h1>
      <p className="doc__lede">{t('lab.cards.rays.text')}</p>
      <RayLab onAim={onAim} />
      <RayChallenges done={done} />
      <div className="doc__actions">
        <Link className="doc__link" to="/lab">
          {t('lab.back')}
        </Link>
      </div>
    </article>
  )
}
