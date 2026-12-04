/** Physical constants, SI units. Sources: CODATA 2018 (G, c, ħ, k_B), IAU 2015 nominal values (Sun, Earth). */

/** Newtonian gravitational constant [m³ kg⁻¹ s⁻²] */
export const G = 6.6743e-11
/** Speed of light in vacuum [m/s] (exact) */
export const C = 299_792_458
/** Reduced Planck constant [J·s] (exact) */
export const HBAR = 1.054_571_817e-34
/** Boltzmann constant [J/K] (exact) */
export const K_B = 1.380_649e-23

/** Solar mass [kg] = GM☉ / G with GM☉ = 1.3271244e20 m³/s² (IAU) */
export const M_SUN = 1.3271244e20 / G
/** Earth mass [kg] = GM⊕ / G with GM⊕ = 3.986004e14 m³/s² (IAU) */
export const M_EARTH = 3.986004e14 / G
/** Earth mean radius [m] */
export const R_EARTH = 6.371e6
/** Solar radius [m] (IAU nominal value). */
export const R_SUN = 6.957e8

/** Seconds in a Julian year */
export const YEAR = 365.25 * 24 * 3600

/** Parsec [m] (IAU 2015: 648000/π astronomical units) */
export const PARSEC = 3.085_677_581_491_367e16
/** Arcseconds per radian */
export const ARCSEC_PER_RAD = (180 * 3600) / Math.PI

/** G·M☉/c³ [s]: the Sun's mass as a time (4.925 μs), the natural unit for gravitational-wave chirps */
export const SUN_TIME = (G * M_SUN) / C ** 3

/** Astronomical unit [m] (IAU 2012: exact) */
export const AU = 149_597_870_700
