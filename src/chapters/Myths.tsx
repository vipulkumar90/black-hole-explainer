/**
 * Chapter 10: Myths vs facts. Five common misconceptions; each is a native <details> disclosure, so it works with a
 * keyboard and screen readers without extra code. Tap a myth to reveal the correction.
 */

import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { ChapterBody } from '../components/Glossary'
import '../components/widgets/widgets.css'

const IDS = ['vacuum', 'escape', 'hole', 'crushed', 'unseen'] as const

export function Myths() {
  const { t } = useTranslation()
  return (
    <>
      <ChapterBody k="chapters.myths.body" />
      <div className="widget myths">
        {IDS.map((id) => (
          <details key={id} className="myth">
            <summary>
              <span className="myth__label">{t('chapters.myths.widget.myth')}</span>
              {t(`chapters.myths.widget.items.${id}.myth`)}
            </summary>
            <p>
              <strong>{t('chapters.myths.widget.fact')}</strong> {t(`chapters.myths.widget.items.${id}.fact`)}
            </p>
          </details>
        ))}
        <Link className="widget__link" to="/quiz">
          {t('quiz.cta')}
        </Link>
      </div>
    </>
  )
}
