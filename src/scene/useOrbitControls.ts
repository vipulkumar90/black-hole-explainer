/**
 * Touch, mouse and keyboard camera controls for the sandbox stage. Built on Pointer Events, no library.
 *
 *   one finger / mouse drag → orbit around the hole
 *   two-finger pinch        → zoom
 *   mouse wheel / trackpad  → zoom (only while over the stage, so the page doesn't scroll)
 *   double-tap / double-click → reset to the default view
 *   keyboard (stage focused): arrows orbit, + / − zoom, 0 or Home resets
 *
 * Returns the *target* orbit. The renderer eases the visible camera toward it, which gives the motion its weight.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { DEFAULT_ORBIT, clampOrbit, orbitFromDrag, zoomBy, type Orbit } from './camera'

const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_PX = 24
const KEY_ROTATE = 0.08 // rad per arrow press
const KEY_ZOOM = 0.88

export function useOrbitControls(stage: RefObject<HTMLElement | null>, initial: Orbit = DEFAULT_ORBIT) {
  const [orbit, setOrbit] = useState<Orbit>(() => clampOrbit(initial))
  const [interacted, setInteracted] = useState(false)
  const reset = useCallback(() => setOrbit({ ...DEFAULT_ORBIT }), [])

  // Pointer bookkeeping lives in refs: it changes on every move and must not trigger renders by itself.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchDist = useRef(0)
  const lastTap = useRef({ t: 0, x: 0, y: 0 })

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const touched = () => setInteracted(true)

    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId)
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.current.size === 2) pinchDist.current = spread(pointers.current)

      // double-tap / double-click detection (one pointer only)
      if (pointers.current.size === 1) {
        const lt = lastTap.current
        if (e.timeStamp - lt.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < DOUBLE_TAP_PX) {
          reset()
          lastTap.current = { t: 0, x: 0, y: 0 }
        } else lastTap.current = { t: e.timeStamp, x: e.clientX, y: e.clientY }
      }
      touched()
    }

    const onMove = (e: PointerEvent) => {
      const prev = pointers.current.get(e.pointerId)
      if (!prev) return
      const next = { x: e.clientX, y: e.clientY }
      pointers.current.set(e.pointerId, next)

      if (pointers.current.size === 1) {
        setOrbit((o) => orbitFromDrag(o, next.x - prev.x, next.y - prev.y))
      } else if (pointers.current.size === 2) {
        const d = spread(pointers.current)
        if (pinchDist.current > 0 && d > 0) {
          const factor = pinchDist.current / d // fingers apart → factor < 1 → closer
          setOrbit((o) => zoomBy(o, factor))
        }
        pinchDist.current = d
      }
    }

    const onUp = (e: PointerEvent) => {
      pointers.current.delete(e.pointerId)
      if (pointers.current.size < 2) pinchDist.current = 0
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault() // zoom the black hole, not the page
      const lines = e.deltaMode === 1 ? 16 : 1 // Firefox reports lines
      setOrbit((o) => zoomBy(o, Math.exp(e.deltaY * lines * 0.0015)))
      touched()
    }

    const onKey = (e: KeyboardEvent) => {
      const step: Record<string, (o: Orbit) => Orbit> = {
        ArrowLeft: (o) => ({ ...o, az: o.az + KEY_ROTATE }),
        ArrowRight: (o) => ({ ...o, az: o.az - KEY_ROTATE }),
        ArrowUp: (o) => ({ ...o, el: o.el + KEY_ROTATE }),
        ArrowDown: (o) => ({ ...o, el: o.el - KEY_ROTATE }),
        '+': (o) => zoomBy(o, KEY_ZOOM),
        '=': (o) => zoomBy(o, KEY_ZOOM),
        '-': (o) => zoomBy(o, 1 / KEY_ZOOM),
        '0': () => ({ ...DEFAULT_ORBIT }),
        Home: () => ({ ...DEFAULT_ORBIT }),
      }
      const f = step[e.key]
      if (!f) return
      e.preventDefault() // arrows would otherwise scroll the page
      setOrbit((o) => clampOrbit(f(o)))
      touched()
    }

    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('wheel', onWheel, { passive: false }) // passive:false is required for preventDefault
    el.addEventListener('keydown', onKey)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('keydown', onKey)
    }
  }, [stage, reset])

  return { orbit, setOrbit, reset, interacted }
}

/** Distance between the first two active pointers (for pinch). */
function spread(ps: Map<number, { x: number; y: number }>): number {
  const [a, b] = [...ps.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}
