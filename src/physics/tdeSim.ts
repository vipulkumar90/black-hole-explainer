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
}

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

  private readonly a = new Float64Array(3)
  private readonly plummer: number // Plummer scale length
  private readonly gm: number // G·m (the star's own)
  private readonly rt: number

  constructor(n: number, params: StarParams, seed = 1) {
    this.n = n
    this.params = { startFactor: 4, ...params }
    this.rt = tidalRadius(params)
    this.gm = GM * params.massRatio
    this.plummer = 0.35 * params.radius
    this.pos = new Float64Array(3 * n)
    this.vel = new Float64Array(3 * n)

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

    // 2. The particles: a truncated Plummer sphere around that centre, in virial equilibrium, each with its own random stream.
    const R = params.radius
    for (let i = 0; i < n; i++) {
      const r = rng((seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0)
      let rad = 0
      do rad = this.plummer / Math.sqrt(Math.pow(Math.max(r(), 1e-9), -2 / 3) - 1)
      while (rad > R) // truncated at the star's radius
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

  /** Total acceleration of particle i (black hole + the star's mean-field pull) into this.a. */
  private accel(i: number, x: number, y: number, z: number) {
    pwAcceleration(x, y, z, this.a)
    const dx = x - this.centre[0]
    const dy = y - this.centre[1]
    const dz = z - this.centre[2]
    const s = this.plummer
    const k = (-this.gm * this.boundFraction) / Math.pow(dx * dx + dy * dy + dz * dz + s * s, 1.5)
    this.a[0] += k * dx
    this.a[1] += k * dy
    this.a[2] += k * dz
    void i
  }

  /** Advance every particle by dt with leapfrog (kick-drift-kick). Particles that fall inside r = 1 are frozen there. */
  step(dt: number): void {
    const { pos, vel, n } = this
    for (let i = 0; i < n; i++) {
      const x = pos[3 * i]
      const y = pos[3 * i + 1]
      const z = pos[3 * i + 2]
      if (x * x + y * y + z * z <= 1.0001) continue // swallowed
      this.accel(i, x, y, z)
      vel[3 * i] += 0.5 * dt * this.a[0]
      vel[3 * i + 1] += 0.5 * dt * this.a[1]
      vel[3 * i + 2] += 0.5 * dt * this.a[2]
    }
    for (let i = 0; i < n; i++) {
      const r2 = pos[3 * i] ** 2 + pos[3 * i + 1] ** 2 + pos[3 * i + 2] ** 2
      if (r2 <= 1.0001) continue
      pos[3 * i] += dt * vel[3 * i]
      pos[3 * i + 1] += dt * vel[3 * i + 1]
      pos[3 * i + 2] += dt * vel[3 * i + 2]
    }
    this.updateCentre()
    for (let i = 0; i < n; i++) {
      const x = pos[3 * i]
      const y = pos[3 * i + 1]
      const z = pos[3 * i + 2]
      if (x * x + y * y + z * z <= 1.0001) continue
      this.accel(i, x, y, z)
      vel[3 * i] += 0.5 * dt * this.a[0]
      vel[3 * i + 1] += 0.5 * dt * this.a[1]
      vel[3 * i + 2] += 0.5 * dt * this.a[2]
    }
    this.time += dt
  }

  /** Specific orbital energy of each particle about the black hole (negative: bound). Swallowed ones are NaN. */
  orbitalEnergies(): Float64Array {
    const e = new Float64Array(this.n)
    for (let i = 0; i < this.n; i++) {
      const r = Math.hypot(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2])
      e[i] =
        r <= 1.0001 ? NaN : orbitalEnergy(r, this.vel[3 * i] ** 2 + this.vel[3 * i + 1] ** 2 + this.vel[3 * i + 2] ** 2)
    }
    return e
  }

  /** Number of particles that have fallen inside the horizon. */
  swallowed(): number {
    let k = 0
    for (let i = 0; i < this.n; i++)
      if (Math.hypot(this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]) <= 1.0001) k++
    return k
  }
}
