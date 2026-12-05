/** Tests for the show clock: monotonic, continuous (also in its slope), and long enough for the physics. */

import { describe, expect, it } from 'vitest'
import { GM } from '../../physics/tdeSim'
import { fadeAt, FADE_START, RATE_KNOTS, SHOW_DURATION, simRateAt, simTimeAt, TOTAL_SIM_TIME } from './schedule'

describe('show clock', () => {
  const grid = Array.from({ length: 2501 }, (_, i) => (i / 2500) * SHOW_DURATION)

  it('starts at 0 and strictly increases (every rate is positive)', () => {
    expect(simTimeAt(0)).toBe(0)
    for (const [, r] of RATE_KNOTS) expect(r).toBeGreaterThan(0)
    for (let i = 1; i < grid.length; i++) expect(simTimeAt(grid[i])).toBeGreaterThan(simTimeAt(grid[i - 1]))
  })

  it('is continuous, and its derivative is the (continuous) rate', () => {
    for (let i = 1; i < grid.length - 1; i++) {
      const h = 1e-4
      const slope = (simTimeAt(grid[i] + h) - simTimeAt(grid[i] - h)) / (2 * h)
      expect(slope).toBeCloseTo(simRateAt(grid[i]), 1)
      expect(Math.abs(simRateAt(grid[i] + 1e-6) - simRateAt(grid[i]))).toBeLessThan(1e-3) // no jump in the rate
    }
  })

  it('is hurled in fast, slows through periapsis and the tear (show 5 to 11 s), then speeds up', () => {
    for (const t of [5, 7, 9, 11]) expect(simRateAt(t)).toBeLessThanOrEqual(11 + 1e-9)
    expect(simRateAt(3.5)).toBeGreaterThan(1.5 * simRateAt(8))
    expect(simRateAt(27)).toBeGreaterThan(5 * simRateAt(8))
  })

  it('the fade is a smoothstep: 0 before FADE_START, 1 at the end, monotonic, zero slope at both ends', () => {
    expect(fadeAt(0)).toBe(0)
    expect(fadeAt(FADE_START)).toBe(0)
    expect(fadeAt(SHOW_DURATION)).toBe(1)
    let prev = 0
    for (let t = FADE_START; t <= SHOW_DURATION; t += 0.05) {
      expect(fadeAt(t)).toBeGreaterThanOrEqual(prev)
      prev = fadeAt(t)
    }
    expect(fadeAt(FADE_START + 0.01)).toBeLessThan(1e-3)
    expect(1 - fadeAt(SHOW_DURATION - 0.01)).toBeLessThan(1e-3)
    expect(FADE_START).toBeLessThan(SHOW_DURATION - 3) // a fade window of several seconds
  })

  it('covers periapsis, the first return of the most-bound debris, and disk formation in sim time', () => {
    // Star: R = 3.9, M/m = 27 -> r_t = 11.7, beta = 1.8 -> periapsis at about sim time 70 (start 18 r_s out; show about 4 s) (measured, tdeShow.test.ts).
    // Rees: the most-bound debris has energy ~ -GM R / r_t^2, and returns after 2 pi GM (-2 e)^(-3/2).
    const rt = 3 * 3.9
    const eMin = (GM * 3.9) / (rt * rt)
    const firstReturn = 2 * Math.PI * GM * Math.pow(2 * eMin, -1.5)
    expect(TOTAL_SIM_TIME).toBeGreaterThan(70 + firstReturn)
    expect(TOTAL_SIM_TIME).toBeGreaterThan(70 + 500) // and the disk has had several orbits to settle
  })
})
