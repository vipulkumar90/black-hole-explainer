/**
 * Phone/tablet chapter menu: a button in the top bar that opens a bottom sheet listing all chapters.
 * Built on the native <dialog> element, which gives focus trapping, Esc-to-close and a backdrop for free.
 */

import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router'
import { CHAPTERS, scrollToChapter, type ChapterId } from '../content/chapters'

/** Phone/tablet chapter menu: native <dialog> (focus trap, Esc, backdrop for free), styled as a bottom sheet. */
export function ChapterSheet({ active }: { active: ChapterId | null }) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current?.close()
  const navigate = useNavigate()
  const onStory = useLocation().pathname === '/'
  const goTo = (id: ChapterId) => {
    close()
    if (onStory)
      requestAnimationFrame(() => scrollToChapter(id)) // let the dialog release scroll first
    else navigate('/', { state: { chapter: id } }) // StoryPage scrolls there once its sections have mounted
  }

  return (
    <>
      <button
        type="button"
        className="icon-button chapter-sheet__open"
        onClick={() => dialog.current?.showModal()}
        aria-label={t('nav.chapters')}
        title={t('nav.chapters')}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M4 7h16M4 12h11M4 17h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>

      <dialog
        ref={dialog}
        className="chapter-sheet"
        aria-label={t('nav.chapters')}
        onClick={(e) => {
          // A tap on the backdrop closes; a tap on the sheet's own padding must not. (Both report the dialog as the
          // target, so compare with its box.)
          const r = dialog.current?.getBoundingClientRect()
          if (r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close()
        }}
      >
        <div className="chapter-sheet__handle" aria-hidden="true" />
        <header className="chapter-sheet__head">
          <h2>{t('nav.chapters')}</h2>
          <button type="button" className="icon-button" onClick={close} aria-label={t('nav.close')}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <ol className="chapter-sheet__list">
          {CHAPTERS.map((id, i) => (
            <li key={id}>
              <button type="button" aria-current={active === id ? 'step' : undefined} onClick={() => goTo(id)}>
                <span className="tabular">{String(i + 1).padStart(2, '0')}</span>
                {t(`chapters.${id}.title`)}
              </button>
            </li>
          ))}
        </ol>
        <Link className="chapter-sheet__sandbox" to="/sandbox" onClick={close}>
          {t('nav.sandbox')}
        </Link>
        <Link className="chapter-sheet__sandbox" to="/lab" onClick={close}>
          {t('nav.lab')}
        </Link>
      </dialog>
    </>
  )
}
