/**
 * Chapter 6 maths: clock rate depends only on r / r_s, and matches √(1 − 1/x).
 */

import { describe, expect, it } from 'vitest'
import { clockRate, outsideTime, timeStage } from './timeData'

describe('clockRate', () => {
  it('is √(1 − 1/x)', () => {
    expect(clockRate(2)).toBeCloseTo(Math.SQRT1_2, 10) // 0.7071
    expect(clockRate(10)).toBeCloseTo(Math.sqrt(0.9), 10)
  })
  it('is ~0.1% a millionth of a horizon-radius above the horizon', () => {
    expect(clockRate(1 + 1e-6)).toBeCloseTo(1e-3, 4)
  })
  it('is 0 at the horizon and approaches 1 far away', () => {
    expect(clockRate(1)).toBe(0)
    expect(clockRate(1e6)).toBeGreaterThan(0.999999)
  })
})

describe('outsideTime', () => {
  it('one hour at x = 2 is about 1.41 hours outside', () => expect(outsideTime(3600, 2) / 3600).toBeCloseTo(1.414, 3))
  it('one hour a millionth above the horizon is about 1,000 hours (≈ 42 days) outside', () => {
    expect(outsideTime(3600, 1 + 1e-6) / 3600).toBeCloseTo(1000, -1)
  })
  it('is infinite at the horizon', () => expect(outsideTime(1, 1)).toBe(Infinity))
})

describe('timeStage', () => {
  it('splits the rate into three descriptions', () => {
    expect(timeStage(0.99)).toBe('far')
    expect(timeStage(0.5)).toBe('mid')
    expect(timeStage(0.05)).toBe('near')
  })
})
