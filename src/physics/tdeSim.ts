/**
 * Tidal-disruption simulation, CPU reference: a star made of particles on a parabolic orbit around a black hole.
 * This is the reference the GPU version (scene/) is checked against, and what the unit tests run.
 *
 * Units: r_s = 1 and c = 1, so lengths are Schwarzschild radii and times are r_s/c. Then G·M = 1/2.
 *
 * What is exact (to the accuracy of the integrator):
 *  - The black hole's gravity: the Paczynski-Wiita potential  Φ = -GM / (r - 1).  It is the standard cheap stand-in for
 *    general relativity near a non-rotating hole: it puts the horizon scale at r = 1, the photon-region and the innermost
 *    stable circular orbit at r = 3 (exactly the Schwarzschild value, 6GM/c²), and it makes orbits precess.
 *  - Time stepping: leapfrog (kick-drift-kick), which conserves energy over many orbits.
 * What is modelled (and said so on the page):
 *  - Shocks: where the returning stream crosses itself near the hole, gas loses its RADIAL motion but keeps its angular
 *    momentum (see `dissipate`), so it settles onto a circular orbit at the radius that angular momentum allows, and the
 *    lost kinetic energy becomes heat. This is the standard "circularisation" picture; the rate is a made-up constant.
 *  - The star's own gravity is "mean-field": each particle feels a Plummer-sphere pull toward the star's centre, weighted
 *    by the fraction of particles still near that centre. The star is held together until the tide beats its own gravity
 *    (inside r_t = R (M/m)^(1/3), as the physics says), then it is torn, with no script. Gas pressure and shocks are not
 *    simulated here (see the stream-heating model later).
 * Particle i always gets the same random numbers (a hash of its index), so the first k particles of a large run equal a
 * small run: the GPU keeps a small CPU mirror of this class to find the star's centre without reading the GPU back.
 */

/** Smoothstep from 0 at a to 1 at b. */
function smooth(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1)
  return t * t * (3 - 2 * t)
}

/** G·M with r_s = 1, c = 1 (r_s = 2GM/c²). */
export const GM = 0.5

/** Paczynski-Wiita acceleration of a point at (x, y, z) written into out[0..2]. Needs r > 1. */
export function pwAcceleration(x: number, y: number, z: number, out: Float64Array | number[]): void {
  const r = Math.sqrt(x * x + y * y + z * z)
  const d = r - 1
  const k = -GM / (d * d * r) // a = -GM/(r-1)² · r̂
  out[0] = k * x
  out[1] = k * y
  out[2] = k * z
}

/** Specific orbital energy v²/2 + Φ_PW (a particle is bound to the black hole when it is negative). */
export const orbitalEnergy = (r: number, v2: number): number => 0.5 * v2 - GM / (r - 1)

