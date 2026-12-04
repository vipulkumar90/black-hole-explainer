/**
 * Maths for Chapter 7 (falling in): how hard the pull differs between your head and feet, in units of Earth gravity.
 * Uses the Newtonian tidal estimate Δa = 2GML/r³ from physics/blackHole.ts, which is a good guide at these distances
 * (the exact relativistic value near the horizon differs by a modest factor, not by orders of magnitude).
 */

import { schwarzschildRadius, tidalAcceleration } from '../physics/blackHole'
import { M_SUN } from '../physics/constants'

export const BODY_LENGTH = 1.8 // metres, head to feet
export const G0 = 9.80665 // standard gravity [m/s²]

export const HOLES = [
  { id: 'stellar', mass: 10 * M_SUN },
  { id: 'sgrA', mass: 4.3e6 * M_SUN }, // Sagittarius A*, the Milky Way's central black hole
] as const

/** Slider range for the distance, in horizon radii. */
export const X_MIN = 1
export const X_MAX = 1000

/** Head-to-feet difference in pull, in g, for a falling person at x horizon radii from the centre. */
export function stretchInG(mass: number, x: number): number {
  return tidalAcceleration(mass, x * schwarzschildRadius(mass), BODY_LENGTH) / G0
}

export type StretchStage = 'gentle' | 'harsh' | 'deadly'

/** Which sentence describes the stretch: barely felt, painful and dangerous, or far beyond what a body survives. */
export function stretchStage(g: number): StretchStage {
  return g < 0.1 ? 'gentle' : g < 100 ? 'harsh' : 'deadly'
}
