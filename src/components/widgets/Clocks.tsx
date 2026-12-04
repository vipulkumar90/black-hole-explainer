/**
 * Two clocks side by side. The left one ticks at normal speed; the right one runs at `rate` times that speed.
 * Each hand's angle is advanced by a requestAnimationFrame loop that writes straight to the SVG (no React
 * re-render per frame) and stops when the clocks are off screen. With reduced motion the hands stay still:
 * the readouts next to the clocks carry the same information. The clocks are decorative (aria-hidden).
 */

import { useEffect, useRef } from 'react'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import './widgets.css'

const FAR_SPEED = 90 // degrees per second: a full turn every 4 s

export function Clocks({ rate, farLabel, nearLabel }: { rate: number; farLabel: string; nearLabel: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const farHand = useRef<SVGLineElement>(null)
  const nearHand = useRef<SVGLineElement>(null)
  const rateRef = useRef(rate)
  const still = useMediaQuery('(prefers-reduced-motion: reduce)')

  useEffect(() => {
    rateRef.current = rate
  }, [rate])

  useEffect(() => {
    const el = wrap.current
    if (!el || still) return
    let raf = 0
    let last = 0
    let visible = false
    let a = 0
    let b = 0
    const tick = (now: number) => {
      if (!visible) {
        raf = 0
        last = 0
        return
      }
      raf = requestAnimationFrame(tick)
      const dt = last ? Math.min((now - last) / 1000, 0.1) : 0
      last = now
      a = (a + dt * FAR_SPEED) % 360
      b = (b + dt * FAR_SPEED * rateRef.current) % 360
      farHand.current?.setAttribute('transform', `rotate(${a} 50 50)`)
      nearHand.current?.setAttribute('transform', `rotate(${b} 50 50)`)
    }
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible && !raf) raf = requestAnimationFrame(tick)
    })
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [still])

  // Reduced motion: no ticking, but a still snapshot of the same story. After the far clock's hand has turned a
  // quarter, the near clock's hand has turned only `rate` of that, so the gap between them shows the slowdown.
  useEffect(() => {
    if (!still) return
    farHand.current?.setAttribute('transform', 'rotate(90 50 50)')
    nearHand.current?.setAttribute('transform', `rotate(${90 * rate} 50 50)`)
  }, [still, rate])

  return (
    <div ref={wrap} className="clocks" aria-hidden="true">
      {[
        { label: farLabel, hand: farHand, cls: '' },
        { label: nearLabel, hand: nearHand, cls: 'clock__hand--near' },
      ].map((c) => (
        <figure key={c.label} className="clock">
          <svg viewBox="0 0 100 100" className="clock__face">
            <circle cx="50" cy="50" r="46" className="clock__rim" />
            {Array.from({ length: 12 }, (_, i) => (
              <line
                key={i}
                x1="50"
                y1="8"
                x2="50"
                y2={i % 3 === 0 ? 15 : 12}
                transform={`rotate(${i * 30} 50 50)`}
                className="clock__tick"
              />
            ))}
            <line ref={c.hand} x1="50" y1="50" x2="50" y2="14" className={`clock__hand ${c.cls}`} />
            <circle cx="50" cy="50" r="2.5" className="clock__pin" />
          </svg>
          <figcaption>{c.label}</figcaption>
        </figure>
      ))}
    </div>
  )
}
