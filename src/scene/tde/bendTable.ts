/**
 * Light bending for the gas particles of "Feed it a star": where does a point at distance r from the hole, seen at an
 * angle psi from the line of sight, APPEAR on screen? (Primary image only: the ray that reaches the point without
 * winding more than half a turn round the hole.)
 *
 * Maths (r_s = 1, the same equation as physics/rays.ts and the shader): with u = 1/r a light ray of impact parameter b
 * obeys  (du/dphi)^2 = 1/b^2 - u^2 + u^3  (the first integral of u'' + u = 1.5 u^2, the Binet form rays.ts integrates).
 * So the angle swept round the hole by a ray going between two radii is a one-dimensional integral
 *     I(b, u) = integral_0^u du / sqrt(F(u)),   F = 1/b^2 - u^2 + u^3.
 * A source at radius r seen from a camera at distance D along a ray of impact b has swept
 *   - I(b, 1/r) - I(b, 1/D)               if the ray has not reached its closest approach yet (b below b_p(r)),
 *   - 2 I_p(b) - I(b, 1/r) - I(b, 1/D)    if it has (I_p = I up to the closest approach u_p).
 * The apparent direction then follows from b alone: the angle at the camera between the hole and the image is
 * alpha = asin(b / D) (b = |camera position x ray direction| is conserved, and is exactly the shader's `h`).
 *
 * The table: for the camera at infinity, row u (= 1/r) and column Phi (angle swept) hold w = b * u = b / r, found once
 * by integrating a few hundred rays per row (Gauss-Legendre quadrature, with the substitution u = u_top (1 - s^2) that
 * removes the square-root singularity at closest approach). w is smooth in u and in Phi, also through the closest
 * approach, so plain bilinear lookup is accurate. The finite camera distance is handled exactly with a few fixed-point
 * iterations on Phi = psi + I(b, 1/D). The gravity slider g (shader: a = -1.5 g h^2 p / r^5) rescales everything:
 * u -> u / g, b -> b / g, D -> D / g, so one table serves every g down to about 0.05.
 *
 * Cross-checked against traceRay (physics/rays.ts) and against an emulation of the shader's own ray loop in
 * bendTable.test.ts (the registration test).
 */

import type { Orbit } from '../camera'
import { cameraBasis } from '../starPlacement'
import type { View } from '../view'

/** Critical impact parameter 3 sqrt(3) / 2: rays aimed closer than this are captured. */
const BC = (3 * Math.sqrt(3)) / 2

const ROWS = 112 // radii, uniform in sqrt(u)
const COLS = 141 // swept angles, 0 .. PHI_MAX
const PHI_MAX = 4.4 // enough for psi = pi plus the camera-distance correction
const U_MIN = 1 / 200 // farthest radius in the table (in units of r / g); beyond it light is treated as straight
const S_MIN = Math.sqrt(U_MIN)
/** Smallest gravity strength the table is used for (below it, bending is a tiny effect and the straight projection is used). */
export const MIN_BEND_GRAVITY = 0.05

/** Gauss-Legendre nodes and weights on [0, 1]. */
function gaussLegendre(n: number): { x: Float64Array; w: Float64Array } {
  const x = new Float64Array(n)
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5))
    let pp = 1
    for (let it = 0; it < 100; it++) {
      let p1 = 1
      let p2 = 0
      for (let j = 0; j < n; j++) {
        const p3 = p2
        p2 = p1
        p1 = ((2 * j + 1) * z * p2 - j * p3) / (j + 1)
      }
      pp = (n * (z * p1 - p2)) / (z * z - 1)
      const z1 = z
      z = z1 - p1 / pp
      if (Math.abs(z - z1) < 1e-14) break
    }
    x[i] = 0.5 * (1 - z)
    w[i] = 1 / ((1 - z * z) * pp * pp)
  }
  return { x, w }
}
const GL_FINE = gaussLegendre(32) // table building
const GL_FAST = gaussLegendre(12) // the smooth camera-distance integral, evaluated per particle

/**
 * I(b, uTop): angle swept while u goes 0 -> uTop on a ray of impact parameter b (needs F > 0 on the way; F may vanish at
 * uTop itself, the closest approach). Substitution u = uTop (1 - s^2) makes the integrand finite there.
 */
