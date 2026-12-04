/**
 * Shows a chapter's black hole state to the reader, wherever the layout lets them see it.
 *  - Wide screens (the "plate and page" layout): the pinned black hole beside the text is visible, so this
 *    just tells StoryPage to steer it, and renders nothing itself.
 *  - Phones and tablets in portrait: the text column covers the pinned scene, so this renders its own small
 *    window with the same state. (Only one of the two is drawing at a time: StoryPage pauses the pinned one.)
 * Pass a stable (memoised) `orbit` so the renderer isn't re-targeted on every render.
 */

import { useEffect, useRef, useState } from 'react'
import { SceneBackdrop } from '../SceneBackdrop'
import type { ChapterId } from '../../content/chapters'
import { useStoryScene } from '../../content/storyScene'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import type { Orbit } from '../../scene/camera'
import { PLATE_BREAKPOINT } from '../../scene/view'
import './widgets.css'

type Props = { chapter: ChapterId; orbit?: Orbit; gravity?: number; doppler?: number }

export function ScenePanel({ chapter, orbit, gravity, doppler }: Props) {
  const plate = useMediaQuery(`(min-width: ${PLATE_BREAKPOINT}px)`)
  const { setOverride } = useStoryScene()
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    if (!plate) return
    setOverride(chapter, { orbit, gravity, doppler })
    return () => setOverride(chapter, null)
  }, [plate, chapter, orbit, gravity, doppler, setOverride])

  // Each window owns a WebGL context. Create it only while the window is within a screen or so of the viewport, and
  // release it when the reader has scrolled well past: phones keep only a few contexts alive.
  useEffect(() => {
    const el = box.current
    if (plate || !el) return
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), {
      rootMargin: '600px 0px', // about a screen either side
    })
    io.observe(el)
    return () => io.disconnect()
  }, [plate])

  if (plate) return null
  return (
    <div ref={box} className="scene-window">
      {near && <SceneBackdrop variant="sandbox" orbit={orbit} gravity={gravity} doppler={doppler} />}
    </div>
  )
}
