/**
 * Maths for Chapter 9 (Hawking radiation): temperature and evaporation time for a given mass, plus the comparison that
 * matters: is the black hole hotter than the cosmic microwave background (CMB) it sits in? Only then does it lose
 * more energy than it absorbs. Formulas live in physics/blackHole.ts; evaporation time counts photon emission only.
 */

import { hawkingTemperature } from '../physics/blackHole'

export const CMB_KELVIN = 2.725 // temperature of the cosmic microwave background today

/** Slider range for the mass, in kg: a small mountain's worth up to 10 billion Suns. */
export const MASS_MIN = 1e9
export const MASS_MAX = 1e10 * 1.98847e30 // 10 billion Suns, in kg

export type HawkingStage = 'hot' | 'cold'

/** hot: hotter than the CMB, so it loses more energy than it absorbs and shrinks. cold: it absorbs more than it emits. */
export function hawkingStage(mass: number): HawkingStage {
  return hawkingTemperature(mass) > CMB_KELVIN ? 'hot' : 'cold'
}

/** Mass at which the Hawking temperature equals the CMB temperature [kg]. */
export const CMB_BALANCE_MASS = hawkingTemperature(1) / CMB_KELVIN
