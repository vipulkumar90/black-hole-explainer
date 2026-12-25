/**
 * The gas simulation behind "Feed it a star": a star made of real gas, torn apart by a black hole. It is far too slow to
 * run in the page, so scripts/bake-tde.ts runs it once and saves the result, which the page plays back.
 *
 * Method: smoothed particle hydrodynamics (SPH). Every particle is a lump of gas whose density is a smooth average over
 * its neighbours. Units: r_s = 1, c = 1, so the hole's G·M = 1/2; masses below are G·m.
 *
 * Computed:
 *  - the hole's gravity, as the Paczynski-Wiita potential -GM/(r-1): the usual cheap stand-in for general relativity,
 *    with the right innermost stable orbit (r = 3) and orbits that precess;
 *  - the star's own gravity: near gas particle by particle, far clumps as one lump each (a Barnes-Hut tree);
 *  - gas pressure, P = K rho^(5/3), starting from a star in balance (a Lane-Emden polytrope, n = 1.5);
 *  - shocks, with the standard artificial viscosity (Monaghan 1997).
 * Modelled:
 *  - shock heat is only recorded for the picture (as if it were radiated away at once): it does not raise the pressure;
 *  - `drain`: a slow drag that lets settled gas spiral into the hole. In nature magnetic turbulence does this, over far
 *    longer times. It only acts after `drainFrom`, so it plays no part in the tearing or the stream;
 *  - gas inside r = 2 is swallowed: a bound particle that deep cannot come back out.
 */

export const GM = 0.5
/** Gas inside this radius is swallowed (the Paczynski-Wiita marginally bound orbit). */
export const CAPTURE_R = 2

export type SphParams = {
  /** Roughly how many particles (they start on a lattice, so the exact count differs a little). */
  n: number
  /** Star mass over hole mass. */
  massRatio: number
  /** Star radius [r_s]. */
  radius: number
  /** Closest and farthest points of the star's orbit [r_s]. */
  periapsis: number
  apoapsis: number
  /** Drag rate [c/r_s] of the modelled drain, and the time it starts. */
  drain?: number
  drainFrom?: number
}

/** Paczynski-Wiita speed at the far point of an orbit with these two turning points. */
export function apoapsisSpeed(rp: number, ra: number): number {
  const vp2 = (2 * GM * (1 / (rp - 1) - 1 / (ra - 1))) / (1 - (rp / ra) ** 2)
  return (rp * Math.sqrt(vp2)) / ra
}

/** The Lane-Emden n = 1.5 star: enclosed mass (0..1) against radius (0..1). */
function laneEmden(): { x: number[]; m: number[] } {
  const x: number[] = []
  const m: number[] = []
  const d = 1e-3
  let xi = d
  let theta = 1
  let slope = -xi / 3
  while (theta > 0) {
    x.push(xi)
    m.push(-xi * xi * slope)
    slope += d * (-Math.pow(theta, 1.5) - (2 * slope) / xi)
    theta += d * slope
    xi += d
  }
  const X = x[x.length - 1]
  const M = m[m.length - 1]
  return { x: x.map((v) => v / X), m: m.map((v) => v / M) }
}

/** Cubic spline kernel and its slope, support 2h. */
const kernel = (r: number, h: number): number => {
  const q = r / h
  if (q >= 2) return 0
  return (q < 1 ? 1 - 1.5 * q * q + 0.75 * q * q * q : 0.25 * (2 - q) ** 3) / (Math.PI * h * h * h)
}
const kernelSlope = (r: number, h: number): number => {
  const q = r / h
  if (q >= 2) return 0
  return (q < 1 ? -3 * q + 2.25 * q * q : -0.75 * (2 - q) ** 2) / (Math.PI * h * h * h * h)
}

const H_MAX = 0.8 // lone particles far from any gas stop growing here [star radii]
const ETA = 1.25 // smoothing length in units of the local particle spacing
const COOLING = 0.4 // shock glow fades over about this long [the time scale of the star's orbit, sqrt(apoapsis^3 / GM)]
const NODE = 8 // numbers per tree node
const LEAF = 10 // particles in the smallest boxes
const OPEN = 0.35 // a box pulls as one lump when its radius is under this share of its distance

export class TdeSph {
  readonly n: number
  readonly m: number // G x mass of one particle
  readonly pos: Float64Array
  readonly vel: Float64Array
  readonly h: Float64Array
  readonly rho: Float64Array
  /** Recent shock heating per particle (specific energy, fading): drives the colour only. */
  readonly heat: Float64Array
  readonly dead: Uint8Array
  readonly params: Required<SphParams>
  time = 0
  /** False while the star settles into balance on its own; launch() switches the hole on. */
  private hole = false
  private readonly acc: Float64Array
  private readonly heating: Float64Array
  private readonly K: number
  private readonly soft2: number
  private pairs = new Int32Array(1 << 20)
  private dists = new Float64Array(1 << 19)
  private dt = 0
  private readonly order: Int32Array // particles, sorted into the tree's boxes
  private readonly nodes: Float64Array

