/**
 * "Spin and the shadow": slide a black hole's spin from 0 to 0.998 and watch its shadow (seen from the side, in the disk's
 * plane) shift and flatten. The outline is the exact analytic one from physics/kerr.ts, not a simulation. The dashed
 * circle is the shadow of the same black hole without spin, for comparison. The canvas is decorative; readouts and a
 * sentence carry the same information in text.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Slider } from '../widgets/Slider'
import { useDevicePixelRatio } from '../../hooks/useDevicePixelRatio'
import { MAX_SPIN, horizonRadius, isco, shadowExtent, shadowOutline } from '../../physics/kerr'
import './SpinLab.css'

const W = 360 // logical canvas size (CSS pixels at width 100%; scaled with the real width below)
const H = 270
const SPAN = 9 // the picture shows -SPAN..SPAN gravitational radii horizontally

export function SpinLab() {
  const { t, i18n } = useTranslation()
  const dpr = useDevicePixelRatio()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [a, setA] = useState(0.9)
  const num = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 }),
    [i18n.resolvedLanguage],
  )
  const ext = shadowExtent(a)
  const shift = (ext.left + ext.right) / 2 // how far the shadow's middle has moved sideways (gravitational radii)

  useEffect(() => {
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    const scale = Math.min(dpr, 2) * 2 // draw at up to 2x for sharp edges when the canvas is shown wider than W
    cv.width = W * scale
    cv.height = H * scale
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    const k = W / (2 * SPAN)
    const X = (v: number) => W / 2 + v * k
    const Y = (v: number) => H / 2 - v * k
    ctx.fillStyle = '#07080c'
    ctx.fillRect(0, 0, W, H)
    // the no-spin shadow, dashed
    ctx.strokeStyle = 'rgb(233 230 223 / 0.35)'
    ctx.setLineDash([4, 4])
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(X(0), Y(0), 3 * Math.sqrt(3) * k, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    // the spinning shadow: black inside, a glowing photon-ring edge
    const pts = shadowOutline(a, 160)
    ctx.beginPath()
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
    ctx.closePath()
    ctx.fillStyle = '#000'
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = 'rgb(255 122 47 / 0.25)'
    ctx.stroke()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#ffb072'
    ctx.stroke()
    // the horizon, to scale, and the centre
    ctx.beginPath()
    ctx.arc(X(0), Y(0), horizonRadius(a) * k, 0, Math.PI * 2)
    ctx.strokeStyle = '#e9e6df'
    ctx.lineWidth = 1.2
    ctx.stroke()
  }, [a, dpr])

  return (
    <div className="spinlab">
      <div className="spinlab__stage">
        <canvas ref={canvas} className="spinlab__canvas" aria-hidden="true" />
      </div>
      <p className="spinlab__legend">{t('lab.spin.legend')}</p>
      <Slider
        id="spin-a"
        label={t('lab.spin.spin')}
        value={a}
        min={0}
        max={MAX_SPIN}
        step={0.002}
        onChange={setA}
        valueText={a.toFixed(3)}
      />
      <p className="spinlab__sentence" aria-live="polite">
        {a < 0.02
          ? t('lab.spin.none')
          : t(shift > 0.3 ? 'lab.spin.shifted' : 'lab.spin.slight', { n: num.format(shift) })}
      </p>
      <dl className="readouts">
        <div>
          <dt>{t('lab.spin.horizon')}</dt>
          <dd className="tabular">{t('lab.spin.rs', { n: num.format(horizonRadius(a) / 2) })}</dd>
        </div>
        <div>
          <dt>{t('lab.spin.width')}</dt>
          <dd className="tabular">{t('lab.spin.rs', { n: num.format(ext.width / 2) })}</dd>
        </div>
        <div>
          <dt>{t('lab.spin.isco')}</dt>
          <dd className="tabular">{t('lab.spin.rs', { n: num.format(isco(a) / 2) })}</dd>
        </div>
      </dl>
    </div>
  )
}
