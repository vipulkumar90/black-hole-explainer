/**
 * Checks the numbers quoted in Chapter 3's preset descriptions against the physics.
 */

import { describe, expect, it } from 'vitest'
import { schwarzschildRadius } from '../physics/blackHole'
import { R_SUN } from '../physics/constants'
import { HORIZON_MAX_KG, HORIZON_MIN_KG, HORIZON_PRESETS } from './horizonData'

const radius = (id: string) => schwarzschildRadius(HORIZON_PRESETS.find((p) => p.id === id)!.mass)
const AU = 1.495978707e11

describe('Chapter 3 preset claims', () => {
  it('a 1,500 kg car has a horizon of ~2.2e-24 m, hundreds of millions of times smaller than a proton', () => {
    expect(radius('car')).toBeCloseTo(2.23e-24, 26)
    expect(8.4e-16 / radius('car')).toBeGreaterThan(1e8) // proton radius ~0.84 fm
    expect(8.4e-16 / radius('car')).toBeLessThan(1e9)
  })
  it('Earth: radius 8.87 mm, so ~1.8 cm across, a little narrower than a 20 mm 1-yen coin', () => {
    expect(radius('earth') * 1e3).toBeCloseTo(8.87, 1)
    expect(radius('earth') * 2 * 1e3).toBeLessThan(20)
    expect(radius('earth') * 2 * 1e3).toBeGreaterThan(17)
  })
  it('the Sun: radius 2.95 km, about 6 km across', () => {
    expect(radius('sun') / 1e3).toBeCloseTo(2.95, 2)
    expect((2 * radius('sun')) / 1e3).toBeCloseTo(5.9, 1)
  })
  it("Sgr A*: ~18 solar radii and well inside Mercury's orbit (0.31 AU at its closest)", () => {
    expect(radius('sgrA') / R_SUN).toBeCloseTo(18.3, 0)
    expect(radius('sgrA') / AU).toBeLessThan(0.31)
  })
  it('the slider range covers every preset, in increasing order', () => {
    const m = HORIZON_PRESETS.map((p) => p.mass)
    expect([...m].sort((a, b) => a - b)).toEqual(m)
    for (const x of m) {
      expect(x).toBeGreaterThanOrEqual(HORIZON_MIN_KG)
      expect(x).toBeLessThanOrEqual(HORIZON_MAX_KG)
    }
  })
})
