/**
 * Pure model for the Einstein-ring toy: a procedural galaxy, how bright it looks at a point of the source plane, the
 * picture the observer sees (every pixel traced back through the lens with physics/lensing.ts), and the wording.
 * Everything is in units of the Einstein radius θ_E, with the lens at the origin. No DOM, so it is unit-tested.
 */

import { sourcePosition } from '../../physics/lensing'

/** The picture shows x in [-VIEW_X, VIEW_X] (θ_E); y follows from the aspect ratio. */
export const VIEW_X = 3
/** How far the galaxy can be moved from perfect alignment along each axis (θ_E). */
export const MAX_OFFSET = 2.5
/** Offsets below this count as "lined up" (a full ring). */
export const ALIGNED = 0.06

/** The galaxy: a tilted elliptical glow with two brighter knots (so the images show orientation, not just a blob). */
const SIGMA = 0.2 // θ_E: the galaxy's size
const TILT = 0.55 // radians
const SQUASH = 0.45 // minor axis / major axis
const KNOTS = [
  { x: 0.28, y: 0.1, w: 0.5, s: 0.06 },
  { x: -0.22, y: -0.12, w: 0.35, s: 0.05 },
] as const

/** Brightness 0..~1.2 of a galaxy centred on (cx, cy) at source-plane point (x, y). */
export function galaxyBrightness(x: number, y: number, cx: number, cy: number): number {
  const dx = x - cx
  const dy = y - cy
  const c = Math.cos(TILT)
  const s = Math.sin(TILT)
  const u = dx * c + dy * s
  const v = (-dx * s + dy * c) / SQUASH
  let b = Math.exp(-(u * u + v * v) / (2 * SIGMA * SIGMA))
  for (const k of KNOTS) {
    // knots are fixed in the galaxy's own frame (rotated with it)
    const kx = k.x * c - k.y * s
    const ky = k.x * s + k.y * c
    b += k.w * Math.exp(-((dx - kx) ** 2 + (dy - ky) ** 2) / (2 * k.s * k.s))
  }
  return b
}

/**
 * Fills `out` (RGBA, w×h) with what the observer sees: for each pixel, the angle from the lens is traced back to the
 * source plane (β = θ − θ/|θ|²) and the galaxy's brightness there is shown. Gravitational lensing keeps surface
 * brightness, so no extra brightening factor is applied: the images look brighter only because they are larger.
 */
export function renderRing(out: Uint8ClampedArray, w: number, h: number, cx: number, cy: number): void {
  const span = (2 * VIEW_X) / w // θ_E per pixel
  for (let j = 0; j < h; j++) {
    const ty = (h / 2 - (j + 0.5)) * span
    for (let i = 0; i < w; i++) {
      const tx = (i + 0.5 - w / 2) * span
      const [bx, by] = sourcePosition(tx, ty)
      const b = Number.isFinite(bx) ? Math.min(1, galaxyBrightness(bx, by, cx, cy)) : 0
      const k = (j * w + i) * 4
      // blue-white glow with a warm core
      out[k] = 8 + 247 * Math.min(1, b * 1.1 + b * b * 0.5)
      out[k + 1] = 10 + 205 * b * (0.7 + 0.3 * b)
      out[k + 2] = 18 + 237 * b * (1 - 0.35 * b)
      out[k + 3] = 255
    }
  }
}

export type RingState = 'ring' | 'arc' | 'two' | 'far'

/** How the picture should be described for a galaxy this far (θ_E) from perfect alignment. */
export function ringState(offset: number): RingState {
  if (offset <= ALIGNED) return 'ring'
  if (offset <= 0.5) return 'arc'
  if (offset <= 1.4) return 'two'
  return 'far'
}
