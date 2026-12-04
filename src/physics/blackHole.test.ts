/**
 * Unit tests for the physics module. Each test checks a formula against a known real-world value
 * (e.g. the Sun's event horizon is about 2.95 km), using relative error so huge and tiny numbers both work.
 */

import { describe, expect, it } from 'vitest'
import {
  escapeVelocity,
  evaporationTime,
  farAwayTime,
  hawkingTemperature,
  photonSphereRadius,
  remnantForStar,
  schwarzschildRadius,
  solarMasses,
  tidalAcceleration,
  timeDilationFactor,
} from './blackHole'
import { C, M_EARTH, M_SUN, R_EARTH, YEAR } from './constants'

/** Relative-error assertion: toBeCloseTo's decimal digits are meaningless at 1e-3 or 1e67. */
const expectRel = (actual: number, expected: number, tol = 1e-3) =>
  expect(Math.abs(actual - expected) / Math.abs(expected)).toBeLessThan(tol)

describe('schwarzschildRadius', () => {
  it('Sun ≈ 2.953 km', () => expectRel(schwarzschildRadius(M_SUN), 2953.25))
  it('Earth ≈ 8.87 mm', () => expectRel(schwarzschildRadius(M_EARTH), 8.87e-3, 2e-3))
  it('scales linearly with mass', () =>
    expectRel(schwarzschildRadius(10 * M_SUN), 10 * schwarzschildRadius(M_SUN), 1e-12))
  it('rejects non-positive mass', () => {
    expect(() => schwarzschildRadius(0)).toThrow(RangeError)
    expect(() => schwarzschildRadius(-1)).toThrow(RangeError)
    expect(() => schwarzschildRadius(Number.NaN)).toThrow(RangeError)
  })
})

describe('escapeVelocity', () => {
  it('Earth surface ≈ 11.19 km/s', () => expectRel(escapeVelocity(M_EARTH, R_EARTH), 11_186))
  it('equals c at the Schwarzschild radius (the definition of a black hole)', () =>
    expectRel(escapeVelocity(M_SUN, schwarzschildRadius(M_SUN)), C, 1e-12))
})

describe('photonSphereRadius', () => {
  it('is 1.5 r_s', () => expectRel(photonSphereRadius(M_SUN), 1.5 * schwarzschildRadius(M_SUN), 1e-12))
})

describe('timeDilationFactor', () => {
  const rs = schwarzschildRadius(M_SUN)
  it('is √½ at r = 2 r_s', () => expectRel(timeDilationFactor(M_SUN, 2 * rs), Math.SQRT1_2, 1e-12))
  it('approaches 1 far away', () => expect(timeDilationFactor(M_SUN, 1e6 * rs)).toBeGreaterThan(0.999_999))
  it('is 0 at and inside the horizon (guarded, never NaN)', () => {
    expect(timeDilationFactor(M_SUN, rs)).toBe(0)
    expect(timeDilationFactor(M_SUN, 0.5 * rs)).toBe(0)
  })
  it('is monotonic: closer means slower', () => {
    const a = timeDilationFactor(M_SUN, 1.1 * rs)
    const b = timeDilationFactor(M_SUN, 1.5 * rs)
    const c = timeDilationFactor(M_SUN, 3 * rs)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
  })
})

describe('farAwayTime', () => {
  const rs = schwarzschildRadius(M_SUN)
  it('1 hour at r = 2 r_s is √2 hours far away', () =>
    expectRel(farAwayTime(3600, M_SUN, 2 * rs), 3600 * Math.SQRT2, 1e-12))
  it('is Infinity at the horizon', () => expect(farAwayTime(3600, M_SUN, rs)).toBe(Infinity))
})

describe('tidalAcceleration', () => {
  it('matches 2GML/r³ for a 2 m person 100 km from 10 M☉', () =>
    expectRel(tidalAcceleration(solarMasses(10), 1e5, 2), 5.3086e6, 1e-3))
  it('is gentle at the horizon of a supermassive black hole (Sgr A*, 4.3e6 M☉)', () => {
    const m = solarMasses(4.3e6)
    expect(tidalAcceleration(m, schwarzschildRadius(m), 2)).toBeLessThan(10) // < 1 g
  })
  it('is lethal at the horizon of a stellar black hole (10 M☉)', () => {
    const m = solarMasses(10)
    expect(tidalAcceleration(m, schwarzschildRadius(m), 2)).toBeGreaterThan(1e7)
  })
})

describe('Hawking radiation', () => {
  it('solar-mass temperature ≈ 6.17e-8 K', () => expectRel(hawkingTemperature(M_SUN), 6.17e-8, 5e-3))
  it('is inversely proportional to mass', () =>
    expectRel(hawkingTemperature(2 * M_SUN), hawkingTemperature(M_SUN) / 2, 1e-12))
  it('solar-mass evaporation ≈ 2.1e67 years', () => expectRel(evaporationTime(M_SUN) / YEAR, 2.1e67, 0.05))
})

describe('remnantForStar', () => {
  it.each([
    [1, 'white-dwarf'],
    [7.9, 'white-dwarf'],
    [8, 'neutron-star'],
    [20, 'neutron-star'],
    [25, 'black-hole'],
    [60, 'black-hole'],
  ] as const)('%d M☉ → %s', (m, expected) => expect(remnantForStar(m)).toBe(expected))
})
