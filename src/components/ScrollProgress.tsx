/**
 * Thin orange bar under the top bar showing how far down the story you are.
 */

import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

/** Thin bar under the top bar. Writes a CSS transform directly: no React re-render per scroll event. */
export function ScrollProgress() {
  const { t } = useTranslation()
  const bar = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const max = document.documentElement.scrollHeight - innerHeight
      const p = max > 0 ? Math.min(1, scrollY / max) : 0
      if (bar.current) {
        bar.current.style.transform = `scaleX(${p})`
        bar.current.parentElement?.setAttribute('aria-valuenow', String(Math.round(p * 100)))
      }
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', onScroll)
      removeEventListener('resize', onScroll)
    }
  }, [])

  return (
    <div
      className="scroll-progress"
      role="progressbar"
      aria-label={t('nav.progress')}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div ref={bar} className="scroll-progress__bar" />
    </div>
  )
}
