/** Tests for the show clock: monotonic, continuous (also in its slope), and long enough for the physics. */

import { describe, expect, it } from 'vitest'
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

  it('is slow motion at each periapsis passage (show 6, 12.5, 17.5, 21.5 s) and faster between them', () => {
    for (const t of [6, 12.5, 17.5, 21.5]) expect(simRateAt(t)).toBeLessThanOrEqual(20 + 1e-9)
    for (const t of [9, 15, 19.5]) expect(simRateAt(t)).toBeGreaterThan(3 * simRateAt(6))
  })

  it('the four periapsis passages land at show 6, 12.5, 17.5 and 21.5 s (sim 238, 560, 799, 987)', () => {
    const peri: Array<[number, number]> = [
      [6, 238],
      [12.5, 560],
      [17.5, 799],
      [21.5, 987],
    ]
    for (const [t, s] of peri) expect(simTimeAt(t)).toBeCloseTo(s, -1)
    expect(SHOW_DURATION).toBeGreaterThanOrEqual(28)
    expect(SHOW_DURATION).toBeLessThanOrEqual(30)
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

  it('runs well past the last periapsis (sim 987) so the gas the hole does not swallow can settle', () => {
    expect(TOTAL_SIM_TIME).toBeGreaterThan(987 + 250)
  })
})
