/**
 * Tests for the scale ladder against known sizes: the Sun's horizon about 3 km, the Earth's about 9 mm, a black hole
 * with the mean density of water at about 1.4e8 Suns (the literature value), and the comparison picker.
 */

import { describe, expect, it } from 'vitest'
import { schwarzschildRadius } from '../../physics/blackHole'
import { M_SUN, M_EARTH } from '../../physics/constants'
import { WATER_DENSITY, earthLog, massFromLog, meanDensity, nearestReference, shadowDiameter } from './scaleLadderModel'

describe('horizon sizes', () => {
  it('Sun: about 3 km', () => expect(schwarzschildRadius(M_SUN)).toBeCloseTo(2953, -1))
  it('Earth: about 9 mm', () => expect(schwarzschildRadius(M_EARTH) * 1000).toBeCloseTo(8.87, 1))
  it('earthLog really is the Earth mass', () => expect(massFromLog(earthLog) / M_EARTH).toBeCloseTo(1, 9))
})

describe('meanDensity', () => {
  it('falls as 1/M²: 10x the mass is 100x less dense', () =>
    expect(meanDensity(M_SUN) / meanDensity(10 * M_SUN)).toBeCloseTo(100, 6))
  it('a black hole of about 1.4e8 Suns is as dense as water (the known crossover)', () => {
    const m = Math.sqrt(1e3 / WATER_DENSITY) * 1.4e8 * M_SUN
    const ratio = meanDensity(m) / WATER_DENSITY
    expect(ratio).toBeGreaterThan(0.85)
    expect(ratio).toBeLessThan(1.15)
  })
  it('a Sun-mass black hole is ridiculously dense: about 2e19 kg/m³', () => {
    expect(Math.log10(meanDensity(M_SUN))).toBeCloseTo(19.3, 0)
  })
})

describe('shadowDiameter', () => {
  it('is 3√3 horizon radii (about 5.2)', () =>
    expect(shadowDiameter(M_SUN) / schwarzschildRadius(M_SUN)).toBeCloseTo(5.196, 3))
})

describe('nearestReference', () => {
  it('picks the reference closest in ratio', () => {
    expect(nearestReference(6.4e6).id).toBe('earth')
    expect(nearestReference(1.4e9).id).toBe('sun') // 2x the Sun's radius
    expect(nearestReference(3e11).id).toBe('earthOrbit') // 2 AU
    expect(nearestReference(3e12).id).toBe('neptuneOrbit') // 20 AU
  })
  it('the ratio is r / reference', () => {
    expect(nearestReference(1.2e7).ratio).toBeCloseTo(1.2e7 / 6.371e6, 9)
  })
})