export type StarParams = {
  /** Star mass over black-hole mass, m/M (e.g. 1 / 4.3e6 for the Sun around Sgr A*). */
  massRatio: number
  /** Star radius [r_s]. */
  radius: number
  /** Penetration factor β = r_t / r_p: 1 grazes the tidal radius, larger plunges deeper. */
  beta: number
  /** Start this many tidal radii out (the tide is negligible there). */
  startFactor?: number
  /** Radial-motion damping rate [1/(r_s/c)] near the hole once the star has passed periapsis; 0 (default) switches it off. */
  damping?: number
  /** Damping acts inside this many periapsis distances (the dense, colliding region). Default 3. */
  dampingReach?: number
  /**
   * Capture radius [r_s]. The default (1.0001) only freezes particles at the horizon, as before. A value like 2 instead
   * removes (parks at the origin, zero velocity and heat) every particle that comes inside it. Why that is physics and
   * not a fudge: at r = 2 the Paczynski-Wiita effective potential -GM/(r-1) + L²/(2r²) of an L = 2 (marginally bound)
   * orbit peaks, so a particle that is bound (E <= 0) and reaches r < 2 is certain to plunge. It also stops the big
   * time step from flinging particles that skim the horizon out at faster than light.
   */
  captureRadius?: number
  /**
   * When true the star's "centre" is the unperturbed orbit of its initial centre of mass (the "ghost", integrated in the
   * hole's gravity alone) instead of the mean of the nearby particles. The mean-based centre locks onto debris near the
   * hole once the star is torn; the ghost keeps a clean reference for "how much is still near where the star would be".
   * boundFraction is then the share of particles within 3R of the ghost.
   */
  ghostCentre?: boolean
  /**
   * When true the shock stand-in only acts on particles that are bound to the hole (orbital energy < 0). Debris that
   * is already unbound is flung out and never collides with anything again, so it should not be slowed (damping it
   * would wrongly pull the escaping half of the star back into the disk). Default false (the original behaviour).
   */
  dampBoundOnly?: boolean
  /**
   * Visual over-sampling of the star's outer layer. This share of the particles (default 0 = off, the original
   * Plummer sampling) is placed uniformly in volume in the outer shell 0.6 R..R, in addition to what the Plummer law
   * puts there, so clouds visibly peel from the limb (the shell the tide strips first). The particles are equal-weight
   * tracers of the gas, so this only changes how well the outer layer is resolved, not the star's total mass (the
   * mean-field pull uses the fixed star mass); the star is slightly less centrally concentrated than a Plummer sphere.
   */
  shellShare?: number
  /**
   * Bound eccentric orbit instead of a parabolic one: when set, the star's centre starts at this apoapsis distance [r_s]
   * (moving prograde, +z angular momentum) and its periapsis is r_t / beta, with the exact Paczynski-Wiita energy and
   * angular momentum for those two turning points. `startFactor` is then ignored.
   */
  apoapsis?: number
  /**
   * MODELLED stand-in for mass transfer through the inner Lagrange point (needs ghostCentre). While the star is within
   * about 2.2 tidal radii of the hole, each particle of the star that sits in the cone facing the hole (angle to the
   * hole direction < 37 degrees) on the star's outer part is released with a rate `release` [1/(r_s/c)] (times a tide
   * factor that grows as the star gets closer): it is given a small velocity toward the hole (about `releaseSpeed`, with a
   * few degrees of scatter) and from then on is stripped gas, no longer part of the star. The gas therefore leaves in
   * ONE narrow funnel on the near side, and the star shrinks. The plain tide of the mean-field model is kept, but see
   * `bindingBoost`. 0 (default) is off.
   */
  release?: number
  /** Speed [c] of the released gas relative to the star, directed toward the hole. Default 0.12. */
  releaseSpeed?: number
  /**
   * MODELLED: multiplies the star's self-gravity (a stand-in for the pressure support and central concentration of a
   * real star, which a Plummer mean-field model lacks), so the symmetric tide alone strips less and the funnel does the
   * work. 1 (default) is the plain mean-field value.
   */
  bindingBoost?: number
  /**
   * MODELLED stand-in for the star losing orbital energy and angular momentum (tides raised in the star, mass transfer
   * back-reaction): a tangential drag a = -orbitDecay * v_t [1/(r_s/c)] on the star's centre and on the particles that
   * are still part of the star, so each periapsis passage is deeper than the one before. 0 = off.
   */
  orbitDecay?: number
  /**
   * MODELLED stand-in for viscous angular-momentum loss of the stripped gas (accretion): the same tangential drag, with
   * this rate, on every particle that is NOT part of the star; the kinetic energy removed is added to its heat. 0 = off.
   */
  debrisTorque?: number
  /**
   * When true the shock stand-in (damping) acts on stripped gas from the start (not only after the star's first
   * periapsis) and never on particles that are still part of the star.
   */
  dampDebris?: boolean
  /**
   * Exponent p of the self-gravity weight: the star's pull is scaled by (share still in the star)^p. 1 (default) is the
   * plain mean-field value (mass lost, pull lost in proportion). A real star that loses its outer layers keeps its dense
   * core, which holds on much better than the average; p < 1 (the show uses 0.5) is the MODELLED stand-in for that,
   * so the remnant needs deeper passes to strip, as observed.
   */
  compaction?: number
  /**
   * MODELLED: share (0..1) of the stripped gas that keeps its angular momentum (it is exempt from `debrisTorque`). It is
   * the denser, slower part of the stream that circularises into a ring instead of plunging. Chosen per particle by a
   * hash of its index (deterministic). Default 0.
   */
  debrisKeep?: number
}

/** How fast heat radiates away [r_s/c]: a particle's glow fades over about this long. */
export const COOLING_TIME = 300

