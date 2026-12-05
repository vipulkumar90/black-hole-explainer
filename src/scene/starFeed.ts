/**
 * Small pure helpers for "Feed it a star" as the renderer uses them. The star itself is no longer a choreography here:
 * the particles come from the simulation in ./tde (TdeController); this file only keeps what the renderer must decide.
 *  - the phase names (the caption in the sandbox follows them),
 *  - the show times of the four still pictures reduced-motion users step through,
 *  - how visible the Phase 10 star disc (the star's body) is while it comes apart (cross-fade into the particles),
 *  - how bright the disk is while the gas falls in (flare, then decay).
 */

/** Steps of the effect, in order. (After the last one the effect ends: the listener gets null.) */
export type StarPhase = 'approach' | 'stretch' | 'torn' | 'stream' | 'disk'

/** Show-time seconds of the reduced-motion stills: approach, stretching, torn apart, the disk after. */
export const STAR_STILLS = [2.5, 5, 8, 18] as const

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Opacity of the star's disc: the full star while bound > 0.9, gone by bound 0.3. */
export function starBodyOpacity(bound: number): number {
  return smooth(0.3, 0.9, bound)
}

/** How strongly mass falling in lights the disk: each unit of consumed fraction adds this much "excess" (see stepFlare). */
const FLARE_PER_MASS = 50 // the scale-model star only ever loses about 5% of its mass into the hole
/** The excess relaxes back toward 0 with this time constant (seconds): the flare fades once the star has been eaten. */
const FLARE_DECAY = 3

/**
 * One step of the flare "excess" e (>= 0): it grows with the mass `dConsumed` (a fraction of the star, 0..1) that fell in
 * since the last step and decays exponentially with time `dt` (seconds).
 */
export function stepFlare(e: number, dConsumed: number, dt: number): number {
  return e * Math.exp(-Math.max(0, dt) / FLARE_DECAY) + FLARE_PER_MASS * Math.max(0, dConsumed)
}

/** The disk brightness factor for an excess: 1 with none, saturating smoothly at 2.5 (up to about 2.5x as the star falls in). */
export function diskGainFromFlare(e: number): number {
  return 1 + 1.5 * Math.tanh(Math.max(0, e) / 1.5)
}

/** The gain a still picture shows (no history to decay from): as if the mass fell in just now, weaker once the disk has formed. */
export function stillDiskGain(consumed: number, phase: string): number {
  const e = FLARE_PER_MASS * consumed * (phase === 'disk' ? 0.4 : 1)
  return diskGainFromFlare(e)
}
