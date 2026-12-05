/**
 * The producer of the tidal-disruption show: a seeded TdeSim run on the show schedule, sampled into key frames in scene
 * coordinates. It has no DOM, no Worker and no clock of its own, so the very same code runs in the Web Worker
 * (tdeWorker.ts), in the main-thread fallback and in the synchronous stills of TdeController, and the tests cover all three.
 *
 * Scale model (the numbers are in r_s, the hole's Schwarzschild radius; c = 1, GM = 1/2):
 *  - Star radius R = 3.9 = 1.5 x the shadow radius 2.598 (the Phase 10 StarLayer disc).
 *  - massRatio m/M = 1/27 makes the tidal radius r_t = R (M/m)^(1/3) = 3 R = 11.7 r_s (a real Sun-like star would be a
 *    tiny speck, so this is deliberately a scale model; the page says so).
 *  - beta = 1.8: periapsis r_p = r_t / beta = 6.5 r_s, outside the innermost stable orbit (3) and the photon sphere (1.5).
 *    The star's inner edge reaches r_p - R = 2.6, so part of it is swallowed (about 5% of the particles).
 *  - It starts 18 r_s out on a parabolic orbit in the disk plane (tilt 2 degrees), prograde with the disk, behind and to the right
 *    of the hole as seen from the default camera. It swings round the far side (occluded by the shadow, which is fine) and
 *    reaches periapsis on the left, so it never passes in front of the shadow (see mapping.ts and its tests).
 *  - Shock stand-in: damping 0.05 per r_s/c inside 3 periapsis distances, on bound debris only (the unbound half flies off).
 *    Debris circularises into a ring at 5 to 17 r_s within a few hundred r_s/c of periapsis.
 *  - Particles that come inside r = 2 are captured (the Paczynski-Wiita marginally bound radius, see tdeSim.ts).
 */

import { GM, tidalRadius, TdeSim, type StarParams } from '../../physics/tdeSim'
import type { TdePhase } from './phase'
import { mapPositions, simToScene, TILT, yawForStart, type Mapping } from './mapping'
import { fadeAt, SHOW_DURATION, simRateAt, simTimeAt } from './schedule'

export type { TdePhase } from './phase'

/** One ready-to-render frame (see TdeController for the meaning of each field). */
export type TdeFrame = {
  n: number
  /** 3n scene coordinates in r_s. */
  pos: Float32Array
  /** n values, 0 to about 1.6: colour/brightness (about 0.2 is the star's surface orange, above 1 is white-hot). */
  heat: Float32Array
  /** The star's centre of mass in scene coordinates. */
  centre: [number, number, number]
  /** Share of the particles still within 3 R of the centre, 0..1 (never increases). */
  bound: number
  /**
   * Radius of the star's disc relative to its start radius: (bound mass fraction)^(1/3) (constant density). 1 at the
   * start, smoothed in time, never grows, and goes smoothly to 0 (the star is completely gone, nothing left to draw).
   * The star stays a sphere; only its size changes.
   */
  starRadiusFraction: number
  /**
   * Per particle, 0..1: how far it has settled into the disk, for fading it into the disk shader. It is the product of
   *  - circularity: 1 - min(|v_r| / v_t / 0.3, 1) (0 for an eccentric orbit, 1 for a circular one),
   *  - flatness: 1 - min(|y| / (0.4 r), 1) with y the height above the disk plane (the scene xz plane) and r the distance
   *    from the hole,
   * and only for debris bound to the hole and away from the star. Unbound gas and gas still in the star are 0; a particle
   * the hole has swallowed (parked at the origin) is 1 (nothing left to draw).
   */
  settled: Float32Array
  /** Hand-over to the disk, 0..1: 0 until FADE_START, then a smoothstep to 1 at the end of the show (1 = fully merged). */
  fade: number
  /** Number of periapsis passages the star has completed so far (0 before the first one; 4 at the end). Never decreases. */
  orbitCount: number
  /** Share swallowed by the hole, 0..1 (never decreases). */
  consumed: number
  phase: TdePhase
  /** Show time [s] of this frame. */
  t: number
}

