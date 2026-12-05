/**
 * Show clock -> simulation clock. Pure functions, tested in schedule.test.ts.
 *
 * The sim runs in units of r_s/c; the whole story is played in SHOW_DURATION seconds of show time. The rate (sim time
 * per show second) is piecewise linear through the knots below, so the sim clock S(t) is continuous and its slope is
 * continuous too (no jerks), and always positive (monotonic). The knots were calibrated once against the sim's own
 * periapsis times (sim 238, 560, 799, 987 for the four passes, see tdeShow.test.ts, which checks them against the show):
 *  - each periapsis passage (show 6, 12.5, 17.5, 21.5 s) is slow motion (rate 20), where the funnel feeds the hole;
 *  - between passes (the star out at apoapsis) the rate rises to 55-80 so the orbit does not drag;
 *  - after the last pass the star is gone and the leftover gas settles into the disk at a gentle rate.
 */

/** Seconds of show time for the whole story. */
export const SHOW_DURATION = 30

/** The hand-over to the disk: `fade` ramps 0 -> 1 (smoothstep) from FADE_START to the end of the show. */
export const FADE_START = 25

/** 0 before FADE_START, 1 at the end, smooth (zero slope at both ends) in between. */
export function fadeAt(t: number): number {
  const x = Math.min(Math.max((t - FADE_START) / (SHOW_DURATION - FADE_START), 0), 1)
  return x * x * (3 - 2 * x)
}

/** [show seconds, sim time per show second] knots; the rate is linear between them and flat outside. */
export const RATE_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [0, 30],
  [3, 54.3],
  [6, 20], // periapsis 1 (sim 238)
  [9, 79.1],
  [12.5, 20], // periapsis 2 (sim 560)
  [15, 75.6],
  [17.5, 20], // periapsis 3 (sim 799)
  [19.5, 74],
  [21.5, 20], // periapsis 4 (sim 987)
  [24, 45],
  [30, 32.4],
]

/** Rate [sim time per show second] at show time t. */
export function simRateAt(t: number): number {
  const k = RATE_KNOTS
  if (t <= k[0][0]) return k[0][1]
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const f = (t - k[i - 1][0]) / (k[i][0] - k[i - 1][0])
      return k[i - 1][1] + f * (k[i][1] - k[i - 1][1])
    }
  }
  return k[k.length - 1][1]
}

/** Sim time [r_s/c] reached at show time t (the integral of the rate; exact for a piecewise-linear rate). */
export function simTimeAt(t: number): number {
  const k = RATE_KNOTS
  if (t <= 0) return k[0][1] * Math.max(t, 0)
  let s = 0
  for (let i = 1; i < k.length; i++) {
    const a = k[i - 1]
    const b = k[i]
    if (t >= b[0]) {
      s += 0.5 * (a[1] + b[1]) * (b[0] - a[0])
    } else {
      s += 0.5 * (a[1] + simRateAt(t)) * (t - a[0])
      return s
    }
  }
  return s + k[k.length - 1][1] * (t - k[k.length - 1][0])
}

/** Sim time at the end of the show. */
export const TOTAL_SIM_TIME = simTimeAt(SHOW_DURATION)