function sweep(b: number, uTop: number, gl = GL_FINE): number {
  const inv = 1 / (b * b)
  let sum = 0
  for (let i = 0; i < gl.x.length; i++) {
    const s = gl.x[i]
    const u = uTop * (1 - s * s)
    const f = inv - u * u + u * u * u
    sum += (gl.w[i] * 2 * uTop * s) / Math.sqrt(Math.max(f, 1e-12))
  }
  return sum
}

/** u of the closest approach of a ray with b > BC: the first root of u^2 (1 - u) = 1 / b^2 (bisection on [0, 2/3]). */
function closestU(b: number): number {
  const target = 1 / (b * b)
  let lo = 0
  let hi = 2 / 3
  for (let i = 0; i < 60; i++) {
    const m = 0.5 * (lo + hi)
    if (m * m * (1 - m) < target) lo = m
    else hi = m
  }
  return 0.5 * (lo + hi)
}

/** Impact parameter whose closest approach is exactly radius r: b^2 = r^3 / (r - 1) (and BC when r is inside the photon sphere). */
const closestB = (r: number): number => (r <= 1.5 ? BC : Math.sqrt((r * r * r) / (r - 1)))

type Table = { w: Float32Array }
let table: Table | null = null

/** Builds the (u, Phi) -> b/r table (about 20 ms, once, on first use). */
function buildTable(): Table {
  const w = new Float32Array(ROWS * COLS)
  const dPhi = PHI_MAX / (COLS - 1)
  for (let row = 0; row < ROWS; row++) {
    const s = S_MIN + ((1 - S_MIN) * row) / (ROWS - 1)
    const u = s * s
    const r = 1 / u
    const bp = closestB(r)
    // Walk the ray family in order of increasing swept angle: first b = 0 up to bp (still going in when it passes r),
    // then (if it has a closest approach beyond r) b = bp down to BC (past closest approach, on the way out).
    // b = bp - q^2 along both parts, so Phi is smooth in q even at the turning point.
    const phis: number[] = []
    const ws: number[] = []
    const push = (phi: number, b: number) => {
      if (phis.length && !(phi > phis[phis.length - 1] + 1e-9)) return // keep it strictly increasing
      phis.push(phi)
      ws.push(b * u)
    }
    const n1 = 160
    for (let i = 0; i <= n1; i++) {
      const q = Math.sqrt(bp) * (1 - i / n1)
      const b = Math.max(bp - q * q, 1e-6)
      push(sweep(b, u), b)
    }
    if (bp > BC + 1e-9) {
      const n2 = 240
      const qMax = Math.sqrt(bp - BC - 0.0015)
      for (let i = 1; i <= n2; i++) {
        const q = (qMax * i) / n2
        const b = bp - q * q
        const phi = 2 * sweep(b, closestU(b)) - sweep(b, u)
        push(phi, b)
      }
    }
    // Resample onto the regular Phi grid (beyond the last sample: the ray is almost the critical one, keep its b).
    let k = 0
    for (let c = 0; c < COLS; c++) {
      const phi = c * dPhi
      while (k < phis.length - 2 && phis[k + 1] < phi) k++
      const p0 = phis[k]
      const p1 = phis[k + 1]
      const t = Math.min(1, Math.max(0, (phi - p0) / (p1 - p0)))
      w[row * COLS + c] = ws[k] + (ws[k + 1] - ws[k]) * t
    }
  }
  return { w }
}

/** b / r for a source at u (= 1/r, in the rescaled units) that has been swept Phi round, camera at infinity. */
function lookup(t: Table, u: number, phi: number): number {
  const fr = ((Math.sqrt(u) - S_MIN) / (1 - S_MIN)) * (ROWS - 1)
  const r0 = Math.min(ROWS - 2, Math.max(0, Math.floor(fr)))
  const ty = Math.min(1, Math.max(0, fr - r0))
  const fc = (Math.min(PHI_MAX, Math.max(0, phi)) / PHI_MAX) * (COLS - 1)
  const c0 = Math.min(COLS - 2, Math.max(0, Math.floor(fc)))
  const tx = fc - c0
  const a = r0 * COLS + c0
  const b = a + COLS
  const top = t.w[a] * (1 - tx) + t.w[a + 1] * tx
  const bot = t.w[b] * (1 - tx) + t.w[b + 1] * tx
  return top * (1 - ty) + bot * ty
}

/**
 * The impact parameter b (r_s) of the ray that reaches a point at distance r from the hole, at angle psi (0 = between
 * the camera and the hole, pi = directly behind it), from a camera at distance D, for gravity strength g. Null when the
 * table does not cover the case (g too small, the point farther than 200 r / g, or at or beyond the camera): use a straight line.
 */
