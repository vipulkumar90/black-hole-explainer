/**
 * Tests for the light-bending table: (1) the angle-swept integral agrees with the RK4 ray tracer of physics/rays.ts,
 * (2) limits (no bending, weak bending), and (3) the REGISTRATION test: a particle on the disk plane must land on the
 * screen exactly where the shader draws that disk point. (3) re-runs the shader's own ray loop (blackhole.frag.glsl,
 * trace()) in TypeScript for the pixel the table chose and checks the first disk-plane crossing is the particle.
 */

import { describe, expect, it } from 'vitest'
import { traceRay } from '../../physics/rays'
import type { Orbit } from '../camera'
import { DEFAULT_ORBIT } from '../camera'
import { cameraBasis, projectStar } from '../starPlacement'
import { computeView } from '../view'
import { bendImpact, bentProject, sweptAngle } from './bendTable'

const W = 1280
const H = 800
const view = computeView(W, H, 'sandbox')

describe('swept angle vs the RK4 ray tracer', () => {
  /** Angle swept round the hole between the ray's start and the first time it is at radius R (inbound) or after periapsis (outbound). */
  function traced(b: number, R: number, outbound: boolean): number {
    const start = 60
    const { points } = traceRay(b, { start })
    const th0 = Math.atan2(points[0][1], points[0][0])
    let seenInside = false
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1]
      const [x1, y1] = points[i]
      const r0 = Math.hypot(x0, y0)
      const r1 = Math.hypot(x1, y1)
      if (r1 > r0) seenInside = true // past closest approach
      if (seenInside !== outbound) continue
      if ((r0 - R) * (r1 - R) <= 0 && r0 !== r1) {
        const t = (R - r0) / (r1 - r0)
        const th = Math.atan2(y0 + (y1 - y0) * t, x0 + (x1 - x0) * t)
        return th0 - th
      }
    }
    return NaN
  }
  const D = Math.hypot(60, 4) // traceRay starts at x = -60: its distance from the hole depends on b
  it.each([
    [4, 6, false],
    [4, 6, true],
    [3.2, 6, true],
    [6.2, 6, false],
    [2, 3, false],
    [3, 9, true],
  ] as const)('b=%f at r=%f outbound=%s', (b, R, out) => {
    const dist = Math.hypot(60, b)
    expect(Math.abs(sweptAngle(b, R, dist, out) - traced(b, R, out))).toBeLessThan(0.006)
    void D
  })
})

describe('bendImpact limits', () => {
  it('gives no bending to speak of far from the hole in front of it', () => {
    // a point 15 r_s in front of the hole, 0.1 rad off the axis: sideways offset 1.5 r_s, seen from 11 r_s away. Straight
    // light would give b = 26 * 1.5 / 11 = 3.5 (similar triangles); bending toward the hole pulls the image slightly inward.
    const b = bendImpact(1, 26, 15, 0.1)!
    expect(b).toBeGreaterThan(3.0)
    expect(b).toBeLessThan(3.5)
  })
  it('puts a source directly behind the hole outside the shadow', () => {
    const b = bendImpact(1, 26, 6, Math.PI)!
    expect(b).toBeGreaterThan(2.598) // never inside the critical impact parameter
    expect(b).toBeLessThan(4.5) // the Einstein-ring radius for this geometry is about 4
  })
  it('rises to the closest-approach value then falls (inbound branch, then the wrapped branch)', () => {
    const bs: number[] = []
    for (let psi = 0.05; psi < 3.1; psi += 0.05) bs.push(bendImpact(1, 26, 8, psi)!)
    const peak = bs.indexOf(Math.max(...bs))
    expect(Math.max(...bs)).toBeLessThan(Math.sqrt(512 / 7) + 0.01) // b_p(8) = sqrt(r^3 / (r - 1))
    for (let i = 1; i <= peak; i++) expect(bs[i]).toBeGreaterThan(bs[i - 1] - 1e-3)
    for (let i = peak + 1; i < bs.length; i++) expect(bs[i]).toBeLessThan(bs[i - 1] + 1e-3)
  })
  it('reports null when unsupported (tiny gravity, point at the camera)', () => {
    expect(bendImpact(0.01, 26, 8, 1)).toBeNull()
    expect(bendImpact(1, 26, 26, 1)).toBeNull()
  })
  it('bentProject equals the straight projection when bending is off', () => {
    const p: [number, number, number] = [3, 2, -4]
    const a = bentProject(DEFAULT_ORBIT, view, H, p, 0)!
    const s = projectStar(DEFAULT_ORBIT, view, p, 1, H)!
    expect(a.x).toBeCloseTo(s.cx, 6)
    expect(a.y).toBeCloseTo(s.cy, 6)
  })
})

