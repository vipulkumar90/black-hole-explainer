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

  private readonly cap2: number // squared capture radius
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
      ...params,
    }
    this.cap2 = Math.max(1.0001, this.params.captureRadius ** 2)
    this.rt = tidalRadius(params)
    this.gm = GM * params.massRatio
    this.plummer = 0.35 * params.radius
    this.pos = new Float64Array(3 * n)
    this.vel = new Float64Array(3 * n)
    this.heat = new Float64Array(n)

    // 1. The star's centre on a parabolic orbit: start at periapsis and integrate BACKWARD until it is startFactor·r_t away.
    const rp = this.rt / params.beta
    const vp = Math.sqrt((2 * GM) / (rp - 1)) // parabolic: v²/2 = GM/(r-1)
    const c = { x: rp, y: 0, z: 0, vx: 0, vy: vp, vz: 0 } // moving in +y at periapsis on the +x axis
    const dt = this.timeStep()
    const a = this.a
    for (let i = 0; i < 2_000_000; i++) {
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
      const sigma = Math.sqrt(this.gm / (6 * Math.sqrt(rad * rad + this.plummer * this.plummer)))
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
    if (this.params.ghostCentre) {
      // centre = the ghost; only count the particles near it
      this.centre.set(this.ghost.subarray(0, 3))
      let near = 0
      for (let i = 0; i < this.n; i++) {
        const dx = this.pos[3 * i] - this.centre[0]
        const dy = this.pos[3 * i + 1] - this.centre[1]
        const dz = this.pos[3 * i + 2] - this.centre[2]
        if (dx * dx + dy * dy + dz * dz < R3 * R3) near++
      }
      this.boundFraction = near / this.n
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
   * Half-kick (velocity += h * acceleration) of every live particle: black-hole gravity plus the star's mean-field pull.
   * Written as one tight loop over the typed arrays with the constants hoisted (this is the hot loop of the whole show);
   * if `drift` is set the particle is also moved by `drift * v` right after its kick (kick and drift of one particle
   * do not depend on the others, so fusing them gives the same numbers as two separate loops).
   */
  private kick(h: number, drift: number) {
    const { pos, vel, n, cap2 } = this
    const cx = this.centre[0]
    const cy = this.centre[1]
    const cz = this.centre[2]
    const s2 = this.plummer * this.plummer
    const kg = -this.gm * this.boundFraction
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
      const q = dx * dx + dy * dy + dz * dz + s2
      const ks = kg / (q * Math.sqrt(q)) // q^(3/2)
      const vx = (vel[j] += h * (kb * x + ks * dx))
      const vy = (vel[j + 1] += h * (kb * y + ks * dy))
      const vz = (vel[j + 2] += h * (kb * z + ks * dz))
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
    this.kick(0.5 * dt, dt) // first half-kick fused with the drift
    this.ghostKick(0.5 * dt)
    for (let k = 0; k < 3; k++) this.ghost[k] += dt * this.ghost[3 + k]
    this.capture()
    this.updateCentre()
    // second half-kick
    this.kick(0.5 * dt, 0)
    this.ghostKick(0.5 * dt)
    this.time += dt
    if (this.params.damping > 0 && this.pastPeriapsis()) this.dissipate(dt)
    const cool = Math.exp(-dt / COOLING_TIME)
    const heat = this.heat
    for (let i = 0; i < n; i++) heat[i] *= cool
  }

  /** Half-kick of the ghost orbit (the same leapfrog as the particles, black-hole gravity only). */
  private ghostKick(h: number) {
    pwAcceleration(this.ghost[0], this.ghost[1], this.ghost[2], this.a)
    for (let k = 0; k < 3; k++) this.ghost[3 + k] += h * this.a[k]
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