  constructor(params: SphParams) {
    this.params = { drain: 0, drainFrom: Infinity, ...params }
    const { radius: R, massRatio } = params
    const gm = GM * massRatio
    const pts = latticeBall(params.n)
    const n = (this.n = pts.length)
    this.m = gm / n
    // the polytropic constant of an n = 1.5 star of this mass and radius (with G folded into the masses)
    this.K = 0.4242 * Math.cbrt(gm) * R
    this.soft2 = (0.06 * R) ** 2
    this.pos = new Float64Array(3 * n)
    this.vel = new Float64Array(3 * n)
    this.acc = new Float64Array(3 * n)
    this.h = new Float64Array(n).fill(2.4 * R * Math.cbrt(1 / n))
    this.rho = new Float64Array(n)
    this.heat = new Float64Array(n)
    this.heating = new Float64Array(n)
    this.dead = new Uint8Array(n)
    this.order = new Int32Array(n)
    this.nodes = new Float64Array(2 * n * NODE)
    // squeeze the uniform ball radially until it has the star's mass profile
    const star = laneEmden()
    for (let i = 0; i < n; i++) {
      const p = pts[i]
      const r = Math.hypot(p[0], p[1], p[2])
      let k = 0
      while (k < star.m.length - 1 && star.m[k] < r ** 3) k++
      const s = (star.x[k] * R) / r
      for (let c = 0; c < 3; c++) this.pos[3 * i + c] = p[c] * s
    }
    this.forces()
  }

  /** Lets the star settle into balance (damped), before it meets the hole. */
  relax(steps: number): void {
    const { pos, vel, acc, n } = this
    for (let s = 0; s < steps; s++) {
      for (let c = 0; c < 3 * n; c++) {
        vel[c] = (vel[c] + this.dt * acc[c]) * 0.93
        pos[c] += this.dt * vel[c]
      }
      this.forces()
    }
    vel.fill(0)
    this.forces()
  }

  /** Puts the star at the far point of its orbit (on the -x axis, moving toward -y: anticlockwise) and turns the hole on. */
  launch(): void {
    const { periapsis: rp, apoapsis: ra } = this.params
    const v = apoapsisSpeed(rp, ra)
    for (let i = 0; i < this.n; i++) {
      this.pos[3 * i] -= ra
      this.vel[3 * i + 1] -= v
    }
    this.hole = true
    this.forces()
  }

  /**
   * One leapfrog (kick-drift-kick) step, as long as is safe but at most `max`. Returns the time advanced. Between the
   * kicks from the other gas, every particle follows the hole's pull in short steps of its own (orbit()): a few lumps
   * racing round close to the hole would otherwise hold up all the rest.
   */
  step(max = Infinity): number {
    const { pos, vel, acc, n, dead } = this
    const dt = Math.min(this.dt, max)
    for (let c = 0; c < 3 * n; c++) vel[c] += 0.5 * dt * acc[c]
    if (!this.hole) for (let c = 0; c < 3 * n; c++) pos[c] += dt * vel[c]
    else
      for (let i = 0; i < n; i++) {
        if (dead[i] || this.orbit(3 * i, dt)) continue
        dead[i] = 1
        pos.fill(0, 3 * i, 3 * i + 3)
        vel.fill(0, 3 * i, 3 * i + 3)
        this.heat[i] = 0
      }
    this.forces()
    const cool = Math.exp(-dt / (COOLING * Math.sqrt(this.params.apoapsis ** 3 / GM)))
    for (let c = 0; c < 3 * n; c++) vel[c] += 0.5 * dt * acc[c]
    for (let i = 0; i < n; i++) this.heat[i] = (this.heat[i] + dt * this.heating[i]) * cool
    this.time += dt
    return dt
  }

  /** Moves the particle at index j for a time `left` under the hole's pull alone. False when the hole swallows it. */
  private orbit(j: number, left: number): boolean {
    const { pos, vel } = this
    while (left > 0) {
      let r = Math.hypot(pos[j], pos[j + 1], pos[j + 2])
      const dt = Math.min(left, 0.03 * Math.sqrt((r - 1) ** 3 / GM))
      let kick = (-0.5 * dt * GM) / ((r - 1) ** 2 * r)
      for (let c = j; c < j + 3; c++) {
        vel[c] += kick * pos[c]
        pos[c] += dt * vel[c]
      }
      r = Math.hypot(pos[j], pos[j + 1], pos[j + 2])
      if (r < CAPTURE_R) return false
      kick = (-0.5 * dt * GM) / ((r - 1) ** 2 * r)
      for (let c = j; c < j + 3; c++) vel[c] += kick * pos[c]
      left -= dt
    }
    return true
  }

