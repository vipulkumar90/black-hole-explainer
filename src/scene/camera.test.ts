/**
 * Tests for the orbit camera math: limits, angle wrapping, zoom bounds, and smooth easing.
 */

import { describe, expect, it } from 'vitest'
import {
  clampOrbit,
  DEFAULT_ORBIT,
  DIST_MAX,
  DIST_MIN,
  EL_LIMIT,
  orbitFromDrag,
  orbitsClose,
  stepTowards,
  wrapAngle,
  zoomBy,
  type Orbit,
} from './camera'

describe('wrapAngle', () => {
  it.each([
    [0, 0],
    [Math.PI / 2, Math.PI / 2],
    [3 * Math.PI, -Math.PI],
    [-3 * Math.PI, -Math.PI],
    [2 * Math.PI + 0.5, 0.5],
  ])('wrapAngle(%f) = %f', (a, expected) => expect(wrapAngle(a)).toBeCloseTo(expected, 10))
  it('always lands in [-π, π)', () => {
    for (let a = -20; a <= 20; a += 0.37) {
      const w = wrapAngle(a)
      expect(w).toBeGreaterThanOrEqual(-Math.PI)
      expect(w).toBeLessThan(Math.PI)
    }
  })
})

describe('clampOrbit', () => {
  it('limits elevation to ±EL_LIMIT', () => {
    expect(clampOrbit({ az: 0, el: 3, dist: 20 }).el).toBe(EL_LIMIT)
    expect(clampOrbit({ az: 0, el: -3, dist: 20 }).el).toBe(-EL_LIMIT)
  })
  it('limits distance to [DIST_MIN, DIST_MAX]', () => {
    expect(clampOrbit({ az: 0, el: 0, dist: 1 }).dist).toBe(DIST_MIN)
    expect(clampOrbit({ az: 0, el: 0, dist: 1e6 }).dist).toBe(DIST_MAX)
  })
  it('replaces NaN / Infinity with defaults instead of propagating them', () => {
    const o = clampOrbit({ az: Number.NaN, el: Infinity, dist: Number.NaN })
    expect(o).toEqual({ az: DEFAULT_ORBIT.az, el: DEFAULT_ORBIT.el, dist: DEFAULT_ORBIT.dist })
  })
})

describe('orbitFromDrag', () => {
  it('drag right turns the camera to negative azimuth; drag up lowers it below the disk', () => {
    const o = orbitFromDrag({ az: 0, el: 0, dist: 20 }, 100, -50, 0.01)
    expect(o.az).toBeCloseTo(-1, 10)
    expect(o.el).toBeCloseTo(-0.5, 10)
  })
  it('cannot drag past the pole', () => {
    expect(orbitFromDrag({ az: 0, el: 1.4, dist: 20 }, 0, 10_000).el).toBe(EL_LIMIT)
  })
})

describe('zoomBy', () => {
  it('scales distance and respects bounds', () => {
    expect(zoomBy({ az: 0, el: 0, dist: 20 }, 0.5).dist).toBe(10)
    expect(zoomBy({ az: 0, el: 0, dist: 20 }, 0.01).dist).toBe(DIST_MIN)
    expect(zoomBy({ az: 0, el: 0, dist: 50 }, 10).dist).toBe(DIST_MAX)
  })
  it('ignores invalid factors', () => {
    const o: Orbit = { az: 0, el: 0, dist: 20 }
    expect(zoomBy(o, 0).dist).toBe(20)
    expect(zoomBy(o, -2).dist).toBe(20)
    expect(zoomBy(o, Number.NaN).dist).toBe(20)
  })
})

describe('stepTowards', () => {
  const a: Orbit = { az: 0, el: 0, dist: 20 }
  const b: Orbit = { az: 1, el: 0.5, dist: 40 }
  it('returns current unchanged when dt is 0 or negative (no NaN)', () => {
    expect(stepTowards(a, b, 0)).toEqual(a)
    expect(stepTowards(a, b, -1)).toEqual(a)
  })
  it('moves part of the way, then converges', () => {
    const one = stepTowards(a, b, 1 / 60)
    expect(one.dist).toBeGreaterThan(20)
    expect(one.dist).toBeLessThan(40)
    let o = a
    for (let i = 0; i < 300; i++) o = stepTowards(o, b, 1 / 60)
    expect(orbitsClose(o, b)).toBe(true)
  })
  it('is frame-rate independent: 2 steps of dt ≈ 1 step of 2·dt', () => {
    const twoSmall = stepTowards(stepTowards(a, b, 0.01), b, 0.01)
    const oneBig = stepTowards(a, b, 0.02)
    expect(twoSmall.dist).toBeCloseTo(oneBig.dist, 6)
  })
  it('eases azimuth the short way round (179° → -179° goes through 180°, not 0°)', () => {
    const from: Orbit = { az: Math.PI - 0.02, el: 0, dist: 20 }
    const to: Orbit = { az: -Math.PI + 0.02, el: 0, dist: 20 }
    const mid = stepTowards(from, to, 0.05)
    expect(Math.abs(mid.az)).toBeGreaterThan(Math.PI - 0.03)
  })
})
