/**
 * The timeline of "Feed it a star": pure functions from show time (seconds) to simulation time, caption, star shape and
 * disk brightness. The gas itself comes from the recording (tdeFile.ts) and is drawn by GasMap.ts.
 */

import type { Orbit } from '../camera'
import type { StarShape, TdeHeader } from './tdeFile'

/** Steps of the effect, in order. */
export type StarPhase = 'approach' | 'stretch' | 'torn' | 'stream' | 'disk'

/** [show second, simulation time]: slow motion while the star is torn, quicker while the gas settles and drains. */
const CLOCK: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [4.5, 500],
  [8, 700],
  [13, 880],
  [18.5, 1350],
  [26, 2900],
  [31, 4500],
  [37, 6604],
]

/** Seconds the whole show lasts. */
export const SHOW_SECONDS = CLOCK[CLOCK.length - 1][0]

/** Show seconds of the still pictures that people who prefer reduced motion step through. */
export const STAR_STILLS = [3, 9, 12.5, 21, 31.5] as const

/** When each phase begins [show second]. */
const PHASES: ReadonlyArray<readonly [number, StarPhase]> = [
  [0, 'approach'],
  [5, 'stretch'],
  [10.5, 'torn'],
  [16, 'stream'],
  [25, 'disk'],
]

/**
 * Where the camera heads in each phase: closing in on the star, low and near for the tear, then up and back to take in
 * the whole ribbon, and down to the fed disk. The recording lies fixed in space, so these angles are fixed too.
 */
const CAMERA: Record<StarPhase, Orbit> = {
  approach: { az: 0.1, el: 0.42, dist: 92 },
  stretch: { az: 0.25, el: 0.35, dist: 76 },
  torn: { az: 0.1, el: 0.32, dist: 90 },
  stream: { az: -0.15, el: 0.58, dist: 120 },
  disk: { az: 0, el: 0.4, dist: 62 },
}
/** `narrow`: a tall, narrow picture (phone) shows less to the sides, so stand further back. */
export function showCamera(phase: StarPhase, narrow: boolean): Orbit {
  const c = CAMERA[phase]
  return narrow ? { ...c, dist: c.dist * 1.05 } : c
}

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** A smooth curve through the knots [show second, value], which only rise or only fall (no jumps in speed). */
export function curveAt(c: ReadonlyArray<readonly [number, number]>, show: number): number {
  if (show <= c[0][0]) return c[0][1]
  if (show >= c[c.length - 1][0]) return c[c.length - 1][1]
  let i = 0
  while (show > c[i + 1][0]) i++
  const rate = (k: number) => (c[k + 1][1] - c[k][1]) / (c[k + 1][0] - c[k][0])
  // the speed at a knot is the harmonic mean of the speeds either side, which can never make the curve turn back
  const at = (k: number) => {
    if (k === 0) return rate(0)
    if (k === c.length - 1) return rate(k - 1)
    return 2 / (1 / rate(k - 1) + 1 / rate(k))
  }
  const w = c[i + 1][0] - c[i][0]
  const x = (show - c[i][0]) / w
  const x2 = x * x
  const x3 = x2 * x
  return (
    (2 * x3 - 3 * x2 + 1) * c[i][1] +
    (x3 - 2 * x2 + x) * w * at(i) +
    (3 * x2 - 2 * x3) * c[i + 1][1] +
    (x3 - x2) * w * at(i + 1)
  )
}

/** Simulation time at a show time. */
export const simTimeAt = (show: number) => curveAt(CLOCK, show)

export function phaseAt(show: number): StarPhase {
  let p: StarPhase = 'approach'
  for (const [from, name] of PHASES) if (show >= from) p = name
  return p
}

/** What the scene shader needs besides the gas map. Angles are the recording's (anticlockwise in the orbit plane). */
export type ShowState = StarShape & {
  /** 0..1 how solid the star's body is (it dissolves into its own gas as it is drawn out). */
  body: number
  /** 0..1 strength of the gas. */
  gas: number
  /** 0..1 how much of the everyday disk shows, and its brightness. */
  disk: number
  gain: number
}

const mix = (a: number, b: number, f: number) => a + (b - a) * f
/** Blend of two angles the short way round. */
const mixAngle = (a: number, b: number, f: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * f

/** Share of the gas swallowed around key frame k (4 key frames either side): how hard the hole is being fed. */
function feeding({ eaten, keys }: TdeHeader, k: number): number {
  const at = (x: number) => {
    const c = Math.min(keys - 1, Math.max(0, x))
    const i = Math.min(keys - 2, Math.floor(c))
    return mix(eaten[i], eaten[i + 1], c - i)
  }
  return at(k + 4) - at(k - 4)
}

export function stateAt(header: TdeHeader, show: number): ShowState {
  const k = simTimeAt(show) / header.gap
  const i = Math.min(header.keys - 2, Math.max(0, Math.floor(k)))
  const f = Math.min(1, Math.max(0, k - i))
  const a = header.stars[i]
  const b = header.stars[i + 1]
  const first = header.stars[0]
  const long = mix(a.long, b.long, f)
  const arrive = smooth(0, 1.6, show)
  const drawnOut = long / first.long
  return {
    r: mix(a.r, b.r, f),
    a: mixAngle(a.a, b.a, f),
    dir: mixAngle(a.dir, b.dir, f),
    long,
    wide: mix(a.wide, b.wide, f),
    high: mix(a.high, b.high, f),
    skew: mix(a.skew, b.skew, f),
    body: arrive * (1 - smooth(1.8, 2.35, drawnOut)),
    gas: arrive * smooth(1.6, 2.2, drawnOut) ** 2 * (1 - smooth(SHOW_SECONDS - 3, SHOW_SECONDS, show)),
    // the disk steps back for the show, returns as the gas settles into it, and flares while the hole swallows that gas
    disk: 1 - smooth(0, 5, show) * (1 - smooth(23, 31, show)),
    gain: 1 + 7 * feeding(header, k),
  }
}
