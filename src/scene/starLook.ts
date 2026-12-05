/**
 * Pure, testable pieces of the star's look. The same numbers are mirrored as constants in star.frag.glsl,
 * so a change here must be copied there (and the other way round).
 */

/** Blackbody-like colour ramp: brightness/temperature t (0 cold .. ~1.25 white-hot) -> linear-ish RGB. */
export const STAR_RAMP: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 0.05, 0.0, 0.0],
  [0.2, 0.35, 0.04, 0.0],
  [0.4, 0.75, 0.18, 0.02],
  [0.6, 1.0, 0.42, 0.06],
  [0.8, 1.0, 0.65, 0.22],
  [1.0, 1.0, 0.85, 0.55],
  [1.25, 1.0, 0.96, 0.85],
]

/** Piecewise-linear lookup in STAR_RAMP; clamps outside the table. */
export function starRamp(t: number): [number, number, number] {
  const first = STAR_RAMP[0]
  const last = STAR_RAMP[STAR_RAMP.length - 1]
  if (!(t > first[0])) return [first[1], first[2], first[3]]
  if (t >= last[0]) return [last[1], last[2], last[3]]
  for (let i = 1; i < STAR_RAMP.length; i++) {
    const a = STAR_RAMP[i - 1]
    const b = STAR_RAMP[i]
    if (t <= b[0]) {
      const k = (t - a[0]) / (b[0] - a[0])
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k]
    }
  }
  return [last[1], last[2], last[3]]
}

/**
 * Limb darkening: relative brightness at mu = cos(angle between the surface normal and the line of sight)
 * (1 at the disc centre, 0 at the rim). A quadratic law, I = 1 - u1(1-mu) - u2(1-mu)^2, with solar-like
 * coefficients; the rim keeps 60% of the centre brightness.
 */
export const LIMB_U1 = 0.35
export const LIMB_U2 = 0.05
export function limbDarkening(mu: number): number {
  const m = Math.min(1, Math.max(0, mu))
  const d = 1 - m
  return 1 - LIMB_U1 * d - LIMB_U2 * d * d
}

/** Radius (in star radii) where the corona has faded to nothing. */
export const CORONA_OUTER = 3.1
/** Radius where the fade-out starts. */
export const CORONA_FADE_START = 2.3

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Corona glow strength at distance r (in star radii) from the centre, before streamers:
 * 0 inside the disc, brightest just outside the rim, exponential decay, then smoothly 0 by CORONA_OUTER.
 */
export function coronaFalloff(r: number): number {
  if (r < 1) return 0
  return 0.6 * Math.exp(-(r - 1) * 2.6) * (1 - smooth(CORONA_FADE_START, CORONA_OUTER, r))
}
