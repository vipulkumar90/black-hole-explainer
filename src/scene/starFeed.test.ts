/** Tests for the "Feed it a star" helpers: the still show times, the star's cross-fade and the disk flare. */

import { describe, expect, it } from 'vitest'
import { STAR_STILLS, diskGainFromFlare, starBodyOpacity, stepFlare, stillDiskGain } from './starFeed'

describe('stills', () => {
  it('are four increasing show times', () => {
    expect(STAR_STILLS).toHaveLength(4)
    for (let i = 1; i < STAR_STILLS.length; i++) expect(STAR_STILLS[i]).toBeGreaterThan(STAR_STILLS[i - 1])
  })
})

describe('starBodyOpacity', () => {
  it('is the full star above 0.9 and gone by 0.3', () => {
    expect(starBodyOpacity(1)).toBe(1)
    expect(starBodyOpacity(0.9)).toBe(1)
    expect(starBodyOpacity(0.3)).toBe(0)
    expect(starBodyOpacity(0)).toBe(0)
  })
  it('rises monotonically in between', () => {
    let last = 0
    for (let b = 0.3; b <= 0.9; b += 0.05) {
      expect(starBodyOpacity(b)).toBeGreaterThanOrEqual(last)
      last = starBodyOpacity(b)
    }
  })
})

describe('disk flare', () => {
  it('is 1 with nothing eaten and never above 1.6', () => {
    expect(diskGainFromFlare(0)).toBe(1)
    expect(diskGainFromFlare(1e6)).toBeLessThanOrEqual(1.6)
    expect(diskGainFromFlare(1e6)).toBeGreaterThan(1.59)
  })
  it('rises as mass falls in, then decays once it stops', () => {
    let e = 0
    let peak = 0
    for (let i = 0; i < 100; i++) {
      e = stepFlare(e, 0.004, 0.05) // 0.4% of the star per tick, 5 s of infall
      peak = Math.max(peak, diskGainFromFlare(e))
    }
    expect(peak).toBeGreaterThan(1.3)
    for (let i = 0; i < 1200; i++) e = stepFlare(e, 0, 0.05) // nothing more falls in: 60 s
    expect(diskGainFromFlare(e)).toBeLessThan(1.05)
  })
  it('ignores negative inputs', () => {
    expect(stepFlare(1, -5, -1)).toBeCloseTo(1, 6)
  })
  it('stills show the flare, less once the disk has formed', () => {
    expect(stillDiskGain(0.3, 'torn')).toBeGreaterThan(stillDiskGain(0.3, 'disk'))
    expect(stillDiskGain(0.3, 'disk')).toBeGreaterThan(1)
    expect(stillDiskGain(0, 'torn')).toBe(1)
  })
})
