/**
 * The timeline of "Fall in": pure functions from show time (seconds) to where the falling camera is, where it looks and
 * how wide its lens is. The visitor falls freely from rest far away (physics/infall.ts); only the pace is made up.
 */

import { infallSpeed, shadowEdge } from '../../physics/infall'
import { EL_LIMIT, type Orbit } from '../camera'
import { curveAt, smooth } from '../tde/starShow'

export type FallPhase = 'release' | 'approach' | 'sphere' | 'horizon' | 'inside' | 'end'
/** r = distance from the centre [r_s] */
export type FallInfo = { phase: FallPhase; r: number }

/** The fall is planned from this distance; other starting points are blended in on the way down. */
const START_R = 20
/** [show second, ln r]: real time would be over in a blink at the end, so the clock slows down there. */
const CLOCK: ReadonlyArray<readonly [number, number]> = [
  [0, Math.log(START_R)],
  [5, Math.log(17)],
  [12, Math.log(8)],
  [18, Math.log(3)],
  [22, Math.log(1.7)],
  [27, 0], // the horizon
  [36, Math.log(0.3)],
  [45, Math.log(0.06)],
]
const HORIZON_AT = 27

/** Seconds the whole fall lasts. */
export const FALL_SECONDS = CLOCK[CLOCK.length - 1][0]

/** Show seconds of the still pictures that people who prefer reduced motion step through: one per phase. */
export const FALL_STILLS: readonly number[] = [4, 14, 23, 27.2, 35, 43]

/** When each phase begins [show second]. */
const PHASES: ReadonlyArray<readonly [number, FallPhase]> = [
  [0, 'release'],
  [5, 'approach'],
  [20, 'sphere'],
  [26.5, 'horizon'],
  [32, 'inside'],
  [40, 'end'],
]

export function fallPhaseAt(show: number): FallPhase {
  let p: FallPhase = 'release'
  for (const [from, name] of PHASES) if (show >= from) p = name
  return p
}

/** Distance from the centre, for a fall that begins at distance `from`: always inward, and at the horizon on time. */
export function fallDistance(show: number, from: number): number {
  return Math.exp(curveAt(CLOCK, show) + Math.log(from / START_R) * (1 - smooth(0, HORIZON_AT, show)))
}

/**
 * Angle between the middle of the picture and straight down [rad]. First 0; then it follows the edge of the black, so
 * that the horizon is half black and half sky; at the end a little past the edge, along the bright band.
 */
export function lookAngle(r: number): number {
  const depth = -Math.log(r)
  return shadowEdge(r) * smooth(-Math.log(6), 0, depth) + 0.2 * smooth(0, -CLOCK[CLOCK.length - 1][1], depth)
}

/** The visitor's own turn, added to the show's look [rad]: yaw to the right, pitch up. */
export type Turn = { yaw: number; pitch: number }
export const AHEAD: Readonly<Turn> = { yaw: 0, pitch: 0 }

export type FallView = {
  orbit: Orbit
  tanHalf: number
  /** Columns right, up, forward (world space). */
  look: number[]
  /** Infall speed / c, eased in. */
  speed: number
  /** 0..1 brightness. */
  fade: number
}

/** Pitch of the show's own look, and the yaw from the inward direction. The picture stays upright. */
function ownLook(orbit: Orbit): Turn {
  const a = lookAngle(orbit.dist)
  return {
    yaw: -Math.atan2(Math.sin(a), Math.cos(a) * Math.cos(orbit.el)),
    pitch: -Math.asin(Math.sin(orbit.el) * Math.cos(a)),
  }
}

/** `from`: the visitor's camera when the fall began (tanHalf: its lens), `aspect`: picture width / height. */
export function fallView(show: number, from: Orbit, tanHalf: number, aspect: number, turn: Turn = AHEAD): FallView {
  const orbit = {
    az: from.az,
    // stay on the visitor's side of the disk: crossing to the other side would go through it
    el: mix(from.el, from.el < 0 ? -0.3 : 0.3, smooth(0, 12, show)),
    dist: fallDistance(show, from.dist),
  }
  const own = ownLook(orbit)
  const pitch = Math.min(EL_LIMIT, Math.max(-EL_LIMIT, own.pitch + turn.pitch))
  const yaw = orbit.az + Math.PI - own.yaw - turn.yaw
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)]
  // 90 degrees from top to bottom, and at least 60 from side to side on a phone. It never opens so far that the black
  // circle would shrink on the screen while we fall towards it (gaining speed makes it look smaller, too).
  const wide = Math.max(1, Math.tan(Math.PI / 6) / aspect)
  const speed = infallSpeed(orbit.dist) * smooth(0, 3, show)
  const size = Math.tan(shadowEdge(orbit.dist, speed)) / Math.tan(shadowEdge(from.dist, 0)) // compared with the start
  const most = (tanHalf * size) / (1 + 0.25 * smooth(0, 20, show))
  return {
    orbit,
    tanHalf: Math.min(mix(tanHalf, wide, smooth(3, 20, show)), most),
    look: [-cy, 0, sy, -sy * sp, cp, -cy * sp, cp * sy, sp, cp * cy],
    speed,
    fade: 1 - smooth(FALL_SECONDS - 1.5, FALL_SECONDS, show),
  }
}

const mix = (a: number, b: number, f: number) => a + (b - a) * f
