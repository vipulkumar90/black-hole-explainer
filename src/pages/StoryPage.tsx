import { Trans, useTranslation } from 'react-i18next'
import { ChapterRail } from '../components/ChapterRail'
import { SceneBackdrop } from '../components/SceneBackdrop'
import { CHAPTERS, chapterDomId, scrollToChapter, type ChapterId } from '../content/chapters'
import './StoryPage.css'

export function StoryPage({ active }: { active: ChapterId | null }) {
  const { t } = useTranslation()

  return (
    <>
      <SceneBackdrop />
      <ChapterRail active={active} />

      <section className="hero" aria-labelledby="hero-title">
        <p className="hero__kicker">{t('hero.kicker')}</p>
        <h1 id="hero-title" className="hero__title">
          <Trans i18nKey="hero.title" components={{ accent: <em /> }} />
        </h1>
        <p className="hero__lede">{t('hero.lede')}</p>
        <button type="button" className="hero__cta" onClick={() => scrollToChapter(CHAPTERS[0])}>
          {t('hero.cta')}
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M12 5v14m0 0-6-6m6 6 6-6" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          </svg>
        </button>
      </section>

      {CHAPTERS.map((id, i) => (
        <section key={id} id={chapterDomId(id)} className="chapter" aria-labelledby={`${id}-title`}>
          <article className="chapter__card">
            <p className="chapter__num tabular" aria-hidden="true">
              {String(i + 1).padStart(2, '0')}
            </p>
            <p className="chapter__label">{t('chapter.label', { n: i + 1 })}</p>
            <h2 id={`${id}-title`} className="chapter__title">
              {t(`chapters.${id}.title`)}
            </h2>
            <p className="chapter__teaser">{t(`chapters.${id}.teaser`)}</p>
            <p className="chapter__soon">{t('chapter.comingSoon')}</p>
          </article>
        </section>
      ))}
    </>
  )
}
