/**
 * The current device pixel ratio, updated when it changes without the page being resized (browser zoom, or dragging the
 * window to a monitor with a different density). Canvases use it to keep their backing store sharp.
 */

import { useEffect, useState } from 'react'

export function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => devicePixelRatio || 1)
  useEffect(() => {
    // A resolution media query matches only the current ratio: when it stops matching, the ratio has changed.
    const mq = matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    const onChange = () => setDpr(devicePixelRatio || 1)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [dpr])
  return dpr
}