export function bendImpact(g: number, D: number, r: number, psi: number): number | null {
  if (!(g >= MIN_BEND_GRAVITY) || !(r > 1.02 * g) || !(r < D - 0.3)) return null
  const u = g / r // 1 / (r / g)
  if (u < U_MIN) return null
  const Dt = D / g
  const uo = 1 / Dt
  const t = (table ??= buildTable())
  let bt = lookup(t, u, psi) / u
  for (let it = 0; it < 4; it++) {
    // The camera is at D, not infinity: the ray swept extra angle I(b, 1/D) on the way in from infinity.
    const extra = sweep(Math.min(bt, 0.98 * Dt), uo, GL_FAST)
    bt = lookup(t, u, psi + extra) / u
  }
  return Math.min(bt, 0.98 * Dt) * g
}

/** Where a point appears: CSS px (origin bottom-left, like projectStar), depth along the view axis, and the image's b. */
export type BentPoint = { x: number; y: number; depth: number; b: number | null; k: number }

/**
 * Apparent screen position of the world point p (r_s, scene coordinates) for a camera `orbit`, the hole framing `view`,
 * canvas height `cssH` and gravity strength g. `k` is CSS px per r_s at the point's depth (for sizing sprites). Uses the
 * camera convention of projectStar() / rayDirAt(). Falls back to the straight projection when bending is unavailable
 * (b is null then). Null when the point is behind the camera.
 */
export function bentProject(orbit: Orbit, view: View, cssH: number, p: readonly number[], g: number): BentPoint | null {
  const { pos, fwd, right, up } = cameraBasis(orbit)
  const vx = p[0] - pos[0]
  const vy = p[1] - pos[1]
  const vz = p[2] - pos[2]
  const depth = vx * fwd[0] + vy * fwd[1] + vz * fwd[2]
  if (!(depth > 0.5)) return null
  const half = 0.5 * cssH
  const k = half / (depth * view.tanHalf)
  const r = Math.hypot(p[0], p[1], p[2])
  const D = orbit.dist
  // angle at the hole between the camera direction and the point
  const eo = [pos[0] / D, pos[1] / D, pos[2] / D]
  const cosPsi = Math.min(1, Math.max(-1, (p[0] * eo[0] + p[1] * eo[1] + p[2] * eo[2]) / Math.max(r, 1e-9)))
  const b = r > 0 ? bendImpact(g, D, r, Math.acos(cosPsi)) : null
  if (b === null) {
    return {
      x: view.cx + (vx * right[0] + vy * right[1] + vz * right[2]) * k,
      y: cssH - view.cy + (vx * up[0] + vy * up[1] + vz * up[2]) * k,
      depth,
      b: null,
      k,
    }
  }
  // direction in the ray's plane: sideways (toward the point) component of the point's direction, perpendicular to the camera axis
  let tx = p[0] / r - cosPsi * eo[0]
  let ty = p[1] / r - cosPsi * eo[1]
  let tz = p[2] / r - cosPsi * eo[2]
  const tl = Math.hypot(tx, ty, tz)
  if (tl < 1e-7) {
    // exactly in line with the camera: the image is a ring; put it to the right
    tx = right[0]
    ty = right[1]
    tz = right[2]
  } else {
    tx /= tl
    ty /= tl
    tz /= tl
  }
  const alpha = Math.asin(Math.min(0.999, b / D))
  const tanA = Math.tan(alpha)
  return {
    x: view.cx + ((tanA * (tx * right[0] + ty * right[1] + tz * right[2])) / view.tanHalf) * half,
    y: cssH - view.cy + ((tanA * (tx * up[0] + ty * up[1] + tz * up[2])) / view.tanHalf) * half,
    depth,
    b,
    k,
  }
}

/**
 * The angle swept round the hole by a ray of impact b between the camera (distance D) and the radius r, on the way in
 * (`outbound` false) or after its closest approach (true). NaN when the ray never reaches r. Exported for the cross-check test.
 */
export function sweptAngle(b: number, r: number, D: number, outbound: boolean): number {
  if (b > closestB(r) + 1e-9) return NaN
  const toR = sweep(b, 1 / r)
  const toD = sweep(b, 1 / D)
  if (!outbound) return toR - toD
  return 2 * sweep(b, closestU(b)) - toR - toD
}
