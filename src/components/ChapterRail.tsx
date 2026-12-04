/**
 * Desktop chapter index (≥ 1024px): a vertical list of chapter numbers on the left edge.
 * Hover/focus reveals each title; the chapter you're reading is highlighted (aria-current).
 * Hidden on smaller screens, where ChapterSheet does the same job.
 */

import { useTranslation } from 'react-i18next'
import { CHAPTERS, scrollToChapter, type ChapterId } from '../content/chapters'

/** Desktop-only vertical index. Labels reveal on hover/focus; numbers always visible. */
export function ChapterRail({ active }: { active: ChapterId | null }) {
  const { t } = useTranslation()
  return (
    <nav className="chapter-rail" aria-label={t('nav.chapters')}>
      <ol>
        {CHAPTERS.map((id, i) => (
          <li key={id}>
            <button
              type="button"
              aria-current={active === id ? 'step' : undefined}
              onClick={() => scrollToChapter(id)}
            >
              <span className="chapter-rail__num tabular">{String(i + 1).padStart(2, '0')}</span>
              <span className="chapter-rail__label">{t(`chapters.${id}.title`)}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}
