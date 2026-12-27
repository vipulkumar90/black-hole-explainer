/**
 * The scrolling explainer: a hero, then one <section> per chapter (order from src/content/chapters.ts).
 * The black hole canvas stays pinned behind everything; the text scrolls over it.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { ChapterRail } from '../components/ChapterRail'
import { SceneBackdrop } from '../components/SceneBackdrop'
import { CHAPTER_BODIES } from '../chapters'
import { CHAPTERS, chapterDomId, scrollToChapter, sceneFor, type ChapterId } from '../content/chapters'
import { StorySceneContext, type SceneOverride } from '../content/storyScene'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { usePeekLayout } from '../hooks/usePeekLayout'
import { useRenderPrefs } from '../hooks/useRenderPrefs'
import { PLATE_BREAKPOINT } from '../scene/view'
import './StoryPage.css'

/**
 * "Plate and page": the live render is the plate (left / top), the explainer text is the page (right / below).
 * The page is one continuous column behind every section, so the story reads like a single essay.
 */
export function StoryPage({ active }: { active: ChapterId | null }) {
  const { t } = useTranslation()
  const { quality } = useRenderPrefs()
  const plate = useMediaQuery(`(min-width: ${PLATE_BREAKPOINT}px)`)
  // Phone, reading a chapter: the hole stays visible in a strip above the text. (A landscape phone is too short for
  // a strip: there the text covers the scene and drawing pauses.)
  const peekLayout = usePeekLayout()
  const peek = peekLayout && active !== null

  // Arriving from another page with a chapter in mind (the chapter menu on /sandbox, /quiz, ...): the sections
  // exist by the time this effect runs, so scroll straight to it.
  const target = (useLocation().state as { chapter?: ChapterId } | null)?.chapter
  useEffect(() => {
    if (!target) return
    scrollToChapter(target)
    // One-shot: clear it from the history entry, so a reload or Back doesn't jump here again. (Straight to
    // history, not the router: a router update would re-run the scroll-to-top reset in App.)
    history.replaceState({ ...history.state, usr: null }, '')
  }, [target])

  // The pinned black hole follows the chapter on screen. A chapter widget can override part of that
  // (e.g. the light-bending slider), and only the active chapter's override applies.
  const [overrides, setOverrides] = useState<Partial<Record<ChapterId, SceneOverride>>>({})
  const setOverride = useCallback((id: ChapterId, o: SceneOverride | null) => {
    setOverrides((prev) => {
      if (o) return { ...prev, [id]: o }
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])
  const story = useMemo(() => ({ active, setOverride }), [active, setOverride])
  const base = sceneFor(active)
  const over = active ? overrides[active] : undefined
  const scene = {
    orbit: over?.orbit ?? base.orbit,
    gravity: over?.gravity ?? base.gravity,
    doppler: over?.doppler ?? base.doppler,
  }

  return (
    <>
      {/* Phones: the hole sits in the peek strip while reading (see SceneBackdrop). */}
      <SceneBackdrop
        showCallouts={active === null}
        orbit={scene.orbit}
        gravity={scene.gravity}
        doppler={scene.doppler}
        peek={peek}
        quality={quality === 'low' ? 'low' : 'auto'} // High is for the sandbox; the battery saver counts everywhere
        paused={!plate && !peekLayout && active !== null}
      />
      <div className="story-page-bg" aria-hidden="true" />
      <ChapterRail active={active} />

      <section className="story-section hero" aria-labelledby="hero-title">
        <div className="page">
          <p className="hero__preface">{t('hero.kicker')}</p>
          <h1 id="hero-title" className="hero__title">
            {t('hero.title')}
          </h1>
          <p className="hero__lede">{t('hero.lede')}</p>
          <button type="button" className="hero__cta" onClick={() => scrollToChapter(CHAPTERS[0])}>
            {t('hero.cta')}
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                d="M12 5v14m0 0-6-6m6 6 6-6"
                stroke="currentColor"
                strokeWidth="1.8"
                fill="none"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <p className="hero__caption">{t('scene.caption')}</p>
        </div>
      </section>

      <StorySceneContext.Provider value={story}>
        {CHAPTERS.map((id, i) => {
          const Body = CHAPTER_BODIES[id]
          return (
            <section key={id} id={chapterDomId(id)} className="story-section chapter" aria-labelledby={`${id}-title`}>
              <div className="page">
                <p className="chapter__label tabular">{t('chapter.label', { n: i + 1 })}</p>
                <h2 id={`${id}-title`} className="chapter__title" tabIndex={-1}>
                  {t(`chapters.${id}.title`)}
                </h2>
                <p className="chapter__teaser">{t(`chapters.${id}.teaser`)}</p>
                {Body ? <Body /> : <p className="chapter__soon">{t('chapter.comingSoon')}</p>}
              </div>
            </section>
          )
        })}
      </StorySceneContext.Provider>
    </>
  )
}
