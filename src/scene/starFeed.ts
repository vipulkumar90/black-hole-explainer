/**
 * Choreography of "Feed it a star": a Sun-like star falls toward the black hole, is stretched and torn apart by tides,
 * leaves a glowing stream along its orbit, and the gas then brightens the disk for a while.
 *
 * This file is pure maths with no GL and no React: `starFeedFrame(t)` turns "seconds since the button was pressed" into
 * a list of glowing blobs (what the shader draws, see blobLight in blackhole.frag.glsl) plus a disk brightness
 * factor. The renderer calls it once per frame. Units: Schwarzschild radius r_s = 1, so the disk runs from 3 to 13.
 *
 * What is physics and what is staging:
 *  - Physics: a near-parabolic orbit (Barker's equation, exact for a parabola under Newtonian gravity); the star is
 *    stretched once it is inside about 1.3 tidal radii (r_t = 8.9 r_s for a Sun-like star around Sgr A*, see
 *    physics/tidal.ts) and the stretch is kept after periapsis; the stream follows the star's own orbit.
 *  - Staging: the time scale (the real event takes weeks to months), the periapsis distance and the orbit tilt (chosen
 *    so the whole path is visible from the default camera), and the size and brightness of the glow.
 */

/** A glowing Gaussian ball for the shader: position in r_s units, size, and colour (already times brightness). */
export type Blob = { x: number; y: number; z: number; radius: number; color: [number, number, number] }

/** 0 approach, 1 stretching, 2 stream, 3 flare (the disk brightens). */
export type StarPhase = 0 | 1 | 2 | 3

export type StarFeedFrame = { blobs: Blob[]; diskGain: number; phase: StarPhase; done: boolean }

export const MAX_BLOBS = 12 // must match MAX_BLOBS in the shader

export const STAR_FEED_DURATION = 17 // seconds from the button press to the end of the flare
/** Moments (s) shown as still pictures when the reader prefers reduced motion: approach, tearing, stream, flare. */
export const STAR_FEED_POSES = [2.5, 5, 8, 12.5] as const

const PERIAPSIS = 6 // closest approach, in r_s (inside the tidal radius of 8.9, so the star is torn apart)
const T_PERIAPSIS = 6 // seconds after the press when the star is closest
const D_PER_SECOND = 0.58 // speed of the staging clock: 24 r_s out at t = 0, closest at t = 6 (see starPath)
const TILT = (35 * Math.PI) / 180 // the orbit's tilt out of the disk plane, so the star is not hidden inside the disk
const STAR_SIZE = 0.4 // radius of the star's glow (r_s)
const MAX_STRETCH = 7 // how many times longer than wide the star gets
const TRAIL_BLOBS = 9
const TRAIL_SPACING = 1.0 // distance between neighbouring stream blobs, in blob radii (about 1: they just overlap)
const TRAIL_GROWTH = 0.45 // each blob further back is this much (of the star's size) wider: the stream spreads
const FLARE_START = 8.5
const FLARE_END = 16.5
const FLARE_PEAK = 0.85 // extra disk brightness at the top of the flare (0.85 = 85% brighter)

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/**
 * Where the star is at time t, on a parabolic orbit with periapsis PERIAPSIS.
 * Barker's equation relates time to D = tan(θ/2):  D + D³/3 = T  (T is time in the orbit's own units).
 * Solved exactly: with X = (3T + √(9T²+4)) / 2 and W = X^(1/3), D = W − 1/W. Then r = PERIAPSIS (1 + D²).
 */
export function starPath(t: number): { pos: [number, number, number]; dir: [number, number, number]; r: number } {
  const T = (t - T_PERIAPSIS) * D_PER_SECOND
  const X = (3 * T + Math.sqrt(9 * T * T + 4)) / 2
  const W = Math.cbrt(X)
  const D = W - 1 / W
  const theta = 2 * Math.atan(D)
  const r = PERIAPSIS * (1 + D * D)
  // Orbit plane: e1 points to periapsis (+x); e2 is 90° around, tilted out of the disk plane, and chosen so that the
  // star moves the same way as the disk gas (which circles toward -z on the +x side, see the shader).
  const e1 = [1, 0, 0]
  const e2 = [0, Math.sin(TILT), -Math.cos(TILT)]
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  const pos: [number, number, number] = [
    r * (c * e1[0] + s * e2[0]),
    r * (c * e1[1] + s * e2[1]),
    r * (c * e1[2] + s * e2[2]),
  ]
  // Velocity direction = d(position)/dθ, with dr/dθ = r·D on a parabola.
  const dr = r * D
  const v: [number, number, number] = [
    dr * (c * e1[0] + s * e2[0]) + r * (-s * e1[0] + c * e2[0]),
    dr * (c * e1[1] + s * e2[1]) + r * (-s * e1[1] + c * e2[1]),
    dr * (c * e1[2] + s * e2[2]) + r * (-s * e1[2] + c * e2[2]),
  ]
  const n = Math.hypot(...v) || 1
  return { pos, dir: [v[0] / n, v[1] / n, v[2] / n], r }
}

