/**
 * Tests for the sim -> scene mapping: proper rotation (never a mirror), prograde with the shader's disk, the start
 * position at the default camera, and the Float32 bulk version agreeing with the single-point one.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_ORBIT } from '../camera'
import { projectStar } from '../starPlacement'
import { computeView } from '../view'
import { DEG, mapPositions, simToScene, START_PHI, TILT, yawForStart, type Mapping } from './mapping'
import { STAR_PARAMS } from './tdeShow'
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

  it('starts 26 r_s out, behind and to the left of the hole, and on screen at the default camera, upper left', () => {
    const p = map(Array.from(sim.centre), m)
    expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(26, 0)
    expect(Math.atan2(p[2], p[0])).toBeCloseTo(START_PHI, 1) // (the tilt moves it by under half a degree)
    expect(p[0]).toBeLessThan(-10)
    expect(p[2]).toBeLessThan(-10)
    expect(p[1]).toBeGreaterThan(1) // a little above the disk plane (the orbit is tilted)
    const view = computeView(1200, 800, 'sandbox')
    const d = projectStar(DEFAULT_ORBIT, view, p as [number, number, number], 3.9, 800)!
    expect(d).not.toBeNull()
    expect(d.cx).toBeGreaterThan(0)
    expect(d.cx).toBeLessThan(view.cx) // left of the hole
    expect(d.cy).toBeGreaterThan(800 - view.cy) // above it (y up)
    expect(d.cy).toBeLessThan(800)
  })

  it('moves prograde with the disk: angular momentum along +y, azimuth atan2(z, x) decreasing', () => {
    const r = map(Array.from(sim.centre), m)
    const v = map(Array.from(sim.ghost.subarray(3, 6)), m)
    const L = cross(r, v)
    expect(L[1]).toBeGreaterThan(0)
    expect(L[1] / Math.hypot(L[0], L[1], L[2])).toBeGreaterThan(Math.cos(TILT) - 1e-3) // tilted by TILT, not more
    // a short step along the velocity: the azimuth must decrease (the shader's disk pattern moves to decreasing phi)
    const h = 1e-3
    const phi0 = Math.atan2(r[2], r[0])
    const phi1 = Math.atan2(r[2] + h * v[2], r[0] + h * v[0])
    expect(phi1).toBeLessThan(phi0)
  })
})