/** Returned by tryNext when the deadline passed before the next key frame was reached. */
export const PENDING = Symbol('pending')

export const STAR_R = 3.9
/**
 * m/M of the scale model. 0.3 (a heavy, dense star: the Plummer self-gravity then holds a visible star together over
 * several passes) gives a tidal radius r_t = R (M/m)^(1/3) = 5.8 r_s. A real star is a speck; the page says it is a model.
 */
export const MASS_RATIO = 0.3
/** Periapsis of the first pass: 8.5 r_s (beta = r_t / r_p = 0.68, i.e. the first pass is OUTSIDE the plain tidal radius). */
export const PERIAPSIS = 8.5
export const BETA = tidalRadius({ massRatio: MASS_RATIO, radius: STAR_R }) / PERIAPSIS
/** Apoapsis of the bound orbit [r_s]: where the star starts (at rest on the orbit's far point, then falls in). */
export const START_DISTANCE = 20
/**
 * Phase 13: the star is EATEN over about four passes, not torn apart in one. The physics is the real Paczynski-Wiita
 * orbit plus mean-field self-gravity; four MODELLED stand-ins (each documented in tdeSim.ts and labelled on the page)
 * make it look like repeated partial disruption of a dense star:
 *  - release (+ releaseSpeed): the near-side funnel (mass transfer through the inner Lagrange point), stronger the
 *    closer the star is to the hole;
 *  - bindingBoost / compaction: a real star's pressure support and dense core hold on better than a Plummer sphere;
 *  - orbitDecay: the star loses orbital energy and angular momentum (mass loss, tides), so every periapsis is deeper
 *    (8.5 -> 7 -> 5.3 -> 4.1 -> 3.3 r_s);
 *  - debrisTorque + dampDebris: viscous loss of the stripped gas's angular momentum, so it plunges and is swallowed.
 */
export const STAR_PARAMS: StarParams = {
  massRatio: MASS_RATIO,
  radius: STAR_R,
  beta: BETA,
  apoapsis: START_DISTANCE,
  damping: 0.05,
  dampingReach: 3,
  captureRadius: 2,
  ghostCentre: true,
  dampBoundOnly: true,
  dampDebris: true,
  shellShare: 0.35, // outer-layer over-sampling for the visual (see tdeSim StarParams.shellShare)
  release: 0.5,
  releaseSpeed: 0.12,
  bindingBoost: 3,
  compaction: 0.2,
  orbitDecay: 3e-4,
  debrisTorque: 5e-3,
}

/** Key frames are at most this far apart in sim time (keeps linear interpolation of an orbit at r = 5 within ~0.05 r_s). */
const MAX_GAP = 4
/** ... and normally this many per show second. */
const KEY_RATE = 30
/** Heat of a particle that is still part of the star (surface orange), and the dim glow debris cools down to. */
const STAR_HEAT = 0.22
const DEBRIS_HEAT = 0.14
/** Debris glow settles to DEBRIS_HEAT with this time constant [r_s/c] once it leaves the star. */
const BASE_COOLING = 60
/** Sim heat scale: heat 0.012 gives 63% of the 1.4 range. */
const HEAT_SCALE = 0.012
const HEAT_RANGE = 1.4
/** A particle is "hot" above this sim heat (for the stream -> disk test). */
const HOT = 0.005
/** Stream -> disk: consumed and hot share must change less than this over STABLE_WINDOW sim time. */
const STABLE_WINDOW = 50
const STABLE_CONSUMED = 0.003
const STABLE_HOT = 0.03
/** Smoothing time [show s] of starRadiusFraction (it goes to 0 when the star is gone). */
const RADIUS_SMOOTH = 0.3
/** Stream -> disk also needs the bound debris circularised: this share of it with |v_r| / v_t below CIRCULAR. */
const CIRCULAR = 0.1
const CIRCULAR_SHARE = 0.88

