/**
 * The Einstein-ring toy: a distant galaxy behind a heavy lens (a black hole or galaxy cluster). Drag the galaxy
 * (or use the two sliders) and watch its image stretch into arcs and, when it is exactly behind the lens, a ring.
 * The picture is made on the CPU from a low-resolution grid (see ringLabModel.ts) and scaled up by the browser; it is
 * decorative for assistive tech, while a line of text and the sliders say the same thing.
 * The scale readout uses a 10^11 to 10^13 solar-mass lens at 1 Gpc with the galaxy at 2 Gpc (flat-space distances).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Slider } from '../widgets/Slider'
import { M_SUN, PARSEC } from '../../physics/constants'
import { einsteinRadius, magnification, toArcseconds } from '../../physics/lensing'
import { MAX_OFFSET, VIEW_X, renderRing, ringState } from './ringLabModel'
import './RingLab.css'

const W = 240 // picture grid (pixels), 4:3
const H = 180
const LENS_DISTANCE = 1e9 * PARSEC
const SOURCE_DISTANCE = 2e9 * PARSEC

const round = (v: number) => Math.round(Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, v)) * 20) / 20

export function RingLab() {
  const { t, i18n } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const dragging = useRef(false)
  const [pos, setPos] = useState({ x: 0.6, y: 0.25 }) // galaxy offset from the lens, in Einstein radii
  const [logMass, setLogMass] = useState(11.5) // log10 of the lens mass in solar masses

  const num = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 }),
    [i18n.resolvedLanguage],
  )
  const offset = Math.hypot(pos.x, pos.y)
  const state = ringState(offset)
  const thetaE = toArcseconds(einsteinRadius(10 ** logMass * M_SUN, LENS_DISTANCE, SOURCE_DISTANCE))
  const mag = magnification(offset)

  // Redraw whenever the galaxy moves.
  useEffect(() => {
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    const img = ctx.createImageData(W, H)
    renderRing(img.data, W, H, pos.x, pos.y)
    ctx.putImageData(img, 0, 0)
    // Overlays: the lens (a dark dot) and a faint cross where the galaxy really is.
    const px = (v: number) => W / 2 + (v / (2 * VIEW_X)) * W
    const py = (v: number) => H / 2 - (v / (2 * VIEW_X)) * W
    ctx.fillStyle = '#000'
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = 'rgb(233 230 223 / 0.55)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(px(pos.x) - 4, py(pos.y))
    ctx.lineTo(px(pos.x) + 4, py(pos.y))
    ctx.moveTo(px(pos.x), py(pos.y) - 4)
    ctx.lineTo(px(pos.x), py(pos.y) + 4)
    ctx.stroke()
  }, [pos])

  const dragTo = useCallback((e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width - 0.5) * 2 * VIEW_X
    const y = -((e.clientY - r.top) / r.height - 0.5) * 2 * VIEW_X * (H / W)
    setPos({ x: round(x), y: round(y) })
  }, [])

  return (
    <div className="ringlab">
      <div className="ringlab__stage">
        <canvas
          ref={canvas}
          width={W}
          height={H}
          className="ringlab__canvas"
          aria-hidden="true"
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            dragTo(e)
          }}
          onPointerMove={(e) => dragging.current && dragTo(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onLostPointerCapture={() => (dragging.current = false)}
        />
        <p className="ringlab__hint">{t('lab.ring.hint')}</p>
      </div>

      <p className="ringlab__outcome" aria-live="polite">
        {t(`lab.ring.state.${state}`)}
      </p>

      <Slider
        id="ring-x"
        label={t('lab.ring.x')}
        value={pos.x}
        min={-MAX_OFFSET}
        max={MAX_OFFSET}
        step={0.05}
        onChange={(x) => setPos((p) => ({ ...p, x }))}
        valueText={num.format(pos.x)}
      />
      <Slider
        id="ring-y"
        label={t('lab.ring.y')}
        value={pos.y}
        min={-MAX_OFFSET}
        max={MAX_OFFSET}
        step={0.05}
        onChange={(y) => setPos((p) => ({ ...p, y }))}
        valueText={num.format(pos.y)}
      />
      <Slider
        id="ring-mass"
        label={t('lab.ring.mass')}
        value={logMass}
        min={10}
        max={13}
        step={0.1}
        onChange={setLogMass}
        valueText={t('lab.ring.massValue', { n: num.format(logMass) })}
      />
      <dl className="readouts">
        <div>
          <dt>{t('lab.ring.einstein')}</dt>
          <dd className="tabular">{t('lab.ring.arcsec', { n: num.format(thetaE) })}</dd>
        </div>
        <div>
          <dt>{t('lab.ring.brightening')}</dt>
          <dd className="tabular">
            {Number.isFinite(mag) ? t('lab.ring.times', { n: num.format(mag) }) : t('lab.ring.huge')}
          </dd>
        </div>
      </dl>
    </div>
  )
}
