/**
 * Orbit camera math for the sandbox: pure functions, no DOM, unit-tested in camera.test.ts.
 *
 * The camera always looks at the black hole (the origin) from a point on a sphere:
 *   az   = azimuth, the angle around the hole (radians, wraps)
 *   el   = elevation above the disk plane (radians; negative = below the disk, ±π/2 = over a pole)
 *   dist = distance from the centre, in Schwarzschild radii (r_s = 1)
 * Input (drag, pinch, keys) changes a *target* orbit; the shown orbit eases toward it with stepTowards,
 * which is what makes the motion feel smooth instead of jumpy.
 */

export type Orbit = { az: number; el: number; dist: number }

/** The story's framing. The sandbox's "reset view" returns here. */
export const DEFAULT_ORBIT: Readonly<Orbit> = { az: 0, el: 0.13, dist: 26 }

export const EL_LIMIT = 1.48 // ~85°: close to the pole without the camera's "up" flipping
export const DIST_MIN = 7 // just outside the photon sphere and the inner disk
export const DIST_MAX = 60

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Wrap an angle into [-π, π). */
export function wrapAngle(a: number): number {
  return ((((a + Math.PI) % TAU) + TAU) % TAU) - Math.PI
}

/** Keep an orbit inside the allowed range. Non-finite values fall back to the default. */
export function clampOrbit(o: Orbit, distMax = DIST_MAX): Orbit {
  return {
    az: Number.isFinite(o.az) ? wrapAngle(o.az) : DEFAULT_ORBIT.az,
    el: Number.isFinite(o.el) ? clamp(o.el, -EL_LIMIT, EL_LIMIT) : DEFAULT_ORBIT.el,
    dist: Number.isFinite(o.dist) ? clamp(o.dist, DIST_MIN, distMax) : DEFAULT_ORBIT.dist,
  }
}

/** The star show stands further back than visitors can go. Taking over from there must not jump: only closer is allowed. */
export const farthest = (o: Orbit) => Math.max(DIST_MAX, o.dist)

/**
 * Drag → orbit. Dragging right moves the camera to the left around the hole (the scene turns with your finger);
 * dragging up moves the camera down (you look up from below the disk). `radPerPx` sets the sensitivity.
 */
export function orbitFromDrag(o: Orbit, dxPx: number, dyPx: number, radPerPx = 0.006): Orbit {
  return clampOrbit({ az: o.az - dxPx * radPerPx, el: o.el + dyPx * radPerPx, dist: o.dist }, farthest(o))
}

/** Zoom by a factor: < 1 moves closer, > 1 moves away. */
export function zoomBy(o: Orbit, factor: number): Orbit {
  if (!(factor > 0) || !Number.isFinite(factor)) return clampOrbit(o, farthest(o))
  return clampOrbit({ ...o, dist: o.dist * factor }, farthest(o))
}

/** One wheel "notch" in pixels. Browsers report ~100 on Windows/Linux, 120 on some mice, 3 lines in Firefox. */
const WHEEL_NOTCH_PX = 100
/** Zoom per notch (6%): the range is only 7 to 60, so a notch must be a small, predictable step on every device. */
const WHEEL_ZOOM_PER_NOTCH = 0.06
/** Largest zoom change applied in one frame, however many wheel events arrived (a free-spin flick sends a burst). */
export const WHEEL_MAX_STEP = 0.12

/**
 * Wheel movement → a distance factor (> 1 moves away). Lines and pages are converted to pixels, then the amount is
 * capped at 2 notches, so one fast event (some devices report 400 or more) cannot fling the camera across the range.
 * `deltaMode` is the DOM value: 0 pixels, 1 lines, 2 pages.
 */
export function wheelZoomFactor(delta: number, deltaMode = 0): number {
  if (!Number.isFinite(delta)) return 1
  const px = delta * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1) // 3 lines ≈ one notch
  const notches = Math.max(-2, Math.min(2, px / WHEEL_NOTCH_PX))
  return Math.exp(notches * WHEEL_ZOOM_PER_NOTCH)
}

/** Limit a summed per-frame zoom factor to ±WHEEL_MAX_STEP (as a ratio in either direction). */
export function capWheelFactor(factor: number): number {
  const lo = 1 / (1 + WHEEL_MAX_STEP)
  const hi = 1 + WHEEL_MAX_STEP
  return Math.max(lo, Math.min(hi, factor))
}

/**
 * Ease `current` toward `target` by a frame-rate independent amount: fraction 1 − e^(−k·dt) per frame.
 * Azimuth eases the short way round the circle. dt is in seconds.
 */
export function stepTowards(current: Orbit, target: Orbit, dt: number, k = 10): Orbit {
  if (!(dt > 0)) return current
  const f = 1 - Math.exp(-k * Math.min(dt, 0.1)) // cap dt so a long pause doesn't teleport the camera
  return {
    az: wrapAngle(current.az + wrapAngle(target.az - current.az) * f),
    el: current.el + (target.el - current.el) * f,
    dist: current.dist + (target.dist - current.dist) * f,
  }
}

/**
 * A slow camera move for the star show: a spring without overshoot (`rate` in 1/s) that carries its speed `vel` along,
 * so a new target bends the path instead of jerking it. Exact for any frame time.
 */
export function glideTowards(current: Orbit, target: Orbit, vel: Orbit, dt: number, rate: number) {
  const t = Math.min(Math.max(dt, 0), 0.1)
  const e = Math.exp(-rate * t)
  const axis = (off: number, v: number) => {
    const push = (v + rate * off) * t
    return { move: (off + push) * e - off, v: (v - rate * push) * e }
  }
  const az = axis(wrapAngle(current.az - target.az), vel.az)
  const el = axis(current.el - target.el, vel.el)
  const dist = axis(current.dist - target.dist, vel.dist)
  return {
    orbit: { az: wrapAngle(current.az + az.move), el: current.el + el.move, dist: current.dist + dist.move },
    vel: { az: az.v, el: el.v, dist: dist.v },
  }
}

/** True when two orbits are visually the same (lets the renderer skip easing work). */
export function orbitsClose(a: Orbit, b: Orbit, eps = 1e-4): boolean {
  return Math.abs(wrapAngle(a.az - b.az)) < eps && Math.abs(a.el - b.el) < eps && Math.abs(a.dist - b.dist) < eps * 10
}
