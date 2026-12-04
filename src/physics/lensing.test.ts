/**
 * Tests for point-mass lensing: the Einstein radius against hand-computed values and the textbook ~1 milliarcsecond
 * for a Sun-like star, the lens equation (images satisfy it), and the magnification limits.
 */

import { describe, expect, it } from 'vitest'
import { M_SUN, PARSEC, R_SUN } from './constants'
import { einsteinRadius, imagePositions, magnification, sourcePosition, toArcseconds } from './lensing'
import { schwarzschildRadius } from './blackHole'

const expectRel = (actual: number, expected: number, tol = 1e-3) =>
  expect(Math.abs(actual - expected) / Math.abs(expected)).toBeLessThan(tol)

describe('einsteinRadius', () => {
  it('a Sun-like star 4 kpc away lensing a source at 8 kpc: about 1 milliarcsecond', () => {
    const mas = toArcseconds(einsteinRadius(M_SUN, 4000 * PARSEC, 8000 * PARSEC)) * 1000
    // hand calculation: θ² = 2·2953 m·4 kpc / (4 kpc · 8 kpc) = 5906.5 m / 8 kpc = 2.39e-17 → 4.89e-9 rad = 1.01 mas
    expectRel(mas, 1.009, 0.01)
  })
  it('a 10^11 Sun galaxy at 1 Gpc lensing a source at 2 Gpc: about 0.64 arcseconds (typical galaxy lenses are ~1")', () => {
    const arc = toArcseconds(einsteinRadius(1e11 * M_SUN, 1e9 * PARSEC, 2e9 * PARSEC))
    expectRel(arc, 0.64, 0.02)
  })
  it('scales as the square root of the mass: 4x the mass doubles the radius', () => {
    const a = einsteinRadius(M_SUN, 1e20, 3e20)
    expectRel(einsteinRadius(4 * M_SUN, 1e20, 3e20), 2 * a, 1e-12)
  })
  it('is zero-ish when the source is just behind the lens, and grows as the source moves far behind it', () => {
    const near = einsteinRadius(M_SUN, 1e20, 1.01e20)
    const far = einsteinRadius(M_SUN, 1e20, 1e22)
    expect(far).toBeGreaterThan(near)
  })
  it('rejects impossible geometry', () => {
    expect(() => einsteinRadius(0, 1, 2)).toThrow(RangeError)
    expect(() => einsteinRadius(M_SUN, 2e20, 1e20)).toThrow(RangeError) // source in front of the lens
  })
  it("agrees with the light-ray lab's deflection law: the Sun's limb bends light by 1.75 arcseconds (Eddington 1919)", () => {
    // deflection = 2 r_s / b, here b = R_sun
    expectRel(toArcseconds((2 * schwarzschildRadius(M_SUN)) / R_SUN), 1.75, 0.01)
  })
})

describe('imagePositions (lens equation β = θ − 1/θ, in units of θ_E)', () => {
  it('each image solves the lens equation', () => {
    for (const beta of [0.3, 1, 2.5]) {
      for (const theta of imagePositions(beta)) expectRel(theta - 1 / theta, beta, 1e-9)
    }
    for (const theta of imagePositions(0)) expect(theta - 1 / theta).toBeCloseTo(0, 12) // β = 0: absolute check
  })
  it('with perfect alignment the images sit at ±1 (the ring)', () => {
    const [a, b] = imagePositions(0)
    expect(a).toBeCloseTo(1, 12)
    expect(b).toBeCloseTo(-1, 12)
  })
  it('the outer image is always outside θ_E and the inner one inside', () => {
    const [outer, inner] = imagePositions(0.7)
    expect(outer).toBeGreaterThan(1)
    expect(Math.abs(inner)).toBeLessThan(1)
  })
})

describe('sourcePosition', () => {
  it('a point on the Einstein ring maps to the lens axis (β = 0): that is why the ring forms', () => {
    for (const a of [0, 1, 2.3]) {
      const [x, y] = sourcePosition(Math.cos(a), Math.sin(a))
      expect(Math.hypot(x, y)).toBeLessThan(1e-12)
    }
  })
  it('far from the lens it hardly bends: β ≈ θ', () => {
    const [x] = sourcePosition(20, 0)
    expect(x).toBeCloseTo(20 - 1 / 20, 12)
  })
  it('at the lens itself nothing is seen', () => expect(sourcePosition(0, 0)).toEqual([Infinity, Infinity]))
})

describe('magnification', () => {
  it('is infinite at perfect alignment and tends to 1 far away', () => {
    expect(magnification(0)).toBe(Infinity)
    expectRel(magnification(50), 1, 1e-3)
  })
  it('is about 1.34 at one Einstein radius (the textbook value)', () =>
    expectRel(magnification(1), 3 / Math.sqrt(5), 1e-12))
})
