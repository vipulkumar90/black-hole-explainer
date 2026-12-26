/**
 * Touch, mouse and keyboard camera controls for the sandbox stage. Built on Pointer Events, no library.
 *
 *   one finger / mouse drag → orbit around the hole
 *   two-finger pinch        → zoom
 *   mouse wheel / trackpad  → zoom (only while over the stage, so the page doesn't scroll)
 *   double-tap / double-click → reset to the default view
 *   keyboard (stage focused): arrows orbit, + / − zoom, 0 or Home resets
 *
 * While `look` is given (the "Fall in" dive) the camera is not ours: drag and arrows turn the view instead, zoom does
 * nothing, reset looks ahead again, and the orbit is left as it was.
 *
 * Returns the *target* orbit. The renderer eases the visible camera toward it, which gives the motion its weight.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  DEFAULT_ORBIT,
  capWheelFactor,
  clampOrbit,
  farthest,
  orbitFromDrag,
  wheelZoomFactor,
  zoomBy,
  type Orbit,
} from './camera'

const DOUBLE_TAP_MS = 300 // max gap between two taps
const TAP_MS = 250 // a press longer than this is a hold or a drag, not a tap
const TAP_PX = 10 // a press that moves further than this is a drag, not a tap
const DOUBLE_TAP_PX = 24 // the two taps must land this close together
const KEY_ROTATE = 0.08 // rad per arrow press
const KEY_ZOOM = 0.88
const DRAG_LOOK = 0.005 // rad per dragged pixel while falling

export function useOrbitControls(
  stage: RefObject<HTMLElement | null>,
  initial: Orbit = DEFAULT_ORBIT,
  /** Called whenever the visitor moves the camera by hand. */
  onTouch?: () => void,
  look: { turn: (dYaw: number, dPitch: number) => void; reset: () => void } | null = null,
) {
  const onTouchRef = useRef(onTouch)
  useEffect(() => {
    onTouchRef.current = onTouch
  }, [onTouch])
  const lookRef = useRef(look)
  useEffect(() => {
    lookRef.current = look
  }, [look])
  const [orbit, setOrbit] = useState<Orbit>(() => clampOrbit(initial))
  const [interacted, setInteracted] = useState(false)
  const reset = useCallback(() => setOrbit({ ...DEFAULT_ORBIT }), [])

  // Pointer bookkeeping lives in refs: it changes on every move and must not trigger renders by itself.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchDist = useRef(0)
  const pinched = useRef(false) // after a pinch, ignore the leftover finger until all fingers lift
  const press = useRef({ t: 0, x: 0, y: 0 })
  const lastTap = useRef({ t: 0, x: 0, y: 0 })

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const touched = () => {
      if (lookRef.current) return // looking around during the dive leaves the orbit camera alone
      setInteracted(true)
      onTouchRef.current?.()
    }

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return // left button only
      el.setPointerCapture(e.pointerId)
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.current.size === 1) press.current = { t: e.timeStamp, x: e.clientX, y: e.clientY }
      if (pointers.current.size === 2) {
        pinchDist.current = spread(pointers.current)
        pinched.current = true
      }
      touched()
    }

    const onMove = (e: PointerEvent) => {
      const prev = pointers.current.get(e.pointerId)
      if (!prev) return
      const next = { x: e.clientX, y: e.clientY }
      pointers.current.set(e.pointerId, next)

      if (pointers.current.size === 1) {
        if (pinched.current) return
        const dx = next.x - prev.x
        const dy = next.y - prev.y
        // the picture follows the finger: drag right to look left, drag down to look up
        if (lookRef.current) lookRef.current.turn(-dx * DRAG_LOOK, dy * DRAG_LOOK)
        else setOrbit((o) => orbitFromDrag(o, dx, dy))
      } else if (pointers.current.size === 2 && !lookRef.current) {
        const d = spread(pointers.current)
        if (pinchDist.current > 0 && d > 0) {
          const factor = pinchDist.current / d // fingers apart → factor < 1 → closer
          setOrbit((o) => zoomBy(o, factor))
        }
        pinchDist.current = d
      }
    }

    const onUp = (e: PointerEvent) => {
      if (!pointers.current.delete(e.pointerId)) return
      if (pointers.current.size < 2) pinchDist.current = 0
      if (pointers.current.size > 0) return
      const wasPinch = pinched.current
      pinched.current = false
      if (wasPinch || e.type === 'pointercancel') return

      // Double-tap / double-click: two short, still presses close together. A quick drag is not a tap.
      const p = press.current
      const isTap = e.timeStamp - p.t < TAP_MS && Math.hypot(e.clientX - p.x, e.clientY - p.y) < TAP_PX
      if (!isTap) return
      const lt = lastTap.current
      if (e.timeStamp - lt.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < DOUBLE_TAP_PX) {
        if (lookRef.current) lookRef.current.reset()
        else reset()
        lastTap.current = { t: 0, x: 0, y: 0 }
      } else lastTap.current = { t: e.timeStamp, x: e.clientX, y: e.clientY }
    }

    // Wheel events can arrive many times per frame (free-spin wheels, trackpads). Multiply them up and apply the
    // result once per frame, capped, so a flick is a smooth bounded zoom instead of a jump to the end of the range.
    let wheelFactor = 1
    let wheelFrame = 0
    const flushWheel = () => {
      wheelFrame = 0
      const f = capWheelFactor(wheelFactor)
      wheelFactor = 1
      if (!lookRef.current) setOrbit((o) => zoomBy(o, f)) // the dive may have started since the event
    }
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return // Ctrl+wheel (and trackpad pinch) stays browser zoom
      e.preventDefault() // zoom the black hole, not the page
      if (lookRef.current) return
      wheelFactor *= wheelZoomFactor(e.deltaY, e.deltaMode)
      if (!wheelFrame) wheelFrame = requestAnimationFrame(flushWheel)
      touched()
    }

    const onKey = (e: KeyboardEvent) => {
      // Leave browser shortcuts alone: Ctrl/Cmd +/−/0 (page zoom), Alt+← (back), etc.
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const look = lookRef.current
      if (look) {
        const turns: Record<string, () => void> = {
          ArrowLeft: () => look.turn(-KEY_ROTATE, 0),
          ArrowRight: () => look.turn(KEY_ROTATE, 0),
          ArrowUp: () => look.turn(0, KEY_ROTATE),
          ArrowDown: () => look.turn(0, -KEY_ROTATE),
          '0': look.reset,
          Home: look.reset,
        }
        const turn = turns[e.key]
        if (!turn) return
        e.preventDefault()
        turn()
        return
      }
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
      setOrbit((o) => clampOrbit(f(o), farthest(o)))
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
      cancelAnimationFrame(wheelFrame)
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
