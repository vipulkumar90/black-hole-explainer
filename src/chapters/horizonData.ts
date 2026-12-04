/**
 * Data for Chapter 3 (event horizon): the slider's range and the preset masses.
 * The text under each preset quotes numbers (1.8 cm, 6 km, 18 solar radii...), and horizonData.test.ts checks
 * every one of them against schwarzschildRadius(), so the copy can't drift from the physics.
 */

import { M_EARTH, M_SUN } from '../physics/constants'

export const HORIZON_MIN_KG = 1e3 // about a small car
export const HORIZON_MAX_KG = 1e7 * M_SUN // far heavier than the Milky Way's central black hole

export type HorizonPreset = { id: string; mass: number }

export const HORIZON_PRESETS: readonly HorizonPreset[] = [
  { id: 'car', mass: 1500 },
  { id: 'earth', mass: M_EARTH },
  { id: 'sun', mass: M_SUN },
  { id: 'sgrA', mass: 4.3e6 * M_SUN }, // Sagittarius A*, the Milky Way's central black hole
]
