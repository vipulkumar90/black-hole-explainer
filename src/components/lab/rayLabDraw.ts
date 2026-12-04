/**
 * Draws the light-ray lab on a 2D canvas: the black hole seen from above, the rays, and the guide lines.
 * No state and no React, just `drawRayLab(ctx, ...)`, so the component only has to call it when something changes.
 * World units are horizon radii (r_s) with the hole at the origin, +x to the right and +y up; the view is
 * VIEW_WIDTH wide whatever the canvas size, so the hole is the same fraction of the picture on every screen.
 */

import { CRITICAL_IMPACT, HORIZON, PHOTON_SPHERE, type RayOutcome, type RayResult } from '../../physics/rays'

export const VIEW_WIDTH = 20 // r_s across the picture

// The picture is a plate of space, dark in both themes (like the sandbox stage).
const BG = '#07080c'
const COLORS: Record<RayOutcome, string> = {
  swallowed: '#e8643c',
  escaped: '#cfe0ff',
  looped: '#ffc65a',
}
const GUIDE = 'rgb(233 230 223 / 0.32)'

export type DrawRay = { result: RayResult; highlight?: boolean }

export type DrawModel = {
  rays: DrawRay[]
  /** The aimed ray's impact parameter, for the launcher marker and the "no gravity" guide line. */
  aim: number
  /** 0..1: how much of each path to show (the beam animates in). */
  progress: number
}

/** Cumulative path length at each point, the length at which the path first reaches x = `left`, and what is left after that. */
function visibleLengths(points: [number, number][], left: number) {
  const along = new Float64Array(points.length)
  let start = -1
  for (let i = 1; i < points.length; i++) {
    along[i] = along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    if (start < 0 && points[i][0] >= left) start = along[i]
  }
  if (start < 0) start = 0
  return { along, start, total: Math.max(0, along[points.length - 1] - start) }
}

/** Pixels per r_s for a canvas of this width. */
export const scaleFor = (width: number) => width / VIEW_WIDTH

export function drawRayLab(ctx: CanvasRenderingContext2D, width: number, height: number, m: DrawModel) {
  const s = scaleFor(width)
  const cx = width / 2
  const cy = height / 2
  const X = (x: number) => cx + x * s
  const Y = (y: number) => cy - y * s

  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, width, height)

  // Guides: where light would go with no gravity (a straight dashed line at the aim), the shadow's edge, the photon sphere.
  ctx.lineWidth = 1
  ctx.strokeStyle = GUIDE
  ctx.setLineDash([5, 5])
  ctx.beginPath()
  ctx.moveTo(0, Y(m.aim))
  ctx.lineTo(width, Y(m.aim))
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(cx, cy, CRITICAL_IMPACT * s, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.strokeStyle = 'rgb(255 122 47 / 0.55)'
  ctx.setLineDash([2, 4])
  ctx.beginPath()
  ctx.arc(cx, cy, PHOTON_SPHERE * s, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.setLineDash([])

  // Rays. The aimed one is drawn last and thicker so it is never hidden under the beam.
  // The beam is revealed by distance travelled, so every ray advances at the same speed and they stay in step. The
  // distance counts from where each path enters the picture, not from its far-away start.
  const ordered = [...m.rays].sort((a, b) => Number(!!a.highlight) - Number(!!b.highlight))
  const left = -VIEW_WIDTH / 2
  const spans = ordered.map(({ result }) => visibleLengths(result.points, left))
  const front = m.progress * Math.max(1, ...spans.map((sp) => sp.total))
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ordered.forEach(({ result, highlight }, k) => {
    const pts = result.points
    const { along, start } = spans[k]
    ctx.strokeStyle = COLORS[result.outcome]
    ctx.globalAlpha = highlight ? 1 : 0.8
    ctx.lineWidth = highlight ? 2.6 : 1.3
    ctx.beginPath()
    ctx.moveTo(X(pts[0][0]), Y(pts[0][1]))
    for (let i = 1; i < pts.length && along[i] - start <= front; i++) ctx.lineTo(X(pts[i][0]), Y(pts[i][1]))
    ctx.stroke()
  })
  ctx.globalAlpha = 1

  // The hole itself: black, with a thin lit rim so it reads on the dark plate.
  ctx.fillStyle = '#000'
  ctx.strokeStyle = 'rgb(233 230 223 / 0.85)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(cx, cy, HORIZON * s, 0, 2 * Math.PI)
  ctx.fill()
  ctx.stroke()

  // Launcher: a small arrow on the left edge at the aim height, showing where the beam comes from.
  const ly = Y(m.aim)
  ctx.fillStyle = '#e9e6df'
  ctx.beginPath()
  ctx.moveTo(2, ly - 7)
  ctx.lineTo(14, ly)
  ctx.lineTo(2, ly + 7)
  ctx.closePath()
  ctx.fill()
}
