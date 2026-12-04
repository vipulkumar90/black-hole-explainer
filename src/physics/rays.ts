/**
 * Light rays around a non-rotating black hole, in the plane the ray travels in. Units: Schwarzschild radius r_s = 1.
 *
 * The same equation as the shader (blackhole.frag.glsl): a light ray with impact parameter b (its sideways offset
 * when far away, which equals its angular momentum h = |position × direction|) curves as
 *     acceleration = -1.5 · h² · position / |position|⁵
 * That is exactly the Schwarzschild light path (the Binet form u'' + u = 1.5 u², with u = 1/r), so the *shape* of the
 * path is exact; the "time" along it is only a parameter. We integrate with RK4 (the shader uses a cheaper step because
 * it needs millions of rays per frame; here we draw a few dozen, so we can afford accuracy).
 *
 * Landmarks: the horizon at r = 1, the photon sphere at r = 1.5 (light can orbit there), and the critical impact
 * parameter b_c = 3√3/2 ≈ 2.598: rays aimed closer than that are swallowed, rays just outside it wind around the hole
 * before leaving. Far away a ray is bent by about 2/b radians (Einstein's 4GM/c²b with r_s = 2GM/c²).
 */

export const HORIZON = 1
export const PHOTON_SPHERE = 1.5
/** Critical impact parameter, 3√3/2 r_s: below it light is captured. */
export const CRITICAL_IMPACT = (3 * Math.sqrt(3)) / 2

/** swallowed: crosses the horizon. looped: escapes, but only after turning by more than half a turn. escaped: the rest. */
export type RayOutcome = 'swallowed' | 'escaped' | 'looped'

export type RayResult = {
  /** The path in the ray's plane, starting far to the left and moving right (+x); the hole is at the origin. */
  points: [number, number][]
  outcome: RayOutcome
  /** How much the direction changed, in radians (escaped or looped rays; 0 for swallowed ones). */
  deflection: number
}

type Options = {
  /** How far out the ray starts and where it counts as gone (r_s). */
  start?: number
  /** Safety limit on integration steps. */
  maxSteps?: number
}

/**
 * Trace a ray that starts at x = -start, y = b, travelling in +x. `b` may be negative (a ray below the hole): that is
 * the mirror image of the positive one.
 */
export function traceRay(b: number, { start = 40, maxSteps = 30000 }: Options = {}): RayResult {
  if (!Number.isFinite(b)) throw new RangeError('impact parameter must be a finite number')
  const sign = b < 0 ? -1 : 1
  const bAbs = Math.abs(b)
  const h2 = bAbs * bAbs // angular momentum squared (unit speed, so h = b)
  let x = -start
  let y = bAbs
  let vx = 1
  let vy = 0
  const points: [number, number][] = [[x, y * sign]]
  let turned = 0 // total change of direction so far, in radians
  let angle = 0 // current direction angle, measured from +x, kept continuous

  const accel = (px: number, py: number): [number, number] => {
    const r2 = px * px + py * py
    const k = (-1.5 * h2) / (r2 * r2 * Math.sqrt(r2)) // 1 / r⁵
    return [k * px, k * py]
  }

  let gone = false // reached the far edge, heading out (as opposed to running out of steps)
  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(x, y)
    if (r < HORIZON) return { points, outcome: 'swallowed', deflection: 0 }
    if (r > start && x * vx + y * vy > 0 && i > 0) {
      gone = true // heading out and far away
      break
    }

    // Small steps near the hole, where the path curves fast; large ones far away.
    const dt = Math.min(0.6, Math.max(0.004, 0.02 * r))
    // RK4 on (x, y, vx, vy)
    const [a1x, a1y] = accel(x, y)
    const x2 = x + 0.5 * dt * vx
    const y2 = y + 0.5 * dt * vy
    const v2x = vx + 0.5 * dt * a1x
    const v2y = vy + 0.5 * dt * a1y
    const [a2x, a2y] = accel(x2, y2)
    const x3 = x + 0.5 * dt * v2x
    const y3 = y + 0.5 * dt * v2y
    const v3x = vx + 0.5 * dt * a2x
    const v3y = vy + 0.5 * dt * a2y
    const [a3x, a3y] = accel(x3, y3)
    const x4 = x + dt * v3x
    const y4 = y + dt * v3y
    const v4x = vx + dt * a3x
    const v4y = vy + dt * a3y
    const [a4x, a4y] = accel(x4, y4)
    x += (dt / 6) * (vx + 2 * v2x + 2 * v3x + v4x)
    y += (dt / 6) * (vy + 2 * v2y + 2 * v3y + v4y)
    vx += (dt / 6) * (a1x + 2 * a2x + 2 * a3x + a4x)
    vy += (dt / 6) * (a1y + 2 * a2y + 2 * a3y + a4y)

    // Direction change since the last step, unwrapped so it can pass 180° (a ray that turns back round the hole).
    const next = Math.atan2(vy, vx)
    let d = next - angle
    if (d > Math.PI) d -= 2 * Math.PI
    else if (d < -Math.PI) d += 2 * Math.PI
    angle += d
    turned = angle
    if (i % 2 === 0 || r < 6) points.push([x, y * sign]) // fewer points far away; the path is straight there
  }
  points.push([x, y * sign])
  // The path was cut off `start` away at both ends, but light keeps bending out there a little. Add what is missing.
  // Far from the hole the sideways acceleration is 1.5 b³ / r⁵ with r² = X² + b² (X = distance along the line), whose
  // integral from X to infinity is (1/b)(1 − X(2X² + 3b²) / (2 (X² + b²)^(3/2))). (Total from both halves: 2/b.)
  const missing = (X: number) =>
    (1 / bAbs) * (1 - (X * (2 * X * X + 3 * bAbs * bAbs)) / (2 * Math.pow(X * X + bAbs * bAbs, 1.5)))
  const deflection = Math.abs(turned) + (gone ? missing(start) + missing(Math.max(0, x * vx + y * vy)) : 0)
  // A ray still circling when the step budget ran out is orbiting near the photon sphere: it is as "looped" as it gets.
  const outcome: RayOutcome = !gone || deflection > Math.PI ? 'looped' : 'escaped'
  return { points, outcome, deflection }
}

/** Weak-field deflection, 2/b (r_s = 1): Einstein's 4GM/(c²b). Accurate for b much larger than 1. */
export const weakFieldDeflection = (b: number): number => 2 / Math.abs(b)