// ---- registration: re-run the shader's ray loop ----

/** One camera ray through screen point (x, y) CSS px (y up from the bottom) exactly as the shader marches it; returns the first disk-plane crossing. */
function shaderFirstCrossing(
  o: Orbit,
  x: number,
  y: number,
  g = 1,
  steps = 300,
): { r: number; theta: number; p: number[] } | null {
  const { pos, fwd, right, up } = cameraBasis(o)
  const half = 0.5 * H
  const u = (x - view.cx) / half
  const v = (y - (H - view.cy)) / half
  let d = [0, 1, 2].map((i) => fwd[i] + (u * right[i] + v * up[i]) * view.tanHalf)
  const dl = Math.hypot(d[0], d[1], d[2])
  d = d.map((c) => c / dl)
  let p = [...pos]
  const vel = [...d]
  const cr = [p[1] * vel[2] - p[2] * vel[1], p[2] * vel[0] - p[0] * vel[2], p[0] * vel[1] - p[1] * vel[0]]
  const h2 = cr[0] ** 2 + cr[1] ** 2 + cr[2] ** 2
  for (let i = 0; i < steps; i++) {
    const r = Math.hypot(p[0], p[1], p[2])
    const dt = Math.min(1.2, Math.max(0.03, (0.06 * r * r) / (r + 4)))
    const prev = p
    const k = (-1.5 * g * h2) / Math.pow(r, 5)
    for (let c = 0; c < 3; c++) vel[c] += k * p[c] * dt
    p = [p[0] + vel[0] * dt, p[1] + vel[1] * dt, p[2] + vel[2] * dt]
    if (prev[1] * p[1] < 0) {
      const t = prev[1] / (prev[1] - p[1])
      const hit = [0, 1, 2].map((c) => prev[c] + (p[c] - prev[c]) * t)
      return { r: Math.hypot(hit[0], hit[2]), theta: Math.atan2(hit[2], hit[0]), p: hit }
    }
    if (Math.hypot(...p) < 1) return null
    if (r > 60 && p[0] * vel[0] + p[1] * vel[1] + p[2] * vel[2] > 0) return null
  }
  return null
}

/** Worst distance (r_s, in the disk plane) between a disk particle and where the shader's ray for its apparent position meets the plane. */
function registrationError(o: Orbit, radius: number, n = 72) {
  let worst = 0
  let worstR = 0
  let checked = 0
  for (let i = 0; i < n; i++) {
    const th = ((i + 0.37) / n) * 2 * Math.PI
    const P = [radius * Math.cos(th), 0, radius * Math.sin(th)]
    const q = bentProject(o, view, H, P, 1)
    if (!q || q.b === null) continue
    const hit = shaderFirstCrossing(o, q.x, q.y)
    if (!hit) {
      worst = Infinity
      continue
    }
    checked++
    const err = Math.hypot(hit.p[0] - P[0], hit.p[2] - P[2])
    worst = Math.max(worst, err)
    worstR = Math.max(worstR, Math.abs(hit.r - radius))
  }
  return { worst, worstR, checked }
}

describe('registration with the shader (disk plane, r = 6)', () => {
  // The bound is in r_s on the disk plane; 1 r_s is about 35 screen px at the default camera, so 0.1 r_s is under 4 px.
  const BOUND = 0.15
  it('default camera', () => {
    const e = registrationError(DEFAULT_ORBIT, 6)
    console.log('reg default r6', e.worst.toFixed(4))
    expect(e.checked).toBeGreaterThan(60)
    expect(e.worst).toBeLessThan(BOUND)
    expect(e.worstR).toBeLessThan(BOUND)
  })
  it('camera at elevation 0.5', () => {
    const e = registrationError({ az: 0.6, el: 0.5, dist: 26 }, 6)
    console.log('reg el0.5 r6', e.worst.toFixed(4))
    expect(e.checked).toBeGreaterThan(60)
    expect(e.worst).toBeLessThan(BOUND)
  })
  it('other radii and distances', () => {
    for (const [o, r] of [
      [{ az: 0, el: 0.13, dist: 26 }, 4],
      [{ az: 0, el: 0.13, dist: 26 }, 10],
      [{ az: 1, el: 0.9, dist: 14 }, 6],
      [{ az: 0, el: 0.3, dist: 45 }, 8],
    ] as [Orbit, number][]) {
      const e = registrationError(o, r)
      console.log('reg', JSON.stringify(o), r, e.worst.toFixed(4), e.worstR.toFixed(4))
      expect(e.worst).toBeLessThan(BOUND)
    }
  })
})