  /** Accelerations (all but the hole's), densities, shock heating and the next safe time step. */
  private forces(): void {
    const { pos, vel, acc, h, rho, heating, dead, n, m, K } = this
    acc.fill(0)
    heating.fill(0)
    for (let i = 0; i < n; i++) rho[i] = m * kernel(0, h[i])
    const np = this.gravityAndPairs()
    const { pairs, dists } = this
    const cs = Math.sqrt((5 / 3) * K)
    let dt = 0.7 * this.params.radius
    for (let p = 0; p < np; p++) {
      const i = pairs[2 * p]
      const j = pairs[2 * p + 1]
      const r = dists[p]
      const a = 3 * i
      const b = 3 * j
      const dx = pos[a] - pos[b]
      const dy = pos[a + 1] - pos[b + 1]
      const dz = pos[a + 2] - pos[b + 2]
      const closing = (dx * (vel[a] - vel[b]) + dy * (vel[a + 1] - vel[b + 1]) + dz * (vel[a + 2] - vel[b + 2])) / r
      const ci = Math.cbrt(rho[i])
      const cj = Math.cbrt(rho[j])
      const sound = 0.5 * cs * (ci + cj)
      const visc = closing < 0 ? (-sound * closing + 2 * closing * closing) / (0.5 * (rho[i] + rho[j])) : 0
      const slope = 0.5 * (kernelSlope(r, h[i]) + kernelSlope(r, h[j]))
      const f = (-m * (K / ci + K / cj + visc) * slope) / r // P / rho^2 = K rho^(-1/3)
      acc[a] += f * dx
      acc[a + 1] += f * dy
      acc[a + 2] += f * dz
      acc[b] -= f * dx
      acc[b + 1] -= f * dy
      acc[b + 2] -= f * dz
      const e = 0.5 * m * visc * closing * slope
      heating[i] += e
      heating[j] += e
      const safe = (0.3 * Math.min(h[i], h[j])) / (sound + 2 * Math.abs(closing) + 1e-9)
      if (safe < dt) dt = safe
    }
    const { drain, drainFrom } = this.params
    const drag = this.time >= drainFrom ? drain : 0
    for (let i = 0; i < n; i++) {
      if (dead[i]) continue
      h[i] += 0.3 * (Math.min(ETA * Math.cbrt(m / rho[i]), H_MAX * this.params.radius) - h[i])
      if (drag) for (let c = 3 * i; c < 3 * i + 3; c++) acc[c] -= drag * vel[c]
    }
    this.dt = dt
  }

  /**
   * The star's own gravity, and a list of the pairs close enough to feel each other's pressure. Comparing every particle
   * with every other takes n^2 steps, so the gas is first sorted into a tree of ever smaller boxes. A box that looks
   * small from where a particle sits pulls as one lump at its centre of mass; only near boxes are opened.
   * Returns the number of pairs.
   */
  private gravityAndPairs(): number {
    const { pos, acc, h, rho, dead, n, m, soft2, order, nodes } = this
    let live = 0
    for (let i = 0; i < n; i++) if (!dead[i]) order[live++] = i
    if (!live) return 0
    // Build. Each node: centre x y z, radius about it, largest h, first and end particle in `order`, right child
    // (0 = leaf; the left child always follows its parent).
    let used = 0
    const build = (from: number, to: number): void => {
      const o = NODE * used++
      const lo = [Infinity, Infinity, Infinity]
      const hi = [-Infinity, -Infinity, -Infinity]
      const c = [0, 0, 0]
      let big = 0
      for (let q = from; q < to; q++) {
        const i = order[q]
        for (let k = 0; k < 3; k++) {
          const v = pos[3 * i + k]
          c[k] += v / (to - from)
          if (v < lo[k]) lo[k] = v
          if (v > hi[k]) hi[k] = v
        }
        if (h[i] > big) big = h[i]
      }
      let far = 0
      for (let q = from; q < to; q++) {
        const i = 3 * order[q]
        far = Math.max(far, (pos[i] - c[0]) ** 2 + (pos[i + 1] - c[1]) ** 2 + (pos[i + 2] - c[2]) ** 2)
      }
      nodes.set([c[0], c[1], c[2], Math.sqrt(far), big, from, to, 0], o)
      if (to - from <= LEAF) return
      const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]
      const k = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2
      if (!size[k]) return // all in one place
      const cut = 0.5 * (lo[k] + hi[k])
      let mid = from
      for (let q = from; q < to; q++) {
        const i = order[q]
        if (pos[3 * i + k] >= cut) continue
        order[q] = order[mid]
        order[mid++] = i
      }
      build(from, mid)
      nodes[o + 7] = used
      build(mid, to)
    }
    build(0, live)

