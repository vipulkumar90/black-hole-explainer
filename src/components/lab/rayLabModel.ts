/**
 * The light-ray lab's logic without any drawing or React: what a traced ray means in words, the evenly spaced "beam"
 * of rays, and the checks for the three challenges. Pure functions so they can be unit-tested (rayLabModel.test.ts).
 */

import { CRITICAL_IMPACT, type RayResult } from '../../physics/rays'

/** Impact parameters the aim control and the picture cover, in horizon radii, either side of the centre. */
export const MAX_AIM = 8
/** How close (horizon radii) to the shadow's edge counts as "at the edge". */
export const EDGE_TOLERANCE = 0.1

/** What to say about a ray: which sentence, plus the numbers it needs. */
export type RaySummary =
  { kind: 'swallowed' } | { kind: 'escaped'; degrees: number } | { kind: 'looped'; degrees: number; turns: number }

export function summarise(r: RayResult): RaySummary {
  if (r.outcome === 'swallowed') return { kind: 'swallowed' }
  const degrees = (r.deflection * 180) / Math.PI
  if (r.outcome === 'looped') return { kind: 'looped', degrees, turns: r.deflection / (2 * Math.PI) }
  return { kind: 'escaped', degrees }
}

/** True when an aim is within EDGE_TOLERANCE of the critical impact parameter (either side of the hole). */
export const atShadowEdge = (b: number): boolean => Math.abs(Math.abs(b) - CRITICAL_IMPACT) <= EDGE_TOLERANCE

/**
 * The beam: `count` parallel rays evenly spaced between -MAX_AIM·0.95 and +MAX_AIM·0.95 (odd, so one is dead centre),
 * plus one ray hugging the shadow's edge on each side. Only rays aimed within about 0.07 of the edge loop right back
 * round the hole (see physics/rays.test.ts), so an even spacing would never show one.
 */
export function beamImpacts(count = 21): number[] {
  const n = count % 2 === 0 ? count + 1 : count
  const edge = MAX_AIM * 0.95
  const even = Array.from({ length: n }, (_, i) => -edge + (2 * edge * i) / (n - 1))
  const hug = CRITICAL_IMPACT + 0.03
  return [...even, hug, -hug].sort((a, b) => a - b)
}

/** The three challenges, each decided from one aimed ray. */
export type ChallengeId = 'pass' | 'turn' | 'edge'
export const CHALLENGES: readonly ChallengeId[] = ['pass', 'turn', 'edge']

export function challengeMet(id: ChallengeId, b: number, r: RayResult): boolean {
  switch (id) {
    case 'pass': // passes by and keeps going, bent a little but noticeably (a quarter of a degree up to 20 degrees)
      return r.outcome === 'escaped' && r.deflection > 0.004 && r.deflection < (20 * Math.PI) / 180
    case 'turn': // bent by more than a right angle (only possible within about 3 horizon radii of the centre)
      return r.outcome !== 'swallowed' && r.deflection > Math.PI / 2
    case 'edge': // just outside the shadow, not swallowed
      return r.outcome !== 'swallowed' && atShadowEdge(b)
  }
}
