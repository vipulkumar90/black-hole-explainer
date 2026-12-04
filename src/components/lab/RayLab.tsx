/**
 * The light-ray lab: a top-down view of a black hole where you aim a ray of light and fire a whole beam.
 *  - Drag up or down on the picture, or use the slider (keyboard and screen-reader friendly), to choose how far off
 *    centre the ray is aimed.
 *  - "Fire a beam" sends a fan of parallel rays past the hole so you can see all the outcomes at once.
 *  - A line of text always says in words what happens to the aimed ray (it is an aria-live region).
 * The paths come from physics/rays.ts; the wording and the challenge checks from rayLabModel.ts; the drawing from
 * rayLabDraw.ts. The canvas is decorative for assistive tech (the text and controls carry the same information).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Slider } from '../widgets/Slider'
import { useDevicePixelRatio } from '../../hooks/useDevicePixelRatio'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { traceRay, type RayResult } from '../../physics/rays'
import { MAX_AIM, atShadowEdge, beamImpacts, summarise } from './rayLabModel'
import { drawRayLab, scaleFor } from './rayLabDraw'
import './RayLab.css'

type Props = {
  /** Called whenever the aim changes (and once at the start), so the page can check the challenges. */
  onAim?: (b: number, result: RayResult) => void
}

const START_AIM = 5
const FIRE_MS = 1100 // how long the beam takes to draw across the picture

export function RayLab({ onAim }: Props) {
  const { t, i18n } = useTranslation()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const dpr = useDevicePixelRatio()
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragging = useRef(false)
  const progress = useRef(1) // 0..1, how much of each path is drawn (animated when the beam is fired)
  const raf = useRef(0)
  const [b, setB] = useState(START_AIM)
  const [beam, setBeam] = useState(false)
  const [size, setSize] = useState({ w: 0, h: 0 })

  const num = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 }),
    [i18n.resolvedLanguage],
  )
  const one = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 }),
    [i18n.resolvedLanguage],
  )
  const aimed = useMemo(() => traceRay(b), [b])
  const beamRays = useMemo(() => beamImpacts().map((x) => traceRay(x)), [])

  // Aims are rounded to the slider's step (0.05), so dragging and the slider agree on the values.
  const aim = useCallback((next: number) => {
    setB(Math.round(Math.min(MAX_AIM, Math.max(-MAX_AIM, next)) * 20) / 20)
  }, [])
  // Tell the page about every aim (including the starting one), reusing the trace we already made for drawing.
  useEffect(() => onAim?.(b, aimed), [onAim, b, aimed])

  // Redraw: whenever the size, the aim or the beam changes.
  const draw = useCallback(() => {
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx || !size.w) return
    const scale = Math.min(dpr, 2)
    if (cv.width !== Math.round(size.w * scale) || cv.height !== Math.round(size.h * scale)) {
      cv.width = Math.round(size.w * scale)
      cv.height = Math.round(size.h * scale)
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    const rays = [...(beam ? beamRays.map((result) => ({ result })) : []), { result: aimed, highlight: true }]
    drawRayLab(ctx, size.w, size.h, { rays, aim: b, progress: progress.current })
  }, [size, dpr, aimed, b, beam, beamRays])
  useEffect(draw, [draw])
  // The beam animation runs from requestAnimationFrame callbacks that outlive a render: they must always call the
  // latest draw (with the current beam, aim and size), not the one that was current when the button was pressed.
  const drawRef = useRef(draw)
  useEffect(() => {
    drawRef.current = draw
  }, [draw])

  // Size follows the container: full width, a height that keeps the picture roomy on phones.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth
      setSize({ w, h: Math.round(Math.min(480, Math.max(260, w * 0.85))) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // Fire the beam: draw it across over FIRE_MS (at once under reduced motion).
  const toggleBeam = () => {
    cancelAnimationFrame(raf.current)
    if (beam) {
      setBeam(false)
      progress.current = 1
      return
    }
    setBeam(true)
    if (reduced) {
      progress.current = 1
      return
    }
    const t0 = performance.now()
    progress.current = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / FIRE_MS)
      progress.current = 1 - (1 - p) * (1 - p) // ease out
      drawRef.current()
      if (p < 1) raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }

  // Drag: the pointer's height sets the aim.
  const fromPointer = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    aim(-(e.clientY - r.top - r.height / 2) / scaleFor(r.width))
  }

  // The sentence about the aimed ray.
  const s = summarise(aimed)
  const deg = s.kind === 'swallowed' ? '' : s.degrees < 10 ? one.format(s.degrees) : String(Math.round(s.degrees))
  const outcome =
    s.kind === 'swallowed'
      ? t('lab.rays.outcome.swallowed')
      : s.kind === 'escaped'
        ? t('lab.rays.outcome.escaped', { deg })
        : t('lab.rays.outcome.looped', { deg, turns: one.format(s.turns) })

  return (
    <div className="raylab">
      <div ref={wrap} className="raylab__stage">
        <canvas
          ref={canvas}
          className="raylab__canvas"
          style={{ width: size.w, height: size.h }}
          aria-hidden="true"
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            fromPointer(e)
          }}
          onPointerMove={(e) => dragging.current && fromPointer(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onLostPointerCapture={() => (dragging.current = false)}
        />
        <p className="raylab__hint">{t('lab.rays.hint')}</p>
      </div>

      <ul className="raylab__legend" aria-label={t('lab.rays.legendLabel')}>
        <li data-kind="escaped">{t('lab.rays.legend.escaped')}</li>
        <li data-kind="looped">{t('lab.rays.legend.looped')}</li>
        <li data-kind="swallowed">{t('lab.rays.legend.swallowed')}</li>
        <li data-kind="guide">{t('lab.rays.legend.guide')}</li>
      </ul>

      <Slider
        id="raylab-aim"
        label={t('lab.rays.aim')}
        value={b}
        min={-MAX_AIM}
        max={MAX_AIM}
        step={0.05}
        onChange={aim}
        valueText={t('lab.rays.aimValue', { n: num.format(b) })}
        describedBy="raylab-outcome"
      />
      <p id="raylab-outcome" className="raylab__outcome" aria-live="polite">
        {outcome}
        {atShadowEdge(b) && aimed.outcome !== 'swallowed' && ` ${t('lab.rays.outcome.edge')}`}
      </p>

      <div className="raylab__actions">
        <button type="button" className="btn" onClick={toggleBeam} aria-pressed={beam}>
          {t(beam ? 'lab.rays.clear' : 'lab.rays.fire')}
        </button>
      </div>
      <p className="raylab__caption">{t('lab.rays.caption')}</p>
    </div>
  )
}
