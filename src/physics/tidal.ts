/**
 * Tidal disruption: when a star passes too close to a black hole, the hole's gravity pulls harder on the near side of
 * the star than on the far side, and above a certain strength the star is stretched apart.
 * Newtonian estimate (the standard one in the textbooks and the literature): a star of mass m and radius R is torn
 * apart inside the tidal radius
 *     r_t = R · (M / m)^(1/3)
 * where M is the black hole's mass. It is torn apart *outside* the event horizon only if r_t > r_s = 2GM/c².
 * Since r_s grows faster with M than r_t does, bigger holes are the ones that swallow a star whole: a Sun-like star is
 * torn apart by holes up to about 10⁸ solar masses (stellar-mass holes, Sgr A*) and swallowed intact by heavier ones
 * (M87*), whose horizon is larger than the tidal radius. Used by the "Feed it a star" sandbox feature.
 * Pure functions, SI units; tested in tidal.test.ts.
 */

import { C, G, M_SUN, R_SUN } from './constants'
import { schwarzschildRadius } from './blackHole'

/** Tidal radius [m] of a star (mass in kg, radius in m) around a black hole of mass `holeMass` [kg]. */
export function tidalRadius(holeMass: number, starMass = M_SUN, starRadius = R_SUN): number {
  if (!(holeMass > 0) || !(starMass > 0) || !(starRadius > 0))
    throw new RangeError('masses and radius must be positive')
  return starRadius * Math.cbrt(holeMass / starMass)
}

/** The tidal radius in units of the hole's Schwarzschild radius: above 1 the star is torn apart before it is swallowed. */
export function tidalRadiusInHorizons(holeMass: number, starMass = M_SUN, starRadius = R_SUN): number {
  return tidalRadius(holeMass, starMass, starRadius) / schwarzschildRadius(holeMass)
}

/**
 * The largest black hole mass [kg] that still tears the star apart outside its horizon (the "Hills mass").
 * Setting r_t = r_s:  R (M/m)^(1/3) = 2GM/c²  →  M = (R c² / 2G)^(3/2) / √m.
 * For the Sun this is about 1.1×10⁸ solar masses; spin and relativistic corrections shift it by a factor of order one.
 */
export function hillsMass(starMass = M_SUN, starRadius = R_SUN): number {
  return Math.pow((starRadius * C * C) / (2 * G), 1.5) / Math.sqrt(starMass)
}

/** True if a star of this mass and radius is torn apart outside the hole's horizon (rather than swallowed whole). */
export function isDisrupted(holeMass: number, starMass = M_SUN, starRadius = R_SUN): boolean {
  return tidalRadiusInHorizons(holeMass, starMass, starRadius) > 1
}
