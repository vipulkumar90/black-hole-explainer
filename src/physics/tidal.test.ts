/**
 * Tests for the tidal-disruption formulas, against known values: the Sun around Sgr A*, the Hills mass of about
 * 10⁸ solar masses, and the scaling laws (r_t ∝ M^(1/3), r_t/r_s ∝ M^(-2/3)).
 */

import { describe, expect, it } from 'vitest'
import { M_SUN, R_SUN } from './constants'
import { hillsMass, isDisrupted, tidalRadius, tidalRadiusInHorizons } from './tidal'

const expectRel = (actual: number, expected: number, tol = 1e-3) =>
  expect(Math.abs(actual - expected) / Math.abs(expected)).toBeLessThan(tol)

describe('tidalRadius', () => {
  it('equals the star radius when the hole has the star mass', () => expectRel(tidalRadius(M_SUN), R_SUN, 1e-12))
  it('grows as the cube root of the hole mass: 1000x the mass is 10x the radius', () =>
    expectRel(tidalRadius(1000 * M_SUN), 10 * R_SUN, 1e-12))
  it('rejects non-positive inputs', () => {
    expect(() => tidalRadius(0)).toThrow(RangeError)
    expect(() => tidalRadius(M_SUN, -1)).toThrow(RangeError)
  })
})

describe('tidalRadiusInHorizons', () => {
  it('Sun around Sgr A* (4.3 million solar masses): torn apart at about 9 horizon radii', () =>
    // r_t = 6.957e8 m * (4.3e6)^(1/3) = 1.13e11 m; r_s = 2953 m * 4.3e6 = 1.27e10 m; ratio = 8.9
    expectRel(tidalRadiusInHorizons(4.3e6 * M_SUN), 8.9, 0.02))
  it('falls as M^(-2/3): 1000x the mass gives 1/100 the ratio', () =>
    expectRel(tidalRadiusInHorizons(1000 * M_SUN) / tidalRadiusInHorizons(1e6 * M_SUN), 100, 1e-9))
})

describe('hillsMass', () => {
  it('Sun-like star: about 1.1e8 solar masses (the literature value is ~1e8)', () =>
    expectRel(hillsMass() / M_SUN, 1.14e8, 0.02))
  it('is exactly where the tidal radius equals the horizon', () =>
    expectRel(tidalRadiusInHorizons(hillsMass()), 1, 1e-9))
})

describe('isDisrupted', () => {
  it('a stellar black hole (10 solar masses) tears a Sun-like star apart, far outside its tiny horizon', () =>
    expect(isDisrupted(10 * M_SUN)).toBe(true))
  it('Sgr A* tears it apart', () => expect(isDisrupted(4.3e6 * M_SUN)).toBe(true))
  it('M87* (6.5 billion) is above the Hills mass: swallowed whole', () =>
    expect(isDisrupted(6.5e9 * M_SUN)).toBe(false))
})
