// Free fall from rest far away into a non-rotating black hole. Units: Schwarzschild radius r_s = 1, c = 1.
// Everything is smooth at the horizon (r = 1): the falling person notices nothing special there.

import { CRITICAL_IMPACT } from './rays'

/** Speed of the fall at distance r, as measured by someone hovering there (c at the horizon). */
export function infallSpeed(r: number): number {
  return Math.sqrt(1 / r)
}

/**
 * Angle [rad] between straight in and the edge of the black circle, for someone at r who moves inward at speed B.
 * The black circle grows to half the view (90 degrees) at the centre, never to all of it.
 */
export function shadowEdge(r: number, B = infallSpeed(r)): number {
  const side = CRITICAL_IMPACT * B
  const spread = Math.acos(Math.min(1, CRITICAL_IMPACT / Math.hypot(r, side)))
  // inside the photon sphere (r = 1.5) the light at the edge comes from the hole's side, outside it from the sky's side
  return Math.atan2(r, side) + (r > 1.5 ? -spread : spread)
}

/** Time left on the falling person's own watch until the centre [r_s/c]. */
export function timeToCentre(r: number): number {
  return (2 / 3) * r ** 1.5
}

/** How fast a far friend sees the falling person's watch tick (1 = normal). 0 at the horizon, and they never see further. */
export function friendSeesYou(r: number): number {
  return Math.max(0, 1 - infallSpeed(r))
}

/** How fast the falling person, looking straight back, sees the far friend's watch tick (1 = normal). */
export function youSeeFriend(r: number): number {
  return 1 / (1 + infallSpeed(r))
}