export class TdeShow {
  readonly n: number
  readonly sim: TdeSim
  readonly mapping: Mapping
  /** Show time of the next key frame, and whether the final one was already produced. */
  private tau = 0
  private finished = false
  private readonly dt: number
  private readonly base: Float32Array // per-particle base heat (star orange fading to debris glow)
  private lastSim = 0
  private lastT = 0
  private radiusFraction = 1
  private phase: TdePhase = 'approach'
  private bound = 1
  private orbits = 0
  private prevVr = 0
  private readonly history: Array<{ s: number; c: number; h: number }> = []
  private readonly tmp = new Float64Array(3)

  constructor(n: number, seed = 1) {
    this.n = n
    this.sim = new TdeSim(n, STAR_PARAMS, seed)
    this.dt = this.sim.timeStep()
    this.mapping = { yaw: yawForStart(this.sim.centre), tilt: TILT }
    this.base = new Float32Array(n).fill(STAR_HEAT)
  }

  /** Total number of show seconds. */
  get duration(): number {
    return SHOW_DURATION
  }

  /** The next key frame (and the show time it is at), or null after the final 'done' frame. Deterministic. */
  next(): TdeFrame | null {
    return this.tryNext(Infinity) as TdeFrame | null
  }

  /**
   * Like next(), but gives up stepping when performance.now() passes `deadline` (returns PENDING; call again to carry on),
   * so the main-thread fallback can keep each slice under a few ms. The sim state is only advanced, never repeated.
   */
  tryNext(deadline: number): TdeFrame | null | typeof PENDING {
    if (this.finished) return null
    const t = this.tau
    // step the sim to the schedule's sim time for this show time (the last sub-step is shortened to land exactly on it)
    const target = simTimeAt(t)
    const { sim, dt } = this
    while (target - sim.time > 1e-6) {
      if (performance.now() > deadline) return PENDING
      sim.step(Math.min(dt, target - sim.time))
      this.countPeriapsis()
    }
    const frame = this.snapshot(t)
    if (t >= SHOW_DURATION) {
      this.finished = true
    } else {
      // next key frame: 1/KEY_RATE later, or sooner so the sim time between key frames stays <= MAX_GAP
      let d = 1 / KEY_RATE
      if (simTimeAt(t + d) - simTimeAt(t) > MAX_GAP) {
        d = MAX_GAP / simRateAt(t + 0.5 * d)
        d = MAX_GAP / simRateAt(t + 0.5 * d)
      }
      this.tau = Math.min(SHOW_DURATION, t + d)
    }
    return frame
  }

  /** A periapsis passage is the star's radial speed turning from inward to outward (checked after every sim step). */
  private countPeriapsis() {
    const g = this.sim.ghost
    if (this.sim.starSwallowed) return // a plunge into the hole is not a periapsis
    const vr = g[0] * g[3] + g[1] * g[4] + g[2] * g[5]
    if (this.prevVr < 0 && vr >= 0) this.orbits++
    this.prevVr = vr
  }

