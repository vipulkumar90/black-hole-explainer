/**
 * Tests for the orbit camera math: limits, angle wrapping, zoom bounds, and smooth easing.
 */

import { describe, expect, it } from 'vitest'
import {
  capWheelFactor,
  clampOrbit,
  DEFAULT_ORBIT,
  DIST_MAX,
  DIST_MIN,
  EL_LIMIT,
  glideTowards,
  orbitFromDrag,
  wheelZoomFactor,
  WHEEL_MAX_STEP,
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

describe('wheel zoom (one notch must be a small step on every device)', () => {
  it('one notch of 100 px is about 6%, in the right direction', () => {
    expect(wheelZoomFactor(100)).toBeCloseTo(1.062, 2)
    expect(wheelZoomFactor(-100)).toBeCloseTo(1 / 1.062, 2)
    expect(wheelZoomFactor(120)).toBeLessThan(1.08)
  })
  it('one huge event is capped at two notches', () => {
    expect(wheelZoomFactor(400)).toBe(wheelZoomFactor(200))
    expect(wheelZoomFactor(-5000)).toBe(wheelZoomFactor(-200))
    expect(wheelZoomFactor(400)).toBeLessThan(1.14)
  })
  it('lines (Firefox) match pixels: 3 lines is about one notch', () => {
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(wheelZoomFactor(100, 0), 2)
  })
  it('bad numbers do nothing', () => {
    expect(wheelZoomFactor(NaN)).toBe(1)
    expect(wheelZoomFactor(Infinity)).toBe(1)
    expect(wheelZoomFactor(0)).toBe(1)
  })
  it('a burst in one frame is capped, in both directions', () => {
    let f = 1
    for (let i = 0; i < 20; i++) f *= wheelZoomFactor(100)
    expect(capWheelFactor(f)).toBeCloseTo(1 + WHEEL_MAX_STEP, 10)
    expect(capWheelFactor(1 / f)).toBeCloseTo(1 / (1 + WHEEL_MAX_STEP), 10)
    expect(capWheelFactor(1.03)).toBe(1.03)
  })
  it('never leaves the distance range, however long you scroll', () => {
    let o: Orbit = { ...DEFAULT_ORBIT }
    for (let i = 0; i < 500; i++) o = zoomBy(o, capWheelFactor(wheelZoomFactor(-300)))
    expect(o.dist).toBe(DIST_MIN)
    for (let i = 0; i < 500; i++) o = zoomBy(o, capWheelFactor(wheelZoomFactor(300)))
    expect(o.dist).toBe(DIST_MAX)
  })
})

describe('the slow camera glide of the star show', () => {
  const from: Orbit = { az: 3, el: 0.1, dist: 20 }
  const to: Orbit = { az: -3, el: 0.6, dist: 40 }
  const run = (fps: number, seconds: number) => {
    let s = { orbit: from, vel: { az: 0, el: 0, dist: 0 } }
    const path = [s.orbit]
    for (let i = 0; i < fps * seconds; i++) {
      s = glideTowards(s.orbit, to, s.vel, 1 / fps, 0.8)
      path.push(s.orbit)
    }
    return path
  }
  it('arrives without overshooting, and takes the short way round', () => {
    const path = run(60, 15)
    expect(orbitsClose(path[path.length - 1], to, 1e-2)).toBe(true)
    expect(Math.max(...path.map((o) => o.dist))).toBeLessThanOrEqual(to.dist)
    expect(Math.min(...path.map((o) => Math.abs(o.az)))).toBeGreaterThan(2.9)
  })
  it('is the same move at any frame rate', () => {
    expect(run(30, 3)[90].dist).toBeCloseTo(run(60, 3)[180].dist, 6)
  })
  it('starts and changes direction without a jerk', () => {
    const first = glideTowards(from, to, { az: 0, el: 0, dist: 0 }, 1 / 60, 0.8)
    expect(first.orbit.dist - from.dist).toBeLessThan(0.01)
    const turned = glideTowards(from, { ...to, dist: 5 }, { az: 0, el: 0, dist: 6 }, 1 / 60, 0.8)
    expect(turned.orbit.dist).toBeGreaterThan(from.dist) // still carried onward for a moment
  })

  it('taking over from the star show, further back than the usual limit, does not jump closer', () => {
    const far = { az: 0, el: 0.4, dist: 92 }
    expect(orbitFromDrag(far, 10, 0).dist).toBe(92)
    expect(zoomBy(far, 1.1).dist).toBe(92)
    expect(zoomBy(far, 0.9).dist).toBeCloseTo(82.8)
  })
})
