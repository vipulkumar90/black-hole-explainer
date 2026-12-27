/**
 * The scene layer: the live black hole canvas, plus diagram callouts on the hero.
 *
 * How it works:
 *  1. On mount, BlackHoleRenderer tries to start WebGL2. If it can't, we show a CSS drawing instead.
 *  2. A ResizeObserver recomputes the camera framing (computeView) whenever the size changes,
 *     and passes it to both the shader and the SVG callouts, so labels point at the right spot.
 *  3. Rendering pauses when the scene is off screen or the browser tab is hidden (saves battery).
 * Used by StoryPage (fixed, full screen) and SandboxPage (inside the stage).
 */

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { BlackHoleRenderer, type StarEnd, type StarListener } from '../scene/BlackHoleRenderer'
import { DEFAULT_ORBIT, type Orbit } from '../scene/camera'
import type { FallInfo } from '../scene/fall/fallShow'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { PLATE_BREAKPOINT, computeView, project, type SceneVariant, type View } from '../scene/view'

/** What a parent can ask the scene to do (sandbox: the "Feed it a star" and "Fall in" shows). */
export type SceneHandle = {
  feedStar: () => void
  stopStar: () => void
  /** "Fall in": start (under reduced motion: the next still picture) and stop. */
  startFall: () => void
  stopFall: () => void
  /** While falling: turn the view by this much [rad, + = right and up], or look ahead again. */
  turnLook: (dYaw: number, dPitch: number) => void
  resetLook: () => void
  /** True: the camera glides slowly to its next target (the star show's own move). False: it answers at once. */
  setGlide: (on: boolean) => void
  /** A PNG of the current view at an exact size (null if it could not be made). */
  snapshot: (width: number, height: number) => Promise<Blob | null>
  /** Picture quality: 'auto' adapts to the device, 'high' is sharper and redraws detail when still, 'low' saves battery. */
  setQuality: (q: 'low' | 'auto' | 'high') => void
  /** Look: 0 = real (Doppler brightness), 1 = cinematic (film-style even glow). */
  setCinema: (v: number) => void
}

/** Renderer methods added by the picture-quality work; optional so an older renderer still runs. */
type QualityApi = {
  setQuality?: (q: 'low' | 'auto' | 'high') => void
  setCinema?: (v: number) => void
}

type FallListener = (info: FallInfo | null, end?: StarEnd) => void
import './SceneBackdrop.css'

/** Below this the labels would collide with the screen edge; the caption carries the explanation instead. */
const CALLOUT_MIN_WIDTH = 1200

/** Diagram callouts: image-plane anchor (r_s units) and which side the label sits on. */
const CALLOUTS = [
  { key: 'farSide', at: [0, 4.1], label: [-6, 7.5] },
  { key: 'ring', at: [1.85, 1.85], label: [5.5, 6.4] },
  { key: 'approaching', at: [-8.5, -0.4], label: [-7.5, -6.6] },
  { key: 'receding', at: [8.5, -0.4], label: [7.5, -6.6] },
] as const

/**
 * Pinned, always-dark scene layer: the live black hole (WebGL2) with a CSS fallback.
 * The universe doesn't have a light mode.
 */
type Props = {
  variant?: SceneVariant
  showCallouts?: boolean
  /** Sandbox only: where the camera should be (the renderer eases toward it). Defaults to the story view. */
  orbit?: Orbit
  /** Sandbox only: 0 = light travels straight, 1 = real bending. */
  gravity?: number
  /** Sandbox/story widgets: 0 = no Doppler beaming, 1 = real. */
  doppler?: number
  /** Hold the render loop (e.g. while the page text fully covers the scene on a phone). */
  paused?: boolean
  /** Story on a phone, reading a chapter: shrink to a strip under the top bar that stays above the scrolling text. */
  peek?: boolean
  /** Filled with the scene's controls once it is running (null again when it is torn down). */
  handleRef?: RefObject<SceneHandle | null>
  /** Sandbox: told the star show's phase while it runs, and null (and how it ended) when it is over. */
  onStarPhase?: StarListener
  /** Sandbox: told about the dive while it runs, and null (and how it ended) when it is over. */
  onFall?: FallListener
  /** Told whether the live WebGL picture is running (false: the static drawing is shown instead). */
  onWebgl?: (ok: boolean) => void
  /** Sandbox: picture quality and look (story keeps the defaults). */
  quality?: 'low' | 'auto' | 'high'
  cinema?: number
}