  /** Reads the sim into a frame and updates the phase machine (one phase step at most per frame, so none is skipped). */
  private snapshot(t: number): TdeFrame {
    const { sim, n } = this
    const pos = new Float32Array(3 * n)
    mapPositions(sim.pos, n, this.mapping, pos)
    const centre: [number, number, number] = [0, 0, 0]
    simToScene(sim.centre[0], sim.centre[1], sim.centre[2], this.mapping, this.tmp)
    centre[0] = this.tmp[0]
    centre[1] = this.tmp[1]
    centre[2] = this.tmp[2]

    // per-particle heat: dissipated heat (saturating) + base glow (star orange while near the star, debris glow after)
    const heat = new Float32Array(n)
    const settled = new Float32Array(n)
    const R3 = 3 * STAR_R
    const gx = sim.centre[0]
    const gy = sim.centre[1]
    const gz = sim.centre[2]
    const relax = 1 - Math.exp(-Math.max(sim.time - this.lastSim, 0) / BASE_COOLING)
    let hot = 0
    let nb = 0 // bound debris (not captured)
    let nc = 0 // ... of which nearly circular
    for (let i = 0; i < n; i++) {
      const dx = sim.pos[3 * i] - gx
      const dy = sim.pos[3 * i + 1] - gy
      const dz = sim.pos[3 * i + 2] - gz
      const nearStar = dx * dx + dy * dy + dz * dz < R3 * R3
      if (!nearStar) this.base[i] += (DEBRIS_HEAT - this.base[i]) * relax
      const h = sim.heat[i]
      if (h > HOT) hot++
      // circularisation: radial speed against sideways speed of the bound debris
      const x = sim.pos[3 * i]
      const y = sim.pos[3 * i + 1]
      const z = sim.pos[3 * i + 2]
      const r2 = x * x + y * y + z * z
      if (r2 <= 4)
        settled[i] = 1 // swallowed (parked at the origin)
      else {
        const vx = sim.vel[3 * i]
        const vy = sim.vel[3 * i + 1]
        const vz = sim.vel[3 * i + 2]
        const v2 = vx * vx + vy * vy + vz * vz
        const r = Math.sqrt(r2)
        if (0.5 * v2 - GM / (r - 1) < 0) {
          const vr = (x * vx + y * vy + z * vz) / r
          nb++
          const vt = Math.sqrt(Math.max(v2 - vr * vr, 1e-12))
          if (Math.abs(vr) < CIRCULAR * vt) nc++
          if (!nearStar) {
            const circ = 1 - Math.min(Math.abs(vr) / vt / 0.3, 1)
            const height = Math.abs(pos[3 * i + 1]) / (0.4 * r) // scene y, the height above the disk plane
            settled[i] = circ * (1 - Math.min(height, 1))
          }
        }
      }
      heat[i] = this.base[i] + HEAT_RANGE * (1 - Math.exp(-h / HEAT_SCALE))
    }
    this.lastSim = sim.time

    this.bound = Math.min(this.bound, sim.boundFraction) // the share near the star never grows back
    const consumed = sim.swallowed() / n
    this.advancePhase(t, sim.time, consumed, hot / n, nb > 0.03 * n ? nc / nb : 1)
    // the disc's radius follows the bound mass (smoothed, and it can only shrink)
    const target = Math.cbrt(Math.max(this.bound - 0.01, 0) / 0.99)
    const k = 1 - Math.exp(-Math.max(t - this.lastT, 0) / RADIUS_SMOOTH)
    this.radiusFraction = Math.min(this.radiusFraction, this.radiusFraction + (target - this.radiusFraction) * k)
    this.lastT = t
    return {
      n,
      pos,
      heat,
      settled,
      centre,
      bound: this.bound,
      starRadiusFraction: this.radiusFraction,
      orbitCount: this.orbits,
      consumed,
      phase: this.phase,
      fade: fadeAt(t),
      t,
    }
  }

