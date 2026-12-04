/**
 * Tests for the widget number formatting and the log-slider mapping.
 */

import { describe, expect, it } from 'vitest'
import { M_SUN } from '../../physics/constants'
import { formatDuration, formatG, formatLength, formatMass, formatNumber, formatPercent, formatSci } from './format'
import { fromSlider, toSlider } from './logSlider'

describe('formatSci', () => {
  it.each([
    [1.1e8, '1.1 × 10⁸'],
    [6.2e-8, '6.2 × 10⁻⁸'],
    [2e67, '2 × 10⁶⁷'],
    [-3.4e5, '−3.4 × 10⁵'],
  ])('formatSci(%d) = %s', (n, expected) => expect(formatSci(n, 'en')).toBe(expected))
  it('handles zero and infinity', () => {
    expect(formatSci(0, 'en')).toBe('0')
    expect(formatSci(Infinity, 'en')).toBe('∞')
  })
  it('rounds the mantissa up cleanly (9.96e3 → 1 × 10⁴, not 10 × 10³)', () => {
    expect(formatSci(9.96e3, 'en')).toBe('1 × 10⁴')
  })
})

describe('formatLength', () => {
  it('picks a readable unit', () => {
    expect(formatLength(8.87e-3, 'en')).toBe('8.87 mm') // Earth's horizon
    expect(formatLength(2954, 'en')).toBe('2.95 km') // the Sun's horizon
    expect(formatLength(1.27e10, 'en')).toBe('12,700,000 km') // Sgr A*: below 0.1 AU, so still km
    expect(formatLength(1.5e11, 'en')).toBe('1 AU')
    expect(formatLength(1.92e13, 'en')).toBe('128 AU') // M87*'s horizon: no false decimals
    expect(formatLength(1.2698975e10, 'en')).toBe('12,700,000 km') // 3 significant figures, not 12,698,975
  })
  it('uses scientific metres for tiny sizes and never throws on bad input', () => {
    expect(formatLength(1.5e-27, 'en')).toBe('1.5 × 10⁻²⁷ m')
    expect(formatLength(0, 'en')).toBe('0 m')
    expect(() => formatLength(Number.NaN, 'en')).not.toThrow()
  })
})

describe('formatPercent', () => {
  it('adds decimals as the value shrinks', () => {
    expect(formatPercent(0.587, 'en')).toBe('59%')
    expect(formatPercent(0.0215, 'en')).toBe('2.2%')
    expect(formatPercent(0.00206, 'en')).toBe('0.21%')
    expect(formatPercent(3.73e-5, 'en')).toBe('0.0037%')
  })
  it('shows exactly 100% at the speed of light despite rounding error', () => {
    expect(formatPercent(0.9999999999, 'en')).toBe('100%')
  })
})

describe('formatG', () => {
  it('uses plain numbers in the everyday range and scientific beyond it', () => {
    expect(formatG(0.019, 'en')).toBe('0.019 g')
    expect(formatG(18.9, 'en')).toBe('18.9 g')
    expect(formatG(1.891e7, 'en')).toBe('1.9 × 10⁷ g')
    expect(formatG(1.023e-4, 'en')).toBe('1 × 10⁻⁴ g')
  })
})

describe('formatDuration', () => {
  it('picks a readable unit', () => {
    expect(formatDuration(30, 'en')).toBe('30 seconds')
    expect(formatDuration(3600, 'en')).toBe('1 hour')
    expect(formatDuration(3600 * 1000, 'en')).toBe('42 days')
    expect(formatDuration(86400 * 365.25 * 3, 'en')).toBe('3 years')
  })
  it('uses scientific notation for astronomically long times and handles infinity', () => {
    expect(formatDuration(2e67 * 365.25 * 86400, 'en')).toMatch(/^2 × 10⁶⁷ year/)
    expect(formatDuration(Infinity, 'en')).toBe('∞')
  })
})

describe('formatMass', () => {
  it('uses solar masses for stars and kilograms for small things', () => {
    expect(formatMass(M_SUN, 'en')).toBe('1 M☉')
    expect(formatMass(4.3e6 * M_SUN, 'en')).toBe('4,300,000 M☉')
    expect(formatMass(1e3, 'en')).toBe('1 × 10³ kg')
  })
})

describe('formatNumber', () => {
  it('follows the language (Japanese and English both group thousands with commas)', () => {
    expect(formatNumber(1234.5, 'en', 1)).toBe('1,234.5')
    expect(formatNumber(1234.5, 'ja', 1)).toBe('1,234.5')
  })
})

describe('log slider', () => {
  it('maps the ends and the middle', () => {
    expect(fromSlider(0, 1, 100)).toBeCloseTo(1, 10)
    expect(fromSlider(1, 1, 100)).toBeCloseTo(100, 10)
    expect(fromSlider(0.5, 1, 100)).toBeCloseTo(10, 10)
  })
  it('round-trips and clamps', () => {
    for (const v of [0.5, 3, 25, 100]) expect(fromSlider(toSlider(v, 0.5, 100), 0.5, 100)).toBeCloseTo(v, 8)
    expect(fromSlider(5, 1, 100)).toBeCloseTo(100, 10)
    expect(toSlider(1e9, 1, 100)).toBe(1)
    expect(toSlider(-4, 1, 100)).toBe(0)
  })
})
