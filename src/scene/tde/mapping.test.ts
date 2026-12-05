/**
 * Tests for the sim -> scene mapping: proper rotation (never a mirror), prograde with the shader's disk, the start
 * position at the default camera, and the Float32 bulk version agreeing with the single-point one.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_ORBIT } from '../camera'
import { projectStar, SHADOW_B, STAR_RADIUS } from '../starPlacement'
import { computeView } from '../view'
import { DEG, mapPositions, simToScene, START_PHI, TILT, yawForStart, type Mapping } from './mapping'
import { START_DISTANCE, STAR_PARAMS, TdeShow } from './tdeShow'
import { TdeSim } from '../../physics/tdeSim'

const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const map = (v: number[], m: Mapping) => {
  const o = [0, 0, 0]
  simToScene(v[0], v[1], v[2], m, o)
  return o
}

describe('simToScene', () => {
  const m: Mapping = { yaw: 1.1, tilt: 10 * DEG }

  it('is a proper rotation: lengths kept, determinant +1', () => {
    const e = [map([1, 0, 0], m), map([0, 1, 0], m), map([0, 0, 1], m)]
    for (const v of e) expect(Math.hypot(v[0], v[1], v[2])).toBeCloseTo(1, 12)
    const c = cross(e[0], e[1])
    expect(c[0] * e[2][0] + c[1] * e[2][1] + c[2] * e[2][2]).toBeCloseTo(1, 12) // (e1 x e2) . e3 = det
    for (const [i, j] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ])
      expect(e[i][0] * e[j][0] + e[i][1] * e[j][1] + e[i][2] * e[j][2]).toBeCloseTo(0, 12)
  })

  it('with no yaw and no tilt: the orbit normal (sim +z) becomes scene +y (the disk normal)', () => {
    const n = map([0, 0, 1], { yaw: 0, tilt: 0 })
    expect(n[0]).toBeCloseTo(0, 12)
    expect(n[1]).toBeCloseTo(1, 12)
    expect(n[2]).toBeCloseTo(0, 12)
  })

  it('the bulk Float32 mapping equals the single-point one', () => {
    const sim = new Float64Array([1, 2, 3, -4, 5, 0.5])
    const out = new Float32Array(6)
    mapPositions(sim, 2, m, out)
    for (let i = 0; i < 2; i++) {
      const p = map([sim[3 * i], sim[3 * i + 1], sim[3 * i + 2]], m)
      for (let k = 0; k < 3; k++) expect(out[3 * i + k]).toBeCloseTo(p[k], 5)
    }
  })

  it('yawForStart puts the point at the requested azimuth atan2(z, x) (the tilt keeps x and only moves y and z a bit)', () => {
    const yaw = yawForStart([-10, -24, 0.3], -2)
    const p = map([-10, -24, 0.3], { yaw, tilt: 0 })
    expect(Math.atan2(p[2], p[0])).toBeCloseTo(-2, 10)
  })
})

describe('the star in the scene', () => {
  const sim = new TdeSim(20, STAR_PARAMS, 1)
  const m: Mapping = { yaw: yawForStart(sim.centre), tilt: TILT }

  it('the orbit lies in the disk plane: tilt of 3 degrees at most', () => {
    expect(Math.abs(TILT)).toBeLessThanOrEqual(3 * DEG)
    const n = map([0, 0, 1], m) // orbit normal
    expect(n[1]).toBeGreaterThan(Math.cos(3 * DEG) - 1e-9)
  })

  it('starts at its apoapsis, 20 r_s out, behind and to the right of the hole (z < 0), near the START_PHI azimuth', () => {
    const p = map(Array.from(sim.centre), m)
    expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(START_DISTANCE, 0)
    expect(Math.atan2(p[2], p[0])).toBeCloseTo(START_PHI, 1)
    expect(p[2]).toBeLessThan(-5)
    expect(p[0]).toBeGreaterThan(5)
  })

  it('moves prograde with the disk: angular momentum along +y, azimuth atan2(z, x) decreasing (the shader pattern phi + t*omega)', () => {
    const r = map(Array.from(sim.centre), m)
    const v = map(Array.from(sim.ghost.subarray(3, 6)), m)
    const L = cross(r, v)
    expect(L[1]).toBeGreaterThan(0)
    expect(L[1] / Math.hypot(L[0], L[1], L[2])).toBeGreaterThan(Math.cos(TILT) - 1e-3)
    const h = 1e-3
    expect(Math.atan2(r[2] + h * v[2], r[0] + h * v[0])).toBeLessThan(Math.atan2(r[2], r[0]))
  })
})

describe('the star path on screen at the default camera (bound orbit, four passes)', () => {
  // Ghost (star centre) path in the sim frame over the show, sampled at the key frames, while the star still has mass.
  const show = new TdeShow(300, 1)
  const rec: { t: number; g: number[]; bound: number; orbit: number }[] = []
  for (let f = show.next(); f; f = show.next())
    rec.push({ t: f.t, g: Array.from(show.sim.ghost.slice(0, 3)), bound: f.bound, orbit: f.orbitCount })
  const m: Mapping = { yaw: yawForStart(rec[0].g, START_PHI), tilt: TILT }
  const alive = rec.filter((r) => r.bound >= 0.02)

  for (const [w, h] of [
    [1440, 900], // 16:10 desktop
    [390, 844], // 9:19 phone
  ]) {
    const view = computeView(w, h, 'sandbox')
    // shadow radius on screen: critical impact parameter 2.598 seen from the default distance
    const shadowPx = (SHADOW_B / Math.sqrt(DEFAULT_ORBIT.dist ** 2 - SHADOW_B ** 2)) * ((0.5 * h) / view.tanHalf)
    const discs = alive.map((r, i) => {
      const p = [0, 0, 0]
      simToScene(r.g[0], r.g[1], r.g[2], m, p)
      const dt = i > 0 ? r.t - alive[i - 1].t : 0
      return { r, dt, z: p[2], d: projectStar(DEFAULT_ORBIT, view, p as [number, number, number], STAR_RADIUS, h)! }
    })

    it(`${w}x${h}: the star starts on the right and its disc centre is on screen for at least 95% of the time it exists`, () => {
      expect(discs[0].d.cx).toBeGreaterThan(view.cx) // comes in from the right side
      let inside = 0
      let total = 0
      for (const { d, dt } of discs) {
        const margin = 0.3 * d.radiusPx
        total += dt
        if (d.cx > margin && d.cx < w - margin && d.cy > margin && d.cy < h - margin) inside += dt
      }
      expect(inside / total).toBeGreaterThan(0.95)
    })

    it(`${w}x${h}: each front crossing (z > 0, hiding the shadow) is short: no run longer than 1.5 s, 5 s in total (behind the hole is fine)`, () => {
      let run = 0
      let maxRun = 0
      let total = 0
      for (const { z, d, dt } of discs) {
        const hides = z > 0 && Math.hypot(d.cx - view.cx, d.cy - (h - view.cy)) < 0.8 * (d.radiusPx + shadowPx)
        if (hides) {
          run += dt
          total += dt
          maxRun = Math.max(maxRun, run)
        } else run = 0
      }
      expect(maxRun).toBeLessThan(1.5)
      expect(total).toBeLessThan(5)
    })

    it(`${w}x${h}: screen position table (every 2 s of show time up to 22 s, px from the top-left, radius in px)`, () => {
      const table: string[] = []
      for (let t = 0; t <= 22; t += 2) {
        const k = discs.find((x) => x.r.t >= t) ?? discs[discs.length - 1] // after the star is gone: its last position
        table.push(
          `${t}s (${Math.round(k.d.cx)}, ${Math.round(h - k.d.cy)}) r${Math.round(k.d.radiusPx)} orbit${k.r.orbit}`,
        )
      }
      expect(table).toHaveLength(12)
      for (const { d } of discs) expect(d?.radiusPx).toBeGreaterThan(0) // never behind the camera
      console.info(`${w}x${h}: ${table.join(' | ')}`)
    })
  }
})
