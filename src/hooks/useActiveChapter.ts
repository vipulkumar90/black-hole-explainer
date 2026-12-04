/**
 * Which chapter is the reader currently looking at?
 * Watches every chapter <section> with an IntersectionObserver that only counts the middle 10% band
 * of the screen, so exactly one chapter is "active" at a time (null while on the hero).
 */

import { useEffect, useState } from 'react'
import { CHAPTERS, chapterDomId, type ChapterId } from '../content/chapters'

/** `routeKey` re-scans when the page changes (sections mount/unmount with the route). */
export function useActiveChapter(routeKey: string): ChapterId | null {
  const [active, setActive] = useState<ChapterId | null>(null)

  useEffect(() => {
    const els = CHAPTERS.map((id) => document.getElementById(chapterDomId(id))).filter(
      (el): el is HTMLElement => el !== null,
    )
    if (!els.length) return
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(e.target.id.slice(3) as ChapterId)
          else if (e.target === els[0] && e.boundingClientRect.top > 0) setActive(null)
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => {
      io.disconnect()
      setActive(null) // leaving the story page: no chapter is "current" on the next one
    }
  }, [routeKey])

  return active
}
