/**
 * Gravitational lensing by a point mass: the Einstein ring.
 *
 * When a distant source, a lens (a star, a galaxy...) and the observer line up, the lens bends the source's light
 * into a ring around itself. Its angular radius is the Einstein radius
 *     θ_E = √( 4GM / c² · D_ls / (D_l · D_s) )  =  √( 2 r_s · D_ls / (D_l D_s) )
 * with the lens mass M, its distance D_l, the source's distance D_s and the lens-to-source distance D_ls.
 * Approximation (also listed on the Sources page): D_ls = D_s − D_l, i.e. flat space. For a source and lens at
 * cosmological distances the true angular-diameter distances differ, so the numbers are "about right", not survey-grade.
 *
 * Off alignment the lens makes two images. With source position β (angle from the lens, as seen by the observer) and
 * image position θ, the lens equation for a point mass is  β = θ − θ_E² / θ  (all angles measured from the lens, along
 * the line through the source), whose solutions are  θ± = (β ± √(β² + 4θ_E²)) / 2.
 * Pure functions; tested in lensing.test.ts.
 */

import { schwarzschildRadius } from './blackHole'
import { ARCSEC_PER_RAD } from './constants'

/** Einstein radius [radians]. Distances in metres, mass in kg. Needs 0 < lens distance < source distance. */
export function einsteinRadius(mass: number, lensDistance: number, sourceDistance: number): number {
  if (!(mass > 0) || !(lensDistance > 0) || !(sourceDistance > lensDistance)) {
    throw new RangeError('need mass > 0 and 0 < lensDistance < sourceDistance')
  }
  const lensToSource = sourceDistance - lensDistance
  return Math.sqrt((2 * schwarzschildRadius(mass) * lensToSource) / (lensDistance * sourceDistance))
}

export const toArcseconds = (radians: number): number => radians * ARCSEC_PER_RAD

/** The two image positions for a point source at angle β from the lens, in units of θ_E: (β ± √(β²+4)) / 2. */
export function imagePositions(beta: number): [number, number] {
  const root = Math.sqrt(beta * beta + 4)
  return [(beta + root) / 2, (beta - root) / 2]
}

/**
 * Where a ray that reaches the observer from direction θ (relative to the lens, in units of θ_E, as a 2D vector)
 * started on the source plane: β = θ − θ/|θ|². This is what the renderer uses to look up the source's brightness for
 * each pixel. Exactly at the lens (θ = 0) the point maps to infinity: returns [Infinity, Infinity] (nothing is seen).
 */
export function sourcePosition(thetaX: number, thetaY: number): [number, number] {
  const r2 = thetaX * thetaX + thetaY * thetaY
  if (r2 === 0) return [Infinity, Infinity]
  return [thetaX - thetaX / r2, thetaY - thetaY / r2]
}

/** Total brightening of a point source at offset β (in θ_E): (u² + 2) / (u √(u² + 4)) with u = |β| (the two images together). */
export function magnification(beta: number): number {
  const u = Math.abs(beta)
  if (u === 0) return Infinity
  return (u * u + 2) / (u * Math.sqrt(u * u + 4))
}
