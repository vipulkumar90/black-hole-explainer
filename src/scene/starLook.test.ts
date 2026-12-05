import { describe, expect, it } from 'vitest'
import { CORONA_OUTER, coronaFalloff, limbDarkening, starRamp } from './starLook'

describe('starRamp', () => {
  it('goes red -> orange -> pale yellow-white, brighter with t', () => {
    const lum = (t: number) => {
      const [r, g, b] = starRamp(t)
      return 0.3 * r + 0.55 * g + 0.15 * b
    }
    let prev = -1
    for (let t = 0; t <= 1.3; t += 0.05) {
      const l = lum(t)
      expect(l).toBeGreaterThanOrEqual(prev)
      prev = l
    }
    const orange = starRamp(0.6)
    expect(orange[0]).toBeGreaterThan(orange[1])
    expect(orange[1]).toBeGreaterThan(orange[2])
    const hot = starRamp(1.25)
    expect(hot[2]).toBeGreaterThan(0.8)
  })
  it('clamps outside the table', () => {
    expect(starRamp(-5)).toEqual(starRamp(0))
    expect(starRamp(9)).toEqual(starRamp(1.25))
  })
})

describe('limbDarkening', () => {
  it('is 1 at the centre, darker toward the rim, and monotonic', () => {
    expect(limbDarkening(1)).toBeCloseTo(1, 10)
    expect(limbDarkening(0)).toBeCloseTo(0.6, 10)
    let prev = 0
    for (let mu = 0; mu <= 1; mu += 0.05) {
      expect(limbDarkening(mu)).toBeGreaterThanOrEqual(prev)
      prev = limbDarkening(mu)
    }
  })
})

describe('coronaFalloff', () => {
  it('is hidden inside the disc, strongest at the rim, and zero far away', () => {
    expect(coronaFalloff(0.5)).toBe(0)
    expect(coronaFalloff(1.01)).toBeGreaterThan(coronaFalloff(1.5))
    expect(coronaFalloff(1.5)).toBeGreaterThan(coronaFalloff(2.2))
    expect(coronaFalloff(CORONA_OUTER)).toBe(0)
    expect(coronaFalloff(10)).toBe(0)
  })
})
