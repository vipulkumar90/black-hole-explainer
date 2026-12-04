/**
 * Chapter 9: the balance mass where a black hole is as warm as the CMB, and the three stages around it.
 */

import { describe, expect, it } from 'vitest'
import { evaporationTime, hawkingTemperature } from '../physics/blackHole'
import { M_SUN, YEAR } from '../physics/constants'
import { CMB_BALANCE_MASS, CMB_KELVIN, MASS_MAX, MASS_MIN, hawkingStage } from './hawkingData'

describe('Hawking chapter maths', () => {
  it('a black hole of the balance mass is exactly as warm as the CMB', () => {
    expect(hawkingTemperature(CMB_BALANCE_MASS)).toBeCloseTo(CMB_KELVIN, 9)
  })
  it('the balance mass is about 4.5e22 kg, a few times lighter than the Moon (7.3e22 kg)', () => {
    expect(CMB_BALANCE_MASS / 1e22).toBeCloseTo(4.5, 1)
    expect(CMB_BALANCE_MASS).toBeLessThan(7.35e22)
  })
  it('a Sun-mass hole is ~60 nK and takes ~2e67 years to evaporate', () => {
    expect(hawkingTemperature(M_SUN)).toBeCloseTo(6.17e-8, 10)
    expect(Math.log10(evaporationTime(M_SUN) / YEAR)).toBeCloseTo(67.3, 1)
  })
  it('stages: tiny holes are hot, anything heavier than the balance mass is colder than space', () => {
    expect(hawkingStage(MASS_MIN)).toBe('hot')
    expect(hawkingStage(CMB_BALANCE_MASS * 0.9)).toBe('hot')
    expect(hawkingStage(CMB_BALANCE_MASS * 1.1)).toBe('cold')
    expect(hawkingStage(M_SUN)).toBe('cold')
    expect(hawkingStage(MASS_MAX)).toBe('cold')
  })
  it('even the balance-mass hole takes far longer than the universe is old (13.8e9 years) to evaporate', () => {
    expect(evaporationTime(CMB_BALANCE_MASS) / YEAR).toBeGreaterThan(1e40)
  })
})
