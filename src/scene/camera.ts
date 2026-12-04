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
export function clampOrbit(o: Orbit): Orbit {
  return {
    az: Number.isFinite(o.az) ? wrapAngle(o.az) : DEFAULT_ORBIT.az,
    el: Number.isFinite(o.el) ? clamp(o.el, -EL_LIMIT, EL_LIMIT) : DEFAULT_ORBIT.el,
    dist: Number.isFinite(o.dist) ? clamp(o.dist, DIST_MIN, DIST_MAX) : DEFAULT_ORBIT.dist,
  }
}

/**
 * Drag → orbit. Dragging right moves the camera to the left around the hole (the scene turns with your finger);
 * dragging up moves the camera down (you look up from below the disk). `radPerPx` sets the sensitivity.
 */
export function orbitFromDrag(o: Orbit, dxPx: number, dyPx: number, radPerPx = 0.006): Orbit {
  return clampOrbit({ az: o.az - dxPx * radPerPx, el: o.el + dyPx * radPerPx, dist: o.dist })
}

/** Zoom by a factor: < 1 moves closer, > 1 moves away. */
export function zoomBy(o: Orbit, factor: number): Orbit {
  if (!(factor > 0) || !Number.isFinite(factor)) return clampOrbit(o)
  return clampOrbit({ ...o, dist: o.dist * factor })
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

/** True when two orbits are visually the same (lets the renderer skip easing work). */
export function orbitsClose(a: Orbit, b: Orbit, eps = 1e-4): boolean {
  return Math.abs(wrapAngle(a.az - b.az)) < eps && Math.abs(a.el - b.el) < eps && Math.abs(a.dist - b.dist) < eps * 10
}