/** How stretched the star is at time t (1 = round). Starts at 1.3 tidal radii, peaks at periapsis and is then kept. */
export function stretchAt(t: number, tidalRadius = 8.9): number {
  const reach = starPath(Math.min(t, T_PERIAPSIS)).r // closest it has been so far
  const onset = 1.3 * tidalRadius
  return 1 + (MAX_STRETCH - 1) * smooth((onset - reach) / (onset - PERIAPSIS))
}

/** The scene at time t seconds after the button was pressed. After STAR_FEED_DURATION it is empty (`done`). */
export function starFeedFrame(t: number, tidalRadius = 8.9): StarFeedFrame {
  if (t >= STAR_FEED_DURATION) return { blobs: [], diskGain: 1, phase: 3, done: true }
  const tt = Math.max(0, t)
  const stretch = stretchAt(tt, tidalRadius)
  const star = starPath(tt)
  const blobs: Blob[] = []

  // The star's body: three overlapping blobs along its direction of travel make an ellipsoid stretched by `stretch`.
  // After periapsis the body fades as it comes apart.
  const body = 1 - 0.75 * smooth((tt - T_PERIAPSIS) / 5)
  const half = 0.5 * STAR_SIZE * (stretch - 1) * 1.2
  for (const k of [-1, 0, 1]) {
    const bright = (k === 0 ? 0.62 : 0.3) * body // a hotter core between two dimmer ends
    blobs.push({
      x: star.pos[0] + star.dir[0] * half * k,
      y: star.pos[1] + star.dir[1] * half * k,
      z: star.pos[2] + star.dir[2] * half * k,
      radius: STAR_SIZE * (1 + 0.1 * (stretch - 1)),
      color: [1.0 * bright, 0.74 * bright, 0.34 * bright], // yellow, so it reads against the white-hot disk
    })
  }

  // The stream: blobs along the star's own earlier path, spaced by distance (about one blob radius apart, so the
  // Gaussians overlap into a smooth ribbon rather than a string of beads), growing wider and fainter with distance
  // behind the star, and only where the star was already being stretched. Cooler orange than the star.
  let tj = tt
  let prev = star.pos
  let gap = 0 // path length since the last blob
  let j = 1
  let want = STAR_SIZE * TRAIL_SPACING
  for (let guard = 0; guard < 600 && j <= TRAIL_BLOBS; guard++) {
    tj -= 0.04
    const p = starPath(tj).pos
    gap += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2])
    prev = p
    if (gap < want) continue
    gap = 0
    const strength = (stretchAt(tj, tidalRadius) - 1) / (MAX_STRETCH - 1)
    if (strength <= 0.02) break // before the tearing began there is no stream
    const radius = STAR_SIZE * (1 + TRAIL_GROWTH * j)
    const fade = 0.5 * Math.exp(-0.14 * j) * strength
    blobs.push({ x: p[0], y: p[1], z: p[2], radius, color: [1.0 * fade, 0.42 * fade, 0.12 * fade] })
    want = radius * TRAIL_SPACING
    j++
  }

  // Phase for the on-screen caption.
  const phase: StarPhase = tt >= FLARE_START + 1 ? 3 : tt >= T_PERIAPSIS ? 2 : stretch > 1.3 ? 1 : 0
  // The flare: the disk brightens and fades again (sin² bump, exactly 1 outside the window).
  const u = (tt - FLARE_START) / (FLARE_END - FLARE_START)
  const diskGain = u > 0 && u < 1 ? 1 + FLARE_PEAK * Math.sin(Math.PI * u) ** 2 : 1
  return { blobs: blobs.slice(0, MAX_BLOBS), diskGain, phase, done: false }
}
