/**
 * Spinning (Kerr) black holes: exact closed-form results used by the Lab's "spin and the shadow" toy.
 * Units: G = c = M = 1, so lengths are in gravitational radii M (the Schwarzschild radius is 2M). `a` is the spin
 * a/M from 0 (not spinning) to 1 (the maximum; real holes stay below about 0.998, Thorne 1974).
 *
 * Shadow (Bardeen 1973) seen from the equatorial plane: light on an unstable circular orbit of radius r has
 *     ξ(r) = (r²(3 − r) − a²(r + 1)) / (a (r − 1))
 *     η(r) = r³ (4a² − r (r − 3)²) / (a² (r − 1)²)
 * and appears at screen position (α, β) = (−ξ, ±√η). The orbits that matter run from the prograde photon orbit
 * r = 2(1 + cos(⅔ arccos(−a))) to the retrograde one r = 2(1 + cos(⅔ arccos(a))). For a = 0 this is a circle of radius
 * 3√3 M; for a = 1 it spans α from −2M to 7M. Prograde light (orbiting the way the hole spins) sits on the α < 0 side.
 * The live shader does not draw spin (it would need a much more expensive per-pixel integration): this is the exact
 * outline only. Tested in kerr.test.ts.
 */

/** Largest spin the toy offers (the Thorne limit, reached in real accretion). */
export const MAX_SPIN = 0.998

/** Radii [M] of the prograde and retrograde equatorial circular photon orbits. */
export function photonOrbits(a: number): { prograde: number; retrograde: number } {
  return {
    prograde: 2 * (1 + Math.cos((2 / 3) * Math.acos(-a))),
    retrograde: 2 * (1 + Math.cos((2 / 3) * Math.acos(a))),
  }
}

/** Event horizon radius [M] (Boyer-Lindquist): 1 + √(1 − a²). Equals 2 (the Schwarzschild radius) when a = 0. */
export const horizonRadius = (a: number): number => 1 + Math.sqrt(1 - a * a)

/** Innermost stable circular orbit [M] for light-and-gas that circle the same way as the spin (prograde), or against it. */
export function isco(a: number, retrograde = false): number {
  const z1 = 1 + Math.cbrt(1 - a * a) * (Math.cbrt(1 + a) + Math.cbrt(1 - a))
  const z2 = Math.sqrt(3 * a * a + z1 * z1)
  const root = Math.sqrt((3 - z1) * (3 + z1 + 2 * z2))
  return 3 + z2 + (retrograde ? root : -root)
}

/**
 * The shadow's outline as screen points (α, β) [M], going round once. `n` points per half (upper and lower mirror).
 * For tiny spin it is the exact circle of radius 3√3 (the formulas divide by a).
 */
export function shadowOutline(a: number, n = 120): [number, number][] {
  const upper: [number, number][] = []
  if (a < 1e-3) {
    const R = 3 * Math.sqrt(3)
    for (let i = 0; i <= n; i++) {
      const t = Math.PI - (i / n) * Math.PI
      upper.push([R * Math.cos(t), R * Math.sin(t)])
    }
  } else {
    const { prograde, retrograde } = photonOrbits(a)
    for (let i = 0; i <= n; i++) {
      const r = prograde + ((retrograde - prograde) * i) / n
      const xi = (r * r * (3 - r) - a * a * (r + 1)) / (a * (r - 1))
      const eta = (r ** 3 * (4 * a * a - r * (r - 3) ** 2)) / (a * a * (r - 1) ** 2)
      upper.push([-xi, Math.sqrt(Math.max(0, eta))]) // η is ~0 at both ends: clamp rounding noise
    }
  }
  const lower = upper
    .slice(1, -1)
    .reverse()
    .map(([x, y]): [number, number] => [x, -y])
  return [...upper, ...lower]
}

/** Horizontal and vertical size of the outline [M], and how far its centre sits from the hole (α of the middle). */
export function shadowExtent(a: number): { left: number; right: number; height: number; width: number } {
  const pts = shadowOutline(a, 400)
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => Math.abs(p[1]))
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  return { left, right, width: right - left, height: 2 * Math.max(...ys) }
}
