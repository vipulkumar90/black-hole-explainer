/**
 * Show clock -> simulation clock. Pure functions, tested in schedule.test.ts.
 *
 * The sim runs in units of r_s/c; the whole story is played in SHOW_DURATION seconds of show time. The rate (sim time
 * per show second) is piecewise linear through the knots below, so the sim clock S(t) is continuous and its slope is
 * continuous too (no jerks), and always positive (monotonic). The knots were calibrated once against the sim's own
 * phase times (see tdeShow.test.ts, which checks that each phase starts inside its intended window):
 *  - approach (about 3.5 s): the star is hurled in at a fast, rising rate;
 *  - stretch and tear: the rate dips ("slow motion", show about 5 to 12 s) around periapsis, where everything happens;
 *  - stream and disk: the rate climbs steeply while little changes, so the debris ring visibly settles and spins.
 */

/** Seconds of show time for the whole story. */
export const SHOW_DURATION = 25

/** [show seconds, sim time per show second] knots; the rate is linear between them and flat outside. */
export const RATE_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [0, 22],
  [3.5, 30],
  [4.5, 16],
  [6, 11],
  [10, 11],
  [12, 16],
  [14, 50],
  [18, 100],
  [25, 130],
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
