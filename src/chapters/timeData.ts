/**
 * Maths for Chapter 6 (time dilation): how fast a clock hovering at a given distance runs, compared with one far away.
 * Distances are measured as a multiple of the event horizon radius (x = r / r_s), because the clock rate
 * depends only on that ratio, not on the black hole's mass: rate = √(1 − 1/x).
 */

import { farAwayTime, schwarzschildRadius, timeDilationFactor } from '../physics/blackHole'
import { M_SUN } from '../physics/constants'

/** Slider range for "distance above the horizon", in horizon radii: 0.0001% above it, up to 50 radii above. */
export const OFFSET_MIN = 1e-6
export const OFFSET_MAX = 50

// Any mass gives the same answer for x = r / r_s; a solar-mass hole keeps the numbers ordinary.
const MASS = M_SUN
const RS = schwarzschildRadius(MASS)

/** Clock rate (1 = normal) of an observer hovering at x horizon radii from the centre. */
export function clockRate(x: number): number {
  return timeDilationFactor(MASS, x * RS)
}

/** Seconds that pass far away while `seconds` pass for the hovering observer. */
export function outsideTime(seconds: number, x: number): number {
  return farAwayTime(seconds, MASS, x * RS)
}

export type TimeStage = 'far' | 'mid' | 'near'

/** Which sentence describes the current clock rate. */
export function timeStage(rate: number): TimeStage {
  return rate > 0.9 ? 'far' : rate > 0.3 ? 'mid' : 'near'
}