  private advancePhase(t: number, s: number, consumed: number, hot: number, circular: number) {
    const { sim } = this
    this.history.push({ s, c: consumed, h: hot })
    let next: TdePhase = this.phase
    // The star is eaten over several passes, so the phases follow the bound share (monotonic), not the first pass alone.
    const gone = sim.starSwallowed || this.bound < 0.01
    switch (this.phase) {
      case 'approach':
        if (this.bound < 0.98) next = 'stretch' // the first gas leaves the star
        break
      case 'stretch':
        if (this.bound < 0.7) next = 'torn' // the funnel is established
        break
      case 'torn':
        if (this.bound < 0.3 || gone) next = 'stream' // most of the star is gas
        break
      case 'stream': {
        // "stable": the star is gone, consumed mass and hot share barely changed over the last STABLE_WINDOW of sim
        // time, and the debris left has settled (nearly circular orbits, or hardly any left)
        const old = this.history.find((e) => e.s >= s - STABLE_WINDOW)
        if (
          gone &&
          old &&
          old.s <= s - 0.9 * STABLE_WINDOW &&
          Math.abs(consumed - old.c) < STABLE_CONSUMED &&
          Math.abs(hot - old.h) < STABLE_HOT &&
          circular > CIRCULAR_SHARE
        )
          next = 'disk'
        break
      }
      default:
        break
    }
    if (t >= SHOW_DURATION) next = 'done'
    this.phase = next
    // keep the history short
    while (this.history.length > 2 && this.history[1].s < s - 2 * STABLE_WINDOW) this.history.shift()
  }
}

/** Linear blend of two frames (a at f = 0, b at f = 1); the phase is a's. Writes into `out` if it has the same n. */
export function lerpFrame(a: TdeFrame, b: TdeFrame, f: number, t: number, out?: TdeFrame): TdeFrame {
  const n = a.n
  const o: TdeFrame =
    out && out.n === n
      ? out
      : {
          n,
          pos: new Float32Array(3 * n),
          heat: new Float32Array(n),
          settled: new Float32Array(n),
          centre: [0, 0, 0],
          bound: 0,
          starRadiusFraction: 1,
          orbitCount: 0,
          fade: 0,
          consumed: 0,
          phase: a.phase,
          t,
        }
  const g = 1 - f
  for (let i = 0; i < 3 * n; i++) o.pos[i] = g * a.pos[i] + f * b.pos[i]
  for (let i = 0; i < n; i++) o.heat[i] = g * a.heat[i] + f * b.heat[i]
  for (let i = 0; i < n; i++) o.settled[i] = g * a.settled[i] + f * b.settled[i]
  for (let k = 0; k < 3; k++) o.centre[k] = g * a.centre[k] + f * b.centre[k]
  o.bound = g * a.bound + f * b.bound
  o.consumed = g * a.consumed + f * b.consumed
  o.starRadiusFraction = g * a.starRadiusFraction + f * b.starRadiusFraction
  o.fade = g * a.fade + f * b.fade
  o.orbitCount = a.orbitCount // a count, not blended
  o.phase = a.phase
  o.t = t
  return o
}

/**
 * Produces deterministic frames at arbitrary show times (the reduced-motion stills). It runs one TdeShow forward and
 * interpolates between the two key frames around the requested time; a request earlier than what it holds restarts it.
 * Used synchronously by TdeController.stillAt and inside the worker for TdeController.stillAtAsync (same numbers).
 */
export class StillMaker {
  private show: TdeShow | null = null
  private prev: TdeFrame | null = null
  private cur: TdeFrame | null = null
  readonly n: number
  readonly seed: number
  constructor(n: number, seed: number) {
    this.n = n
    this.seed = seed
  }

  /** The frame at show time s (clamped to 0..duration). A new object each call. */
  at(showSeconds: number): TdeFrame {
    const s = Math.min(Math.max(Number.isFinite(showSeconds) ? showSeconds : 0, 0), SHOW_DURATION)
    if (!this.show || !this.cur || s < (this.prev ?? this.cur).t) {
      this.show = new TdeShow(this.n, this.seed)
      this.prev = null
      this.cur = this.show.next()
    }
    while (this.cur && this.cur.t < s) {
      const nxt = this.show.next()
      if (!nxt) break
      this.prev = this.cur
      this.cur = nxt
    }
    const cur = this.cur!
    const prev = this.prev
    if (!prev || cur.t <= prev.t || s >= cur.t) return lerpFrame(cur, cur, 0, s)
    const frame = lerpFrame(prev, cur, (s - prev.t) / (cur.t - prev.t), s)
    frame.phase = prev.phase
    return frame
  }
}
