/**
 * Drawing for the merger lab: the top part is a simplified picture of two black holes spiralling in (their
 * separation follows f^(-2/3) and their orbit turns by half the wave's phase), the bottom part the waveform so far.
 * Pure canvas code, no state. A sketch to explain the idea, not a simulation.
 */

import { RING_DECAY, type Signal } from '../../physics/inspiral'

export type Stage = 'inspiral' | 'plunge' | 'merger' | 'ring'

/** Which part of the story a time (seconds relative to the merger) belongs to. */
export function stageAt(rel: number): Stage {
  if (rel < -0.03) return 'inspiral'
  if (rel < -0.004) return 'plunge'
  if (rel < 0.004) return 'merger'
  return 'ring'
}

const M1 = 36
const M2 = 29

export function drawMerger(ctx: CanvasRenderingContext2D, w: number, h: number, sig: Signal, index: number): void {
  ctx.fillStyle = '#07080c'
  ctx.fillRect(0, 0, w, h)
  const split = h * 0.58
  const cx = w / 2
  const cy = split / 2
  const reach = Math.min(w / 2, split / 2) * 0.82
  const f = sig.frequency[index]
  const rel = (index - sig.mergerIndex) / sig.sampleRate

  // Separation: 1 at the start, shrinking as f^(-2/3) (Kepler with f = 2 x orbital frequency).
  const f0 = sig.frequency[0]
  const sep = rel < 0 ? Math.pow(f0 / f, 2 / 3) * 0.95 : 0
  const orbit = sig.phase[index] / 2
  const total = M1 + M2
  const r1 = 0.5 * Math.cbrt(M1 / total) * reach * 0.34
  const r2 = 0.5 * Math.cbrt(M2 / total) * reach * 0.34

  // Faint orbit guide
  ctx.strokeStyle = 'rgb(233 230 223 / 0.12)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(cx, cy, reach * 0.95, 0, Math.PI * 2)
  ctx.stroke()

  const dot = (x: number, y: number, r: number) => {
    const g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 2.4)
    g.addColorStop(0, 'rgb(255 160 80 / 0.55)')
    g.addColorStop(1, 'rgb(255 122 47 / 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(x, y, r * 2.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#000'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#e9e6df'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }
  if (rel < 0) {
    // Centre of mass at the middle: the lighter hole swings the wider circle.
    const d = sep * reach
    dot(cx + Math.cos(orbit) * d * (M2 / total), cy + Math.sin(orbit) * d * (M2 / total), r1)
    dot(cx - Math.cos(orbit) * d * (M1 / total), cy - Math.sin(orbit) * d * (M1 / total), r2)
  } else {
    // One black hole, wobbling a little as it settles (the ringdown), and a ripple that fades.
    const settle = Math.exp(rel / RING_DECAY)
    const rr = Math.cbrt(1) * reach * 0.34 * 0.62 * (1 + (0.12 * Math.cos(sig.phase[index])) / settle)
    ctx.strokeStyle = `rgb(255 160 80 / ${0.5 / settle})`
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx, cy, rr * (1.6 + rel * 40), 0, Math.PI * 2)
    ctx.stroke()
    dot(cx, cy, rr)
  }

  // Waveform panel
  const top = split + 8
  const mid = top + (h - top) / 2
  const amp = (h - top) / 2 - 6
  ctx.strokeStyle = 'rgb(233 230 223 / 0.18)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, mid)
  ctx.lineTo(w, mid)
  ctx.stroke()
  const n = sig.samples.length
  const trace = (from: number, to: number, color: string) => {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(Math.floor((from / n) * w), mid)
    for (let x = Math.floor((from / n) * w); x < Math.min(w, Math.ceil((to / n) * w) + 1); x++) {
      // each pixel column shows the sample range under it (min and max), so the fast wiggles stay visible
      const a = Math.floor((x / w) * n)
      const b = Math.min(n, Math.max(a + 1, Math.floor(((x + 1) / w) * n)))
      let lo = 1
      let hi = -1
      for (let i = a; i < b; i++) {
        lo = Math.min(lo, sig.samples[i])
        hi = Math.max(hi, sig.samples[i])
      }
      // one connected line: down to the lowest then up to the highest sample of each column
      ctx.lineTo(x + 0.5, mid - lo * amp)
      ctx.lineTo(x + 0.5, mid - hi * amp)
    }
    ctx.stroke()
  }
  trace(0, n, 'rgb(233 230 223 / 0.22)') // the whole signal, faint
  trace(0, index, '#ff7a2f') // what has played so far
  const px = (index / n) * w
  ctx.strokeStyle = '#e9e6df'
  ctx.beginPath()
  ctx.moveTo(px, top)
  ctx.lineTo(px, h)
  ctx.stroke()
  // the merger moment
  const mx = (sig.mergerIndex / n) * w
  ctx.setLineDash([3, 4])
  ctx.strokeStyle = 'rgb(233 230 223 / 0.4)'
  ctx.beginPath()
  ctx.moveTo(mx, top)
  ctx.lineTo(mx, h)
  ctx.stroke()
  ctx.setLineDash([])
}
