/**
 * Three small challenges under the light-ray lab. No score and no timer: each shows "Done" once the aimed ray has met
 * its condition at some point (see challengeMet in rayLabModel.ts), and has a hint you can open if you are stuck.
 * The page owns which are done (it is told about every aim); this component only shows them.
 */

import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHALLENGES, type ChallengeId } from './rayLabModel'

export function RayChallenges({ done }: { done: Record<ChallengeId, boolean> }) {
  const { t } = useTranslation()
  const base = useId()
  const [hint, setHint] = useState<ChallengeId | null>(null)
  return (
    <section className="raychallenges" aria-labelledby={`${base}-h`}>
      <h2 id={`${base}-h`} className="doc__h2">
        {t('lab.rays.challenges.title')}
      </h2>
      <p className="raychallenges__lede">{t('lab.rays.challenges.lede')}</p>
      <ol className="raychallenges__list">
        {CHALLENGES.map((id) => {
          const open = hint === id
          return (
            <li key={id} className={done[id] ? 'is-done' : ''}>
              <div className="raychallenges__head">
                <span className="raychallenges__title">{t(`lab.rays.challenges.items.${id}.title`)}</span>
                <span className="raychallenges__status" role="status">
                  {done[id] ? (
                    t('lab.rays.challenges.done')
                  ) : (
                    <span className="visually-hidden">{t('lab.rays.challenges.todo')}</span>
                  )}
                </span>
              </div>
              <p className="raychallenges__text">{t(`lab.rays.challenges.items.${id}.text`)}</p>
              <button
                type="button"
                className="raychallenges__hint-btn"
                aria-expanded={open}
                aria-controls={`${base}-${id}`}
                onClick={() => setHint(open ? null : id)}
              >
                {t('lab.rays.challenges.hint')}
              </button>
              <p id={`${base}-${id}`} className="raychallenges__hint" hidden={!open}>
                {t(`lab.rays.challenges.items.${id}.hint`)}
              </p>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
