/**
 * Black hole physics for the story widgets. Pure functions, SI units (kg, m, s) unless named otherwise.
 * Non-rotating, uncharged (Schwarzschild) black holes throughout: the simplest honest model.
 */
import { C, G, HBAR, K_B, M_SUN } from './constants'

const assertPositive = (name: string, v: number) => {
  if (!(v > 0) || !Number.isFinite(v)) throw new RangeError(`${name} must be a positive finite number, got ${v}`)
}

/** Escape velocity from distance r of mass M: v = √(2GM/r) [m/s]. Reaches c exactly at the Schwarzschild radius. */
export function escapeVelocity(mass: number, r: number): number {
  assertPositive('mass', mass)
  assertPositive('r', r)
  return Math.sqrt((2 * G * mass) / r)
}

/** Event horizon radius: r_s = 2GM/c² [m]. Sun ≈ 2.95 km, Earth ≈ 8.87 mm. */
export function schwarzschildRadius(mass: number): number {
  assertPositive('mass', mass)
  return (2 * G * mass) / C ** 2
}

/** Photon sphere: where light can orbit (unstably) = 1.5 r_s [m]. */
export function photonSphereRadius(mass: number): number {
  return 1.5 * schwarzschildRadius(mass)
}

/**
 * Clock rate of an observer hovering at radius r, relative to a far-away observer: √(1 − r_s/r).
 * 1 = no slowdown; → 0 approaching the horizon. Returns 0 at or inside the horizon
 * (no static observer can exist there; a far observer sees the clock freeze).
 */
export function timeDilationFactor(mass: number, r: number): number {
  assertPositive('r', r)
  const rs = schwarzschildRadius(mass)
  return r <= rs ? 0 : Math.sqrt(1 - rs / r)
}

/** Far-away ("Earth") time that passes while `properSeconds` pass for the hovering observer [s]. ∞ at the horizon. */
export function farAwayTime(properSeconds: number, mass: number, r: number): number {
  const f = timeDilationFactor(mass, r)
  return f === 0 ? Infinity : properSeconds / f
}

/**
 * Tidal stretch: difference in gravitational acceleration across a body of length L at radius r,
 * Δa ≈ 2GML/r³ [m/s²]. Newtonian approximation, good enough to compare "spaghettification" cases.
 */
export function tidalAcceleration(mass: number, r: number, length: number): number {
  assertPositive('mass', mass)
  assertPositive('r', r)
  assertPositive('length', length)
  return (2 * G * mass * length) / r ** 3
}

/** Hawking temperature: T = ħc³ / (8πGMk_B) [K]. A solar-mass black hole ≈ 6.2e-8 K. */
export function hawkingTemperature(mass: number): number {
  assertPositive('mass', mass)
  return (HBAR * C ** 3) / (8 * Math.PI * G * mass * K_B)
}

/** Evaporation time by Hawking radiation (photons only): t = 5120πG²M³ / (ħc⁴) [s]. Sun mass ≈ 2e67 years. */
export function evaporationTime(mass: number): number {
  assertPositive('mass', mass)
  return (5120 * Math.PI * G ** 2 * mass ** 3) / (HBAR * C ** 4)
}

/** Simplified initial-mass cut-offs [M☉] between the three endings (see remnantForStar). */
export const WHITE_DWARF_MAX = 8
export const NEUTRON_STAR_MAX = 25

export type Remnant = 'white-dwarf' | 'neutron-star' | 'black-hole'

/**
 * What a star leaves behind, by its initial mass in solar masses. Simplified textbook thresholds:
 * < 8 M☉ → white dwarf, 8–25 M☉ → neutron star, ≥ 25 M☉ → black hole.
 * (Reality depends on metallicity, rotation and binaries; the story says so.)
 */
export function remnantForStar(initialSolarMasses: number): Remnant {
  assertPositive('initialSolarMasses', initialSolarMasses)
  if (initialSolarMasses < WHITE_DWARF_MAX) return 'white-dwarf'
  if (initialSolarMasses < NEUTRON_STAR_MAX) return 'neutron-star'
  return 'black-hole'
}

/** Convenience: solar masses → kg. */
export const solarMasses = (n: number) => n * M_SUN
