/**
 * Pure model for the scale ladder: how big the horizon of a black hole of any mass is, how that compares with familiar
 * things, and how dense it is on average. Everything is derived from physics/blackHole.ts, so nothing is hard-coded
 * except the reference sizes (real measured radii and orbits) and the slider range. Unit-tested.
 */

import { schwarzschildRadius } from '../../physics/blackHole'
import { AU, M_EARTH, M_SUN, R_EARTH, R_SUN } from '../../physics/constants'

/** The slider's range, as log10 of the mass in solar masses: about a third of an Earth mass up to 10 billion Suns. */
export const MIN_LOG = -6.5
export const MAX_LOG = 10

export const massFromLog = (logSolar: number) => Math.pow(10, logSolar) * M_SUN

/** Things to compare the horizon with, in metres (radius, or orbit radius for the Neptune entry). */
export const REFERENCES = [
  { id: 'marble', radius: 0.0075 }, // a 15 mm marble
  { id: 'earth', radius: R_EARTH },
  { id: 'sun', radius: R_SUN },
  { id: 'earthOrbit', radius: AU },
  { id: 'neptuneOrbit', radius: 30.07 * AU }, // Neptune's mean distance from the Sun
] as const
export type ReferenceId = (typeof REFERENCES)[number]['id']

/** The reference whose size is closest (in ratio) to the horizon radius r [m], and the ratio r / reference. */
export function nearestReference(r: number): { id: ReferenceId; ratio: number } {
  let best: (typeof REFERENCES)[number] = REFERENCES[0]
  for (const ref of REFERENCES) {
    if (Math.abs(Math.log(r / ref.radius)) < Math.abs(Math.log(r / best.radius))) best = ref
  }
  return { id: best.id, ratio: r / best.radius }
}

/** Mean density inside the horizon [kg/m³]: M / (4/3 π r_s³). It FALLS as 1/M²: big black holes are not dense. */
export function meanDensity(mass: number): number {
  const r = schwarzschildRadius(mass)
  return mass / ((4 / 3) * Math.PI * r ** 3)
}

/** Diameter of the dark shadow a distant observer sees: 2 × (3√3/2) r_s = 3√3 r_s ≈ 5.2 r_s. */
export const shadowDiameter = (mass: number): number => 3 * Math.sqrt(3) * schwarzschildRadius(mass)

/** Density of water, for the "as dense as water" comparison [kg/m³]. */
export const WATER_DENSITY = 1000

/** The jump-to presets: log10 of the mass in solar masses. Earth is exact; the others come from the cited facts. */
export const earthLog = Math.log10(M_EARTH / M_SUN)