    let np = 0
    const stack = new Int32Array(256)
    for (let q = 0; q < live; q++) {
      const i = order[q]
      const x = pos[3 * i]
      const y = pos[3 * i + 1]
      const z = pos[3 * i + 2]
      const hi = h[i]
      let gx = 0
      let gy = 0
      let gz = 0
      let top = 1
      stack[0] = 0
      while (top) {
        const at = stack[--top]
        const o = NODE * at
        const dx = x - nodes[o]
        const dy = y - nodes[o + 1]
        const dz = z - nodes[o + 2]
        const r2 = dx * dx + dy * dy + dz * dz
        const size = nodes[o + 3]
        const touch = size + 2 * Math.max(hi, nodes[o + 4])
        if (r2 * OPEN * OPEN > size * size && r2 > touch * touch) {
          const s = r2 + soft2
          const g = (m * (nodes[o + 6] - nodes[o + 5])) / (s * Math.sqrt(s))
          gx -= g * dx
          gy -= g * dy
          gz -= g * dz
        } else if (nodes[o + 7]) {
          stack[top++] = nodes[o + 7]
          stack[top++] = at + 1
        } else {
          for (let e = nodes[o + 5]; e < nodes[o + 6]; e++) {
            const j = order[e]
            if (j === i) continue
            const ex = x - pos[3 * j]
            const ey = y - pos[3 * j + 1]
            const ez = z - pos[3 * j + 2]
            const d2 = ex * ex + ey * ey + ez * ez
            const s = d2 + soft2
            const g = m / (s * Math.sqrt(s))
            gx -= g * ex
            gy -= g * ey
            gz -= g * ez
            const H = 2 * Math.max(hi, h[j])
            if (j < i || d2 >= H * H) continue // each pair is listed once
            const r = Math.sqrt(d2) + 1e-9
            if (np === this.dists.length) this.growPairs()
            this.pairs[2 * np] = i
            this.pairs[2 * np + 1] = j
            this.dists[np++] = r
            rho[i] += m * kernel(r, hi)
            rho[j] += m * kernel(r, h[j])
          }
        }
      }
      acc[3 * i] += gx
      acc[3 * i + 1] += gy
      acc[3 * i + 2] += gz
    }
    return np
  }

  private growPairs() {
    const p = new Int32Array(this.pairs.length * 2)
    p.set(this.pairs)
    this.pairs = p
    const d = new Float64Array(this.dists.length * 2)
    d.set(this.dists)
    this.dists = d
  }

  /** Share of the gas the hole has swallowed. */
  eaten(): number {
    let k = 0
    for (let i = 0; i < this.n; i++) k += this.dead[i]
    return k / this.n
  }

  /** For checks: angular momentum about the hole (z part) and total energy, both divided by the particle count. */
  totals(): { lz: number; energy: number } {
    const { pos, vel, rho, n, m, K, soft2 } = this
    let lz = 0
    let e = 0
    for (let i = 0; i < n; i++) {
      if (this.dead[i]) continue
      const j = 3 * i
      lz += pos[j] * vel[j + 1] - pos[j + 1] * vel[j]
      e += 0.5 * (vel[j] ** 2 + vel[j + 1] ** 2 + vel[j + 2] ** 2) + 1.5 * K * Math.pow(rho[i], 2 / 3)
      if (this.hole) e -= GM / (Math.hypot(pos[j], pos[j + 1], pos[j + 2]) - 1)
      for (let k = i + 1; k < n; k++) {
        if (this.dead[k]) continue
        const d2 = (pos[j] - pos[3 * k]) ** 2 + (pos[j + 1] - pos[3 * k + 1]) ** 2 + (pos[j + 2] - pos[3 * k + 2]) ** 2
        e -= m / Math.sqrt(d2 + soft2)
      }
    }
    return { lz: lz / n, energy: e / n }
  }
}

/** About n evenly spaced points filling a ball of radius 1 (body-centred cubic lattice, nudged off the exact centre). */
function latticeBall(n: number): number[][] {
  const a = Math.cbrt((8 * Math.PI) / (3 * n)) // two points per cube of side a
  const k = Math.ceil(1 / a) + 1
  const pts: number[][] = []
  for (let x = -k; x <= k; x++)
    for (let y = -k; y <= k; y++)
      for (let z = -k; z <= k; z++)
        for (const o of [0, 0.5]) {
          const p = [(x + o + 0.21) * a, (y + o + 0.17) * a, (z + o + 0.13) * a]
          if (Math.hypot(p[0], p[1], p[2]) < 1) pts.push(p)
        }
  return pts
}