/** Tidal radius [r_s]: R (M/m)^(1/3). */
export const tidalRadius = (p: Pick<StarParams, 'massRatio' | 'radius'>): number =>
  p.radius * Math.cbrt(1 / p.massRatio)

/** mulberry32: a small, fast, seedable generator (returns a function giving numbers in [0, 1)). */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class TdeSim {
  readonly n: number
  readonly params: Required<StarParams>
  /** Positions and velocities, 3 numbers per particle. */
  readonly pos: Float64Array
  readonly vel: Float64Array
  /** Time since the start [r_s/c]. */
  time = 0
  /** The star's centre (mean position of the particles still near it) and the fraction of particles still there. */
  readonly centre = new Float64Array(3)
  boundFraction = 1
  /** Heat per particle (specific energy dissipated and not yet radiated): drives colour and brightness. */
  readonly heat: Float64Array
  /** The star's initial centre of mass followed on its own orbit in the hole's gravity alone: x, y, z, vx, vy, vz. */
  readonly ghost = new Float64Array(6)
  /** 1 while a particle is still part of the star (ghost mode: inside 2R of the ghost and bound to it), else 0. */
  readonly member: Uint8Array
  /** 1 for particles the funnel stand-in has released from the star (they never rejoin it). */
  readonly released: Uint8Array
  /** 1 for particles exempt from the debris torque (see StarParams.debrisKeep). */
  private readonly keeps: Uint8Array
  /** Where the funnel leaves the star's surface, the number of particles released so far. */
  releasedCount = 0
  private dtLast = 0
  private stepNo = 0

  private readonly cap2: number // squared capture radius
  /** True once the star's centre has plunged into the hole: the star is gone (no members, no self-gravity). */
  starSwallowed = false
  private readonly a = new Float64Array(3)
  private readonly plummer: number // Plummer scale length
  private readonly gm: number // G·m (the star's own)
  private readonly rt: number

  constructor(n: number, params: StarParams, seed = 1) {
    this.n = n
    this.params = {
      startFactor: 4,
      damping: 0,
      dampingReach: 3,
      captureRadius: 1,
      ghostCentre: false,
      dampBoundOnly: false,
      shellShare: 0,
      apoapsis: 0,
      release: 0,
      releaseSpeed: 0.12,
      bindingBoost: 1,
      orbitDecay: 0,
      debrisTorque: 0,
      dampDebris: false,
      compaction: 1,
      debrisKeep: 0,
      ...params,
    }
    this.cap2 = Math.max(1.0001, this.params.captureRadius ** 2)
    this.rt = tidalRadius(params)
    this.gm = GM * params.massRatio
    this.plummer = 0.35 * params.radius
    this.pos = new Float64Array(3 * n)
    this.vel = new Float64Array(3 * n)
    this.heat = new Float64Array(n)
    this.member = new Uint8Array(n).fill(1)
    this.released = new Uint8Array(n)
    this.keeps = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      const h = Math.imul(i + 7, 0x9e3779b1)
      this.keeps[i] = (Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0) / 4294967296 < this.params.debrisKeep ? 1 : 0
    }

    // 1. The star's centre on a parabolic orbit: start at periapsis and integrate BACKWARD until it is startFactor·r_t away.
    const rp = this.rt / params.beta
    const vp = Math.sqrt((2 * GM) / (rp - 1)) // parabolic: v²/2 = GM/(r-1)
    const c = { x: rp, y: 0, z: 0, vx: 0, vy: vp, vz: 0 } // moving in +y at periapsis on the +x axis
    const dt = this.timeStep()
    const a = this.a
    const ra = this.params.apoapsis
    if (ra > rp) {
      // bound orbit: same energy and angular momentum at periapsis (rp) and apoapsis (ra) of the Paczynski-Wiita potential
      const vp2 = (2 * GM * (1 / (rp - 1) - 1 / (ra - 1))) / (1 - (rp * rp) / (ra * ra))
      c.x = -ra
      c.vy = -(rp * Math.sqrt(vp2)) / ra // at apoapsis on the -x axis, moving -y (prograde: L = +z)
    }
    for (let i = 0; !(ra > rp) && i < 2_000_000; i++) {
      if (Math.hypot(c.x, c.y, c.z) >= this.params.startFactor * this.rt) break
      // leapfrog with a negative step: still symplectic and reversible
      pwAcceleration(c.x, c.y, c.z, a)
      c.vx -= 0.5 * dt * a[0]
      c.vy -= 0.5 * dt * a[1]
      c.vz -= 0.5 * dt * a[2]
      c.x -= dt * c.vx
      c.y -= dt * c.vy
      c.z -= dt * c.vz
      pwAcceleration(c.x, c.y, c.z, a)
      c.vx -= 0.5 * dt * a[0]
      c.vy -= 0.5 * dt * a[1]
      c.vz -= 0.5 * dt * a[2]
    }
    // (c.v is the true velocity at that earlier moment: stepping backward in time needs no sign flip afterwards)
    this.centre[0] = c.x
    this.centre[1] = c.y
    this.centre[2] = c.z
    this.ghost.set([c.x, c.y, c.z, c.vx, c.vy, c.vz])

    // 2. The particles: a truncated Plummer sphere around that centre, in virial equilibrium, each with its own random stream.
    const R = params.radius
    for (let i = 0; i < n; i++) {
      const r = rng((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0)
      let rad = 0
      if (this.params.shellShare > 0 && r() < this.params.shellShare) {
        // outer shell, uniform in volume between 0.6 R and R
        rad = R * Math.cbrt(0.216 + 0.784 * r())
      } else {
        do rad = this.plummer / Math.sqrt(Math.pow(Math.max(r(), 1e-9), -2 / 3) - 1)
        while (rad > R) // truncated at the star's radius
      }
      const cosT = 2 * r() - 1
      const sinT = Math.sqrt(1 - cosT * cosT)
      const phi = 2 * Math.PI * r()
      const sigma = Math.sqrt(
        (this.gm * this.params.bindingBoost) / (6 * Math.sqrt(rad * rad + this.plummer * this.plummer)),
      )
      const gauss = () => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r())
      this.pos[3 * i] = c.x + rad * sinT * Math.cos(phi)
      this.pos[3 * i + 1] = c.y + rad * sinT * Math.sin(phi)
      this.pos[3 * i + 2] = c.z + rad * cosT
      this.vel[3 * i] = c.vx + sigma * gauss()
      this.vel[3 * i + 1] = c.vy + sigma * gauss()
      this.vel[3 * i + 2] = c.vz + sigma * gauss()
    }
    this.updateCentre()
  }

  /** A step small enough for the star's own dynamics and for the orbit at periapsis. */
  timeStep(): number {
    const rp = this.rt / this.params.beta
    const orbit = Math.sqrt(Math.pow(Math.max(rp - 1, 0.5), 3) / GM) // dynamical time at periapsis
    const inner = Math.sqrt(Math.pow(0.35 * this.params.radius, 3) / (GM * this.params.massRatio)) // the star's own
    return Math.min(0.02 * orbit, 0.05 * inner, 0.5)
  }

  /** Mean position of the particles within 3R of the previous centre, and their fraction (the centre follows the bound part). */
  private updateCentre() {
    const R3 = 3 * this.params.radius
    if (this.params.ghostCentre && !this.starSwallowed) {
      const g = this.ghost
      if (this.params.captureRadius > 1 && g[0] * g[0] + g[1] * g[1] + g[2] * g[2] <= this.cap2) {
        // the star's centre fell inside the capture radius: the whole star goes with it
        this.starSwallowed = true
        g.fill(0)
      }
    }
    if (this.params.ghostCentre && this.starSwallowed) {
      this.member.fill(0)
      this.boundFraction = 0
      this.centre.fill(0)
      return
    }
    if (this.params.ghostCentre) {
      // centre = the ghost. A particle is still part of the star when it is inside 2R of the ghost AND bound to the star
      // (its energy relative to the ghost's motion in the star's Plummer potential is negative): stripped gas gains
      // relative speed and leaves, so the count falls as the star is eaten, even while the gas is still close by.
      this.centre.set(this.ghost.subarray(0, 3))
      const { pos, vel, member, n } = this
      const s2 = this.plummer * this.plummer
      const reach2 = 4 * this.params.radius * this.params.radius
      const mgm =
        this.gm * this.params.bindingBoost * Math.pow(Math.max(this.boundFraction, 0.05), this.params.compaction) // the star's remaining mass
      const [gx, gy, gz, gvx, gvy, gvz] = this.ghost
      let near = 0
      for (let i = 0, j = 0; i < n; i++, j += 3) {
        const dx = pos[j] - gx
        const dy = pos[j + 1] - gy
        const dz = pos[j + 2] - gz
        const d2 = dx * dx + dy * dy + dz * dz
        let m = 0
        if (d2 < reach2) {
          const wx = vel[j] - gvx
          const wy = vel[j + 1] - gvy
          const wz = vel[j + 2] - gvz
          if (0.5 * (wx * wx + wy * wy + wz * wz) < mgm / Math.sqrt(d2 + s2)) m = 1
        }
        if (this.released[i]) m = 0
        member[i] = m
        near += m
      }
      near -= this.releaseFunnel(near)
      this.boundFraction = near / n
      return
    }
    let sx = 0
    let sy = 0
    let sz = 0
    let k = 0
    for (let i = 0; i < this.n; i++) {
      const dx = this.pos[3 * i] - this.centre[0]
      const dy = this.pos[3 * i + 1] - this.centre[1]
      const dz = this.pos[3 * i + 2] - this.centre[2]
      if (dx * dx + dy * dy + dz * dz < R3 * R3) {
        sx += this.pos[3 * i]
        sy += this.pos[3 * i + 1]
        sz += this.pos[3 * i + 2]
        k++
      }
    }
    if (k > 0) {
      this.centre[0] = sx / k
      this.centre[1] = sy / k
      this.centre[2] = sz / k
    }
    this.boundFraction = k / this.n
  }

  /**
   * The funnel stand-in (see StarParams.release): releases some of the star's near-side outer particles toward the hole.
   * Deterministic (a hash of the particle index and the step number). Returns how many particles were released.
   */
  private releaseFunnel(members: number): number {
    const { release, releaseSpeed } = this.params
    if (!(release > 0) || this.dtLast <= 0 || members === 0) return 0
    const [gx, gy, gz, gvx, gvy, gvz] = this.ghost
    const cl = Math.hypot(gx, gy, gz)
    const tide = smooth(2.2 * this.rt, 1.4 * this.rt, cl) * Math.pow((1.4 * this.rt) / Math.max(cl, 2), 2)
    if (tide <= 0) return 0
    const p = 1 - Math.exp(-release * tide * this.dtLast)
    const hx = -gx / cl
    const hy = -gy / cl
    const hz = -gz / cl
    // the outer part of the star: beyond 0.5 of its current radius (R times the cube root of what is left)
    const edge = 0.5 * this.params.radius * Math.cbrt(Math.max(this.boundFraction, 0.02))
    let k = 0
    for (let i = 0; i < this.n; i++) {
      if (!this.member[i]) continue
      const dx = this.pos[3 * i] - gx
      const dy = this.pos[3 * i + 1] - gy
      const dz = this.pos[3 * i + 2] - gz
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d < edge || (dx * hx + dy * hy + dz * hz) / d < 0.8) continue // not on the near-side surface cone (37 degrees)
      const h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(this.stepNo + 1, 0x85ebca6b)
      const u = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0) / 4294967296
      if (u >= p) continue
      // release: leave with the star's velocity plus a push toward the hole (a few degrees of scatter from the index hash)
      const a1 = ((Math.imul(h, 0x297a2d39) >>> 0) / 4294967296 - 0.5) * 0.25
      const a2 = ((Math.imul(h ^ 0x5bd1e995, 0x68e31da4) >>> 0) / 4294967296 - 0.5) * 0.25
      // sideways scatter directions (roughly perpendicular to the hole direction)
      const ux = -hy
      const uy = hx
      const ul = Math.hypot(ux, uy) || 1
      this.vel[3 * i] = gvx + releaseSpeed * (hx + a1 * (ux / ul))
      this.vel[3 * i + 1] = gvy + releaseSpeed * (hy + a1 * (uy / ul))
      this.vel[3 * i + 2] = gvz + releaseSpeed * (hz + a2)
      this.released[i] = 1
      this.member[i] = 0
      k++
    }
    this.releasedCount += k
    return k
  }

  /**
   * Half-kick (velocity += h * acceleration) of every live particle: black-hole gravity plus the star's mean-field pull.
   * Written as one tight loop over the typed arrays with the constants hoisted (this is the hot loop of the whole show);
   * if `drift` is set the particle is also moved by `drift * v` right after its kick (kick and drift of one particle
   * do not depend on the others, so fusing them gives the same numbers as two separate loops).
   */
  private kick(h: number, drift: number) {
    const { pos, vel, heat, member, released, n, cap2 } = this
    const cx = this.centre[0]
    const cy = this.centre[1]
    const cz = this.centre[2]
    const s2 = this.plummer * this.plummer
    const kg =
      this.boundFraction > 0
        ? -this.gm * this.params.bindingBoost * Math.pow(this.boundFraction, this.params.compaction)
        : 0
    const { orbitDecay, debrisTorque } = this.params
    const extra = orbitDecay > 0 || debrisTorque > 0
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      let x = pos[j]
      let y = pos[j + 1]
      let z = pos[j + 2]
      const r2 = x * x + y * y + z * z
      if (r2 <= cap2) continue // swallowed
      // Paczynski-Wiita: a = -GM / (r-1)^2 * r_hat
      const r = Math.sqrt(r2)
      const d = r - 1
      const kb = -GM / (d * d * r)
      // star's Plummer pull toward its centre, weighted by the bound share
      const dx = x - cx
      const dy = y - cy
      const dz = z - cz
      const d2 = dx * dx + dy * dy + dz * dz
      const q = d2 + s2
      // gas the funnel stand-in released has left the star's Hill sphere: it no longer feels the star's pull (MODELLED)
      const ks = released[i] ? 0 : kg / (q * Math.sqrt(q)) // q^(3/2)
      let ax = kb * x + ks * dx
      let ay = kb * y + ks * dy
      let az = kb * z + ks * dz
      if (extra) {
        const g = member[i] ? orbitDecay : this.keeps[i] ? 0 : debrisTorque
        if (g > 0) {
          // tangential drag: remove the velocity component perpendicular to the radius vector
          const vr = (vel[j] * x + vel[j + 1] * y + vel[j + 2] * z) / r2
          const tx = vel[j] - vr * x
          const ty = vel[j + 1] - vr * y
          const tz = vel[j + 2] - vr * z
          ax -= g * tx
          ay -= g * ty
          az -= g * tz
          if (!member[i]) heat[i] += h * g * (tx * tx + ty * ty + tz * tz) // the lost kinetic energy becomes heat
        }
      }
      const vx = (vel[j] += h * ax)
      const vy = (vel[j + 1] += h * ay)
      const vz = (vel[j + 2] += h * az)
      if (drift !== 0) {
        x += drift * vx
        y += drift * vy
        z += drift * vz
        pos[j] = x
        pos[j + 1] = y
        pos[j + 2] = z
      }
    }
  }

  /** Advance every particle by dt with leapfrog (kick-drift-kick). Particles that fall inside the capture radius are frozen/parked. */
  step(dt: number): void {
    const { n } = this
    this.dtLast = dt
    this.stepNo++
    this.kick(0.5 * dt, dt) // first half-kick fused with the drift
    this.ghostKick(0.5 * dt)
    for (let k = 0; k < 3; k++) this.ghost[k] += dt * this.ghost[3 + k]
    this.capture()
    this.updateCentre()
    // second half-kick
    this.kick(0.5 * dt, 0)
    this.ghostKick(0.5 * dt)
    this.time += dt
    if (this.params.damping > 0 && (this.params.dampDebris || this.pastPeriapsis())) this.dissipate(dt)
    const cool = Math.exp(-dt / COOLING_TIME)
    const heat = this.heat
    for (let i = 0; i < n; i++) heat[i] *= cool
  }

  /** Half-kick of the ghost orbit (the same leapfrog as the particles, black-hole gravity only). */
  private ghostKick(h: number) {
    if (this.starSwallowed) return
    pwAcceleration(this.ghost[0], this.ghost[1], this.ghost[2], this.a)
    for (let k = 0; k < 3; k++) this.ghost[3 + k] += h * this.a[k]
    const g = this.params.orbitDecay
    if (g > 0) {
      // the star's modelled orbital decay: tangential drag on its centre too (see StarParams.orbitDecay)
      const [x, y, z, vx, vy, vz] = this.ghost
      const vr = (vx * x + vy * y + vz * z) / (x * x + y * y + z * z)
      this.ghost[3] -= h * g * (vx - vr * x)
      this.ghost[4] -= h * g * (vy - vr * y)
      this.ghost[5] -= h * g * (vz - vr * z)
    }
  }

  /** With captureRadius > 1: park every particle that came inside it at the origin (see StarParams.captureRadius). */
  private capture() {
    if (this.params.captureRadius <= 1) return
    for (let i = 0; i < this.n; i++) {
      const x = this.pos[3 * i]
      const y = this.pos[3 * i + 1]
      const z = this.pos[3 * i + 2]
      const r2 = x * x + y * y + z * z
      if (r2 > this.cap2 || r2 === 0) continue
      this.pos.fill(0, 3 * i, 3 * i + 3)
      this.vel.fill(0, 3 * i, 3 * i + 3)
      this.heat[i] = 0
    }
  }

  /** True once the star's centre has passed periapsis and is moving outward again. */
  private periapsisPassed = false
  private pastPeriapsis(): boolean {
    if (!this.periapsisPassed) {
      const r = Math.hypot(this.centre[0], this.centre[1], this.centre[2])
      // radial speed (times r) of the star: the ghost's in ghost mode, else particle 0's (the original behaviour)
      const v = this.params.ghostCentre ? this.ghost.subarray(3, 6) : this.vel
      const vr = this.centre[0] * v[0] + this.centre[1] * v[1] + this.centre[2] * v[2]
      if (r < (this.rt / this.params.beta) * 1.05 && vr > 0) this.periapsisPassed = true
    }
    return this.periapsisPassed
  }

  /**
   * Shock stand-in: inside `dampingReach` periapsis distances, scale each particle's radial velocity by exp(-λ dt).
   * The sideways part is untouched, so angular momentum r × v is conserved exactly; the kinetic energy removed is added
   * to the particle's heat. Energy never increases.
   */
  dissipate(dt: number): void {
    const reach = this.params.dampingReach * (this.rt / this.params.beta)
    const k = Math.exp(-this.params.damping * dt)
    for (let i = 0; i < this.n; i++) {
      const x = this.pos[3 * i]
      const y = this.pos[3 * i + 1]
      const z = this.pos[3 * i + 2]
      const r2 = x * x + y * y + z * z
      if (r2 <= this.cap2 || r2 > reach * reach) continue
      if (this.params.dampDebris && this.member[i]) continue // the star itself is not a shock
      const vx = this.vel[3 * i]
      const vy = this.vel[3 * i + 1]
      const vz = this.vel[3 * i + 2]
      if (this.params.dampBoundOnly && orbitalEnergy(Math.sqrt(r2), vx * vx + vy * vy + vz * vz) >= 0) continue
      const vr = (x * vx + y * vy + z * vz) / Math.sqrt(r2) // radial speed
      const dv = vr * (k - 1) // change in radial speed (negative when moving outward)
      const r = Math.sqrt(r2)
      this.vel[3 * i] += (dv * x) / r
      this.vel[3 * i + 1] += (dv * y) / r
      this.vel[3 * i + 2] += (dv * z) / r
      this.heat[i] += 0.5 * vr * vr * (1 - k * k)
    }
  }

  /** Specific orbital energy of each particle about the black hole (negative: bound). Swallowed ones are NaN. */
  orbitalEnergies(): Float64Array {
    const e = new Float64Array(this.n)
    for (let i = 0; i < this.n; i++) {
      const r = Math.hypot(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2])
      e[i] =
        r * r <= this.cap2
          ? NaN
          : orbitalEnergy(r, this.vel[3 * i] ** 2 + this.vel[3 * i + 1] ** 2 + this.vel[3 * i + 2] ** 2)
    }
    return e
  }

  /** Number of particles that have fallen inside the horizon. */
  swallowed(): number {
    let k = 0
    for (let i = 0; i < this.n; i++)
      if (this.pos[3 * i] ** 2 + this.pos[3 * i + 1] ** 2 + this.pos[3 * i + 2] ** 2 <= this.cap2) k++
    return k
  }
}
