/**
 * Chapter 7 maths: the quoted figures (≈1.9×10⁷ g at a 10-Sun horizon, ≈1×10⁻⁴ g at Sgr A*'s) and the 1/r³ falloff.
 */

import { describe, expect, it } from 'vitest'
import { HOLES, stretchInG, stretchStage } from './fallingData'

const mass = (id: string) => HOLES.find((h) => h.id === id)!.mass

describe('stretchInG', () => {
  it('a 10-Sun black hole stretches you by ~1.9e7 g at the horizon', () => {
    expect(stretchInG(mass('stellar'), 1) / 1e7).toBeCloseTo(1.89, 1)
  })
  it('Sgr A* barely does: ~1e-4 g at the horizon', () => {
    expect(stretchInG(mass('sgrA'), 1)).toBeCloseTo(1.02e-4, 6)
  })
  it('falls off as 1/x³', () => {
    expect(stretchInG(mass('stellar'), 2)).toBeCloseTo(stretchInG(mass('stellar'), 1) / 8, 2)
  })
  it('you need to stay several hundred (~570) horizon radii from a 10-Sun hole to feel under 0.1 g', () => {
    expect(stretchInG(mass('stellar'), 1000)).toBeLessThan(0.1)
    expect(stretchInG(mass('stellar'), 100)).toBeGreaterThan(0.1)
  })
})

describe('stretchStage', () => {
  it('splits into gentle / harsh / deadly', () => {
    expect(stretchStage(1e-4)).toBe('gentle')
    expect(stretchStage(5)).toBe('harsh')
    expect(stretchStage(1.9e7)).toBe('deadly')
  })
})
