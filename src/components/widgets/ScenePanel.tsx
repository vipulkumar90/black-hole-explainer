/**
 * Shows a chapter's black hole state to the reader, wherever the layout lets them see it.
 *  - Wide screens (the "plate and page" layout): the pinned black hole beside the text is visible, so this
 *    just tells StoryPage to steer it, and renders nothing itself.
 *  - Phones and tablets in portrait: the pinned scene is a strip above the text (the "peek"), so likewise: this
 *    steers it, and the reader sees the change in the strip while dragging the control just below.
 *  - Short landscape phones: no room for a strip and the text covers the pinned scene, so this renders its own small
 *    window with the same state. (Only one of the two is drawing at a time: StoryPage pauses the pinned one.)
 * Pass a stable (memoised) `orbit` so the renderer isn't re-targeted on every render.
 */

import { useEffect, useRef, useState } from 'react'
import { SceneBackdrop } from '../SceneBackdrop'
import type { ChapterId } from '../../content/chapters'
import { useStoryScene } from '../../content/storyScene'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import type { Orbit } from '../../scene/camera'
import { usePeekLayout } from '../../hooks/usePeekLayout'
import { PLATE_BREAKPOINT } from '../../scene/view'
import './widgets.css'

type Props = { chapter: ChapterId; orbit?: Orbit; gravity?: number; doppler?: number }

export function ScenePanel({ chapter, orbit, gravity, doppler }: Props) {
  const plate = useMediaQuery(`(min-width: ${PLATE_BREAKPOINT}px)`)
  const peek = usePeekLayout()
  const steer = plate || peek // the pinned scene is visible: steer it instead of drawing a window
  const { setOverride } = useStoryScene()
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    if (!steer) return
    setOverride(chapter, { orbit, gravity, doppler })
    return () => setOverride(chapter, null)
  }, [steer, chapter, orbit, gravity, doppler, setOverride])

  // Each window owns a WebGL context. Create it only while the window is within a screen or so of the viewport, and
  // release it when the reader has scrolled well past: phones keep only a few contexts alive.
  useEffect(() => {
    const el = box.current
    if (steer || !el) return
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), {
      rootMargin: '600px 0px', // about a screen either side
    })
    io.observe(el)
    return () => io.disconnect()
  }, [steer])

  if (steer) return null
  return (
    <div ref={box} className="scene-window">
      {near && <SceneBackdrop variant="sandbox" orbit={orbit} gravity={gravity} doppler={doppler} />}
    </div>
  )
}