export function SceneBackdrop({
  variant = 'story',
  showCallouts = false,
  orbit = DEFAULT_ORBIT,
  gravity = 1,
  doppler = 1,
  paused = false,
  peek = false,
  handleRef,
  onStarPhase,
  onFall,
  onWebgl,
  quality = 'auto',
  cinema = 0,
}: Props) {
  const { t } = useTranslation()
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<BlackHoleRenderer | null>(null)
  // latest props, read once when the renderer is (re)created
  const orbitRef = useRef(orbit)
  const gravityRef = useRef(gravity)
  const dopplerRef = useRef(doppler)
  const pausedRef = useRef(paused)
  const peekRef = useRef(peek)
  const starPhaseRef = useRef(onStarPhase) // latest callback, so the renderer is not re-created when it changes
  useEffect(() => {
    starPhaseRef.current = onStarPhase
  }, [onStarPhase])
  const fallRef = useRef(onFall)
  useEffect(() => {
    fallRef.current = onFall
  }, [onFall])
  const [shifted, setShifted] = useState(false) // true after the first peek change: from then on, fade between layouts
  const syncRef = useRef<() => void>(() => {})
  const measureRef = useRef<() => void>(() => {}) // re-frames the hole for the element's current size and layout
  const [view, setView] = useState<View | null>(null)
  const [webgl, setWebgl] = useState(true)
  const webglRef = useRef(onWebgl)
  useEffect(() => {
    webglRef.current = onWebgl
    onWebgl?.(webgl)
  }, [onWebgl, webgl])
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)') // re-creates the renderer if it changes

  // Pass camera / gravity changes straight to the renderer (no re-creation, no per-frame React work).
  // (Declared before the setup effect below, so on mount the refs hold the first values when it runs.)
  useEffect(() => {
    orbitRef.current = orbit
    rendererRef.current?.setOrbit(orbit)
  }, [orbit])
  useEffect(() => {
    gravityRef.current = gravity
    rendererRef.current?.setGravity(gravity)
  }, [gravity])
  const qualityRef = useRef(quality)
  const cinemaRef = useRef(cinema)
  useEffect(() => {
    qualityRef.current = quality
    ;(rendererRef.current as QualityApi | null)?.setQuality?.(quality)
  }, [quality])
  useEffect(() => {
    cinemaRef.current = cinema
    ;(rendererRef.current as QualityApi | null)?.setCinema?.(cinema)
  }, [cinema])
  useEffect(() => {
    dopplerRef.current = doppler
    rendererRef.current?.setDoppler(doppler)
  }, [doppler])

  useEffect(() => {
    pausedRef.current = paused
    syncRef.current()
  }, [paused])
  // The peek flag changes the element's size AND how the hole is framed. A ResizeObserver callback can run before
  // this effect, so on its own it could frame the new size with the old layout and nothing would correct it: re-measure
  // here, after the DOM has the new class and before the browser paints.
  useLayoutEffect(() => {
    if (peekRef.current !== peek) setShifted(true)
    peekRef.current = peek
    measureRef.current()
  }, [peek])

  useEffect(() => {
    const el = wrap.current
    const cv = canvas.current
    if (!el || !cv) return
    const renderer = BlackHoleRenderer.create(cv, {
      reducedMotion,
      coarsePointer: matchMedia('(pointer: coarse)').matches,
      onFail: () => {
        setWebgl(false)
        starPhaseRef.current?.(null, 'stopped') // nothing is drawn any more, so no show is running
        fallRef.current?.(null, 'stopped')
      },
    })
    if (!renderer) {
      setWebgl(false)
      return
    }
    renderer.setOrbit(orbitRef.current, true)
    renderer.setGravity(gravityRef.current, true)
    renderer.setDoppler(dopplerRef.current, true)
    rendererRef.current = renderer
    ;(renderer as QualityApi).setQuality?.(qualityRef.current)
    ;(renderer as QualityApi).setCinema?.(cinemaRef.current)
    if (starPhaseRef.current) renderer.setStarListener((p, end) => starPhaseRef.current?.(p, end))
    if (fallRef.current) renderer.setFallListener((info, end) => fallRef.current?.(info, end))
    if (handleRef)
      handleRef.current = {
        feedStar: () => renderer.feedStar(),
        stopStar: () => renderer.stopStar(),
        startFall: () => renderer.startFall(),
        stopFall: () => renderer.stopFall(),
        turnLook: (yaw, pitch) => renderer.turnLook(yaw, pitch),
        resetLook: () => renderer.resetLook(),
        setGlide: (on) => renderer.setGlide(on),
        snapshot: (w, h) => renderer.snapshot(w, h),
        setQuality: (q) => (renderer as QualityApi).setQuality?.(q),
        setCinema: (v) => (renderer as QualityApi).setCinema?.(v),
      }

    const measure = () => {
      const width = el.clientWidth
      const height = el.clientHeight
      if (!width || !height) return
      const v = computeView(
        width,
        height,
        variant,
        variant === 'story' ? matchMedia(`(min-width: ${PLATE_BREAKPOINT}px)`).matches : undefined,
        peekRef.current ? (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0) : undefined,
      )
      renderer.setView(v, width, height)
      setView(v)
    }
    measureRef.current = measure
    const ro = new ResizeObserver(measure)
    ro.observe(el)

    // Pause when off screen or the tab is hidden: a ray-marcher is not free.
    let onScreen = true
    const sync = () =>
      onScreen && !pausedRef.current && document.visibilityState === 'visible' ? renderer.play() : renderer.pause()
    syncRef.current = sync
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting
      sync()
    })
    io.observe(el)
    document.addEventListener('visibilitychange', sync)
    sync()

    return () => {
      ro.disconnect()
      io.disconnect()
      document.removeEventListener('visibilitychange', sync)
      rendererRef.current = null
      if (handleRef) handleRef.current = null
      starPhaseRef.current?.(null, 'stopped') // the effect dies with the renderer (e.g. reduced motion was toggled mid-run)
      fallRef.current?.(null, 'stopped')
      syncRef.current = () => {}
      measureRef.current = () => {}
      renderer.dispose()
    }
  }, [variant, reducedMotion, handleRef])

  const callouts = showCallouts && view && webgl && innerWidth >= CALLOUT_MIN_WIDTH

  return (
    <div
      ref={wrap}
      className={`scene scene--${variant} ${peek ? 'scene--peek' : ''} ${shifted ? 'scene--shift' : ''}`}
      data-peek={peek}
    >
      <canvas ref={canvas} className="scene__canvas" role="img" aria-label={t('scene.alt')} hidden={!webgl} />
      {!webgl && <FallbackHole />}

      {callouts && (
        <svg className="scene__callouts" aria-hidden="true">
          {CALLOUTS.map((c) => {
            const a = project(view, c.at[0], c.at[1])
            const l = project(view, c.label[0], c.label[1])
            const left = l.x < a.x
            return (
              <g key={c.key}>
                <circle cx={a.x} cy={a.y} r="2.5" />
                <polyline points={`${a.x},${a.y} ${l.x},${l.y} ${l.x + (left ? -18 : 18)},${l.y}`} />
                <foreignObject x={left ? l.x - 18 - 156 : l.x + 18 + 6} y={l.y - 14} width="150" height="64">
                  <p className={`scene__callout ${left ? 'is-left' : ''}`}>{t(`scene.callouts.${c.key}`)}</p>
                </foreignObject>
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

/** Static stand-in when WebGL2 is unavailable. */
function FallbackHole() {
  const { t } = useTranslation()
  return (
    <div className="scene__fallback" role="img" aria-label={t('scene.alt')}>
      <div className="scene__fallback-halo" />
      <div className="scene__fallback-shadow" />
      <div className="scene__fallback-disk" />
    </div>
  )
}
