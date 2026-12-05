/**
 * Tests for the tidal-disruption reference simulation: the black hole's gravity (circular orbit period, the innermost
 * stable orbit at 3 r_s, energy conservation), then the star: it survives a shallow pass and is torn by a deep one, and
 * the energy spread of the debris matches Rees (1988): about ±GMR/r_p², with roughly half the mass bound.
 */

import { describe, expect, it } from 'vitest'
import { GM, TdeSim, orbitalEnergy, pwAcceleration, tidalRadius } from './tdeSim'

/** A single test particle in the black hole's field (no star), leapfrogged. */
function orbit(x0: number, vy: number, steps: number, dt: number, vx = 0) {
  let [x, y, vX, vY] = [x0, 0, vx, vy]
  const a = new Float64Array(3)
  const path: number[] = []
  for (let i = 0; i < steps; i++) {
    pwAcceleration(x, y, 0, a)
    vX += 0.5 * dt * a[0]
    vY += 0.5 * dt * a[1]
    x += dt * vX
    y += dt * vY
    pwAcceleration(x, y, 0, a)
    vX += 0.5 * dt * a[0]
    vY += 0.5 * dt * a[1]
    path.push(Math.hypot(x, y))
  }
  return { path, e: orbitalEnergy(Math.hypot(x, y), vX * vX + vY * vY) }
}

describe('Paczynski-Wiita gravity', () => {
  it('a circular orbit at r = 10 stays circular for several orbits and has the right period', () => {
    const r = 10
    const v = Math.sqrt((GM * r) / ((r - 1) * (r - 1))) // v² = GM r / (r-1)²
    const period = (2 * Math.PI * r) / v
    const { path } = orbit(r, v, Math.round((4 * period) / 0.01), 0.01)
    expect(Math.max(...path) - Math.min(...path)).toBeLessThan(1e-3)
    // after one period it is back at the start: angle check via a fresh single-period run
    let [x, y, vx, vy] = [r, 0, 0, v]
    const a = new Float64Array(3)
    const n = Math.round(period / 0.001)
    for (let i = 0; i < n; i++) {
      pwAcceleration(x, y, 0, a)
      vx += 0.5 * 0.001 * a[0]
      vy += 0.5 * 0.001 * a[1]
      x += 0.001 * vx
      y += 0.001 * vy
      pwAcceleration(x, y, 0, a)
      vx += 0.5 * 0.001 * a[0]
      vy += 0.5 * 0.001 * a[1]
    }
    expect(Math.hypot(x - r, y)).toBeLessThan(0.02)
  })
  it('the innermost stable orbit is at 3 r_s: a nudged orbit stays near r = 4 but plunges from r = 2.7', () => {
    const circ = (r: number) => Math.sqrt((GM * r) / ((r - 1) * (r - 1)))
    // a circular orbit given a small radial kick: stable ones wobble around the same radius, unstable ones run away
    const outside = orbit(4, circ(4), 20000, 0.01, 0.01)
    expect(Math.min(...outside.path)).toBeGreaterThan(3.8)
    expect(Math.max(...outside.path)).toBeLessThan(4.2)
    const inside = orbit(2.7, circ(2.7), 20000, 0.01, 0.01)
    expect(Math.max(...inside.path.slice(0, 3000)) > 3 || Math.min(...inside.path) < 1.05).toBe(true)
  })
  it('conserves energy along an eccentric orbit', () => {
    const r = 12
    const v = 0.9 * Math.sqrt((GM * r) / ((r - 1) * (r - 1))) // mildly eccentric: periapsis well outside the plunge region
    const e0 = orbitalEnergy(r, v * v)
    const { e } = orbit(r, v, 40000, 0.01)
    expect(Math.abs(e - e0) / Math.abs(e0)).toBeLessThan(1e-3)
  })
})

describe('the star', () => {
  // The Sun around a Sgr A*-like hole, in r_s units: R = 0.055 r_s, m/M = 1/4.3e6, so r_t is about 8.9 r_s.
  const sun = { massRatio: 1 / 4.3e6, radius: 0.055 }
  const N = 1500

  function run(beta: number, n = N) {
    const sim = new TdeSim(n, { ...sun, beta })
    const dt = sim.timeStep()
    const rp = tidalRadius(sun) / beta
    let passed = false
    for (let i = 0; i < 400000; i++) {
      sim.step(dt)
      const r = Math.hypot(sim.centre[0], sim.centre[1], sim.centre[2])
      if (r < rp * 1.5) passed = true
      if (passed && r > 3.5 * tidalRadius(sun)) break // well on its way out again
    }
    return { sim, rp }
  }

  it('starts about 4 tidal radii out, with the tidal radius near 9 r_s', () => {
    expect(tidalRadius(sun)).toBeGreaterThan(8.5)
    expect(tidalRadius(sun)).toBeLessThan(9.5)
    const sim = new TdeSim(200, { ...sun, beta: 1 })
    expect(Math.hypot(sim.centre[0], sim.centre[1], sim.centre[2])).toBeCloseTo(4 * tidalRadius(sun), 0)
  })

  it('a shallow pass (β = 0.4) leaves the star in one piece', () => {
    const { sim } = run(0.4)
    expect(sim.boundFraction).toBeGreaterThan(0.9)
  }, 60000)

  it('a deep pass (β = 2) tears it apart, with the debris energy spread frozen in at the tidal radius (Rees; Stone et al.)', () => {
    const { sim } = run(2)
    expect(sim.boundFraction).toBeLessThan(0.5)
    const e = Array.from(sim.orbitalEnergies()).filter(Number.isFinite)
    const spread = Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length) // rms about 0 (the star started parabolic)
    const rt = tidalRadius(sun)
    const rees = (GM * sun.radius) / (rt * rt) // ΔE = GMR/r_t²: set where the star is torn, not at periapsis
    expect(spread / rees).toBeGreaterThan(0.7) // measured: about 1.1 to 1.6 for β from 1 to 3
    expect(spread / rees).toBeLessThan(2.2)
    // about half the debris is bound (negative energy) and half is flung out
    const boundShare = e.filter((x) => x < 0).length / e.length
    expect(boundShare).toBeGreaterThan(0.3)
    expect(boundShare).toBeLessThan(0.7)
  }, 120000)

  it('the fallback rate of the bound debris falls as t^(-5/3) at late times (the textbook signature of a tidal disruption)', () => {
    const { sim } = run(2, 12000)
    const e = Array.from(sim.orbitalEnergies()).filter((x) => Number.isFinite(x) && x < 0)
    // Kepler: a particle of energy ε returns after t = 2π GM (-2ε)^(-3/2)
    const tfb = e.map((x) => (2 * Math.PI * GM) / Math.pow(-2 * x, 1.5)).sort((a, b) => a - b)
    const lo = tfb[Math.floor(tfb.length * 0.02)]
    const hi = tfb[Math.floor(tfb.length * 0.9)]
    const nb = 10
    const bins = new Array<number>(nb).fill(0)
    for (const t of tfb) {
      const k = Math.floor((nb * Math.log(t / lo)) / Math.log(hi / lo))
      if (k >= 0 && k < nb) bins[k]++
    }
    const pts = bins
      .map((c, k) => {
        const a = lo * Math.pow(hi / lo, k / nb)
        const b = lo * Math.pow(hi / lo, (k + 1) / nb)
        return [Math.log(Math.sqrt(a * b)), Math.log(c / (b - a) || 1e-30)] as const
      })
      .slice(nb / 2)
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length
    const my = pts.reduce((s, p) => s + p[1], 0) / pts.length
    const slope = pts.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / pts.reduce((s, p) => s + (p[0] - mx) ** 2, 0)
    expect(slope).toBeGreaterThan(-2.1) // measured -1.74 with 30000 particles; theory -1.67
    expect(slope).toBeLessThan(-1.3)
  }, 120000)
})

describe('shock stand-in (radial damping that conserves angular momentum)', () => {
  const sun = { massRatio: 1 / 4.3e6, radius: 0.055 }
  const L = (sim: TdeSim, i: number) => {
    const p = [sim.pos[3 * i], sim.pos[3 * i + 1], sim.pos[3 * i + 2]]
    const v = [sim.vel[3 * i], sim.vel[3 * i + 1], sim.vel[3 * i + 2]]
    return [p[1] * v[2] - p[2] * v[1], p[2] * v[0] - p[0] * v[2], p[0] * v[1] - p[1] * v[0]]
  }

  it('does not change angular momentum, never raises energy, and turns the lost energy into heat', () => {
    const sim = new TdeSim(300, { ...sun, beta: 2, damping: 0.02 })
    // put the particles on a fresh eccentric orbit near the hole so they are inside the damping region
    for (let i = 0; i < 300; i++) {
      sim.pos.set([6 + 0.01 * i, 0, 0], 3 * i)
      sim.vel.set([0.05, 0.25, 0.01 * (i % 3)], 3 * i)
    }
    const L0 = Array.from({ length: 300 }, (_, i) => L(sim, i))
    const e0 = Array.from(sim.orbitalEnergies())
    sim.dissipate(1)
    const e1 = sim.orbitalEnergies()
    let heat = 0
    for (let i = 0; i < 300; i++) {
      const L1 = L(sim, i)
      for (let k = 0; k < 3; k++) expect(L1[k]).toBeCloseTo(L0[i][k], 12)
      expect(e1[i]).toBeLessThanOrEqual(e0[i] + 1e-15)
      expect(sim.heat[i]).toBeCloseTo(e0[i] - e1[i], 12) // heat gained = energy lost
      heat += sim.heat[i]
    }
    expect(heat).toBeGreaterThan(0)
  })

  it('an eccentric orbit under damping circularises at the radius its angular momentum allows', () => {
    const sim = new TdeSim(1, { ...sun, beta: 2, damping: 0.02, dampingReach: 100 })
    // eccentric bound orbit: apoapsis 20 with a sideways speed well below circular
    sim.pos.set([20, 0, 0])
    sim.vel.set([0, 0.2, 0])
    const L0 = 20 * 0.2
    // bypass the "after periapsis" switch: damp directly each step, with the same leapfrog as the real run
    const a = new Float64Array(3)
    const dt = 0.05
    let [rMin, rMax] = [1e9, 0]
    for (let i = 0; i < 400000; i++) {
      const x = sim.pos.slice(0, 3)
      pwAcceleration(x[0], x[1], x[2], a)
      for (let k = 0; k < 3; k++) sim.vel[k] += 0.5 * dt * a[k]
      for (let k = 0; k < 3; k++) sim.pos[k] += dt * sim.vel[k]
      pwAcceleration(sim.pos[0], sim.pos[1], sim.pos[2], a)
      for (let k = 0; k < 3; k++) sim.vel[k] += 0.5 * dt * a[k]
      sim.dissipate(dt)
      if (i > 390000) {
        const r = Math.hypot(sim.pos[0], sim.pos[1], sim.pos[2])
        rMin = Math.min(rMin, r)
        rMax = Math.max(rMax, r)
      }
    }
    // circular radius for this L: L² = GM r³/(r-1)², solved by bisection
    let [lo, hi] = [3, 40]
    for (let k = 0; k < 80; k++) {
      const mid = (lo + hi) / 2
      if ((GM * mid ** 3) / ((mid - 1) * (mid - 1)) < L0 * L0) lo = mid
      else hi = mid
    }
    expect((rMax - rMin) / rMax).toBeLessThan(0.02) // circular
    expect(Math.abs((rMax + rMin) / 2 - lo) / lo).toBeLessThan(0.03) // at the radius L allows
  })
})

describe('options used by the scale-model show (all opt-in)', () => {
  const star = { massRatio: 1 / 27, radius: 3.9, beta: 1.8, startFactor: 26 / 11.7 }

  it('captureRadius parks every particle that comes inside it at the origin, with no velocity and no heat', () => {
    const sim = new TdeSim(4, { ...star, captureRadius: 2 })
    sim.pos.set([1.5, 0, 0, 0, 1.9, 0, 0, 0, 2.5, 30, 0, 0])
    sim.vel.set([0, 0.4, 0, 0.3, 0, 0, 0.3, 0, 0, 0, 0.1, 0])
    sim.heat[0] = 1
    sim.step(0.1)
    for (const i of [0, 1]) {
      expect(Array.from(sim.pos.slice(3 * i, 3 * i + 3))).toEqual([0, 0, 0])
      expect(Array.from(sim.vel.slice(3 * i, 3 * i + 3))).toEqual([0, 0, 0])
    }
    expect(sim.heat[0]).toBe(0)
    expect(Math.hypot(sim.pos[6], sim.pos[7], sim.pos[8])).toBeGreaterThan(2) // outside: untouched
    expect(sim.swallowed()).toBe(2)
  })

  it('with the capture radius and the ghost centre, every particle stays finite and bounded through a plunge', () => {
    const sim = new TdeSim(
      600,
      { ...star, damping: 0.05, dampingReach: 3, captureRadius: 2, ghostCentre: true, dampBoundOnly: true },
      4,
    )
    const dt = sim.timeStep()
    while (sim.time < 1000) sim.step(dt)
    for (let i = 0; i < sim.pos.length; i++) {
      expect(Number.isFinite(sim.pos[i])).toBe(true)
      expect(Math.abs(sim.pos[i])).toBeLessThan(2000) // nothing is flung out faster than light
      expect(Number.isFinite(sim.vel[i])).toBe(true)
    }
    for (let i = 0; i < sim.n; i++)
      expect(Math.hypot(sim.vel[3 * i], sim.vel[3 * i + 1], sim.vel[3 * i + 2])).toBeLessThan(1)
  })

  it('the ghost follows the star on its parabolic orbit; bound is the share near the ghost and falls after the tear', () => {
    const sim = new TdeSim(500, { ...star, ghostCentre: true, captureRadius: 2 }, 2)
    const dt = sim.timeStep()
    expect(Math.hypot(sim.ghost[0], sim.ghost[1], sim.ghost[2])).toBeCloseTo(26, 0)
    expect(sim.boundFraction).toBeGreaterThan(0.99)
    const e0 =
      0.5 * (sim.ghost[3] ** 2 + sim.ghost[4] ** 2 + sim.ghost[5] ** 2) -
      GM / (Math.hypot(sim.ghost[0], sim.ghost[1], sim.ghost[2]) - 1)
    expect(Math.abs(e0)).toBeLessThan(1e-3) // parabolic
    let rmin = Infinity
    while (sim.time < 300) {
      sim.step(dt)
      rmin = Math.min(rmin, Math.hypot(sim.ghost[0], sim.ghost[1], sim.ghost[2]))
    }
    expect(rmin).toBeCloseTo(11.7 / 1.8, 0) // periapsis r_t / beta
    expect(sim.boundFraction).toBeLessThan(0.3)
  })

  it('dampBoundOnly slows a bound particle but leaves an unbound one alone', () => {
    const sim = new TdeSim(2, { ...star, damping: 0.1, dampingReach: 10, dampBoundOnly: true })
    sim.pos.set([10, 0, 0, 10, 0, 0])
    sim.vel.set([0.1, 0.1, 0, 0.5, 0.1, 0]) // second one: v² / 2 = 0.13 > GM / 9 = 0.056: unbound
    sim.dissipate(1)
    expect(sim.vel[0]).toBeLessThan(0.1)
    expect(sim.vel[3]).toBe(0.5) // index 3 is particle 1 x-velocity
    expect(sim.heat[1]).toBe(0)
  })
})

describe('shellShare (visual over-sampling of the outer layer)', () => {
  const p = { massRatio: 1 / 27, radius: 3.9, beta: 1.8, startFactor: 26 / 11.7 }
  const outer = (sim: TdeSim) => {
    let k = 0
    for (let i = 0; i < sim.n; i++) {
      const d = Math.hypot(
        sim.pos[3 * i] - sim.centre[0],
        sim.pos[3 * i + 1] - sim.centre[1],
        sim.pos[3 * i + 2] - sim.centre[2],
      )
      if (d > 0.6 * 3.9) k++
    }
    return k / sim.n
  }
  it('puts clearly more particles in the outer 40% radius, all still inside R', () => {
    const base = new TdeSim(3000, p, 3)
    const boosted = new TdeSim(3000, { ...p, shellShare: 0.35 }, 3)
    expect(outer(boosted)).toBeGreaterThan(outer(base) + 0.25)
    for (let i = 0; i < boosted.n; i++)
      expect(
        Math.hypot(
          boosted.pos[3 * i] - boosted.ghost[0],
          boosted.pos[3 * i + 1] - boosted.ghost[1],
          boosted.pos[3 * i + 2] - boosted.ghost[2],
        ),
      ).toBeLessThanOrEqual(3.9 + 1e-6)
  })
})

describe('the bound eccentric orbit and the funnel (Phase 13)', () => {
  // The same numbers as the show (tdeShow.ts STAR_PARAMS); the modelled stand-ins are documented in StarParams.
  const rt = 3.9 * Math.cbrt(1 / 0.3)
  const p = {
    massRatio: 0.3,
    radius: 3.9,
    beta: rt / 8.5,
    apoapsis: 20,
    damping: 0.05,
    dampingReach: 3,
    captureRadius: 2,
    ghostCentre: true,
    dampBoundOnly: true,
    dampDebris: true,
    shellShare: 0.35,
    release: 0.5,
    releaseSpeed: 0.12,
    bindingBoost: 3,
    compaction: 0.2,
    orbitDecay: 3e-4,
    debrisTorque: 5e-3,
  }

  /** Runs to sim time 1300 and records periapsis passes, the bound share at each, and the release direction of the funnel gas. */
  function run(seed: number) {
    const sim = new TdeSim(2000, p, seed)
    const dt = sim.timeStep()
    const start = Array.from(sim.ghost)
    const passes: { time: number; r: number; bound: number }[] = []
    const angles: number[] = []
    const was = new Uint8Array(sim.n)
    const boundTrace: number[] = []
    let prev = 0
    while (sim.time < 1300) {
      sim.step(dt)
      const g = sim.ghost
      const vr = g[0] * g[3] + g[1] * g[4] + g[2] * g[5]
      if (!sim.starSwallowed && prev < 0 && vr >= 0)
        passes.push({ time: sim.time, r: Math.hypot(g[0], g[1], g[2]), bound: sim.boundFraction })
      prev = vr
      boundTrace.push(sim.boundFraction)
      const rl = Math.hypot(g[0], g[1], g[2]) || 1
      for (let i = 0; i < sim.n; i++)
        if (sim.released[i] && !was[i]) {
          was[i] = 1
          // angle between the release velocity (relative to the star) and the line from the star to the hole
          const wx = sim.vel[3 * i] - g[3]
          const wy = sim.vel[3 * i + 1] - g[4]
          const wz = sim.vel[3 * i + 2] - g[5]
          const c = (wx * -g[0] + wy * -g[1] + wz * -g[2]) / (Math.hypot(wx, wy, wz) * rl)
          angles.push((Math.acos(Math.min(Math.max(c, -1), 1)) * 180) / Math.PI)
        }
    }
    return { sim, start, passes, angles, boundTrace }
  }
  const a = run(1)

  it('starts at apoapsis 20 r_s on a bound, prograde orbit with periapsis 8.5 r_s (angular momentum +z)', () => {
    expect(Math.hypot(a.start[0], a.start[1], a.start[2])).toBeCloseTo(20, 6)
    const Lz = a.start[0] * a.start[4] - a.start[1] * a.start[3]
    expect(Lz).toBeGreaterThan(0)
    expect(orbitalEnergy(20, a.start[3] ** 2 + a.start[4] ** 2 + a.start[5] ** 2)).toBeLessThan(0) // bound
    expect(a.passes[0].r).toBeGreaterThan(6)
    expect(a.passes[0].r).toBeLessThan(9) // orbit decay and the PW precession move it a little from 8.5
  })

  it('at least three (here four) periapsis passages, each one deeper, and the bound share only falls', () => {
    expect(a.passes.length).toBeGreaterThanOrEqual(3)
    expect(a.passes.length).toBe(4)
    for (let k = 1; k < a.passes.length; k++) {
      expect(a.passes[k].r).toBeLessThan(a.passes[k - 1].r)
      expect(a.passes[k].bound).toBeLessThan(a.passes[k - 1].bound - 0.03) // mass is lost on every pass
    }
    // per pass loss (share of the original star), printed for the report
    console.info(
      'bound at the periapsis passes: ' +
        a.passes.map((q) => `${q.bound.toFixed(2)} (r ${q.r.toFixed(1)}, t ${q.time.toFixed(0)})`).join(', '),
    )
    // monotonic apart from sampling noise of the energy test (the show takes the running minimum)
    let minSoFar = 1
    for (const b of a.boundTrace) {
      expect(b).toBeLessThan(minSoFar + 0.05)
      minSoFar = Math.min(minSoFar, b)
    }
  })

  it('the funnel is narrow: the gas leaves toward the hole, within 20 degrees of the line from the star (95%)', () => {
    expect(a.angles.length).toBeGreaterThan(500) // a large part of the star goes through the funnel
    const s = [...a.angles].sort((x, y) => x - y)
    console.info(
      `funnel release angle: median ${s[Math.floor(0.5 * s.length)].toFixed(1)} deg, 95% ${s[Math.floor(0.95 * s.length)].toFixed(1)} deg, max ${s[s.length - 1].toFixed(1)} deg (${s.length} of ${a.sim.n} particles)`,
    )
    expect(s[Math.floor(0.95 * s.length)]).toBeLessThan(20)
  })

  it('the star is completely gone (no members, no self-gravity) and the hole has swallowed most of the gas', () => {
    expect(a.sim.boundFraction).toBe(0)
    expect(a.sim.starSwallowed).toBe(true)
    const consumed = a.sim.swallowed() / a.sim.n
    console.info(`swallowed share at sim time 1300: ${consumed.toFixed(3)}`)
    expect(consumed).toBeGreaterThan(0.85)
    expect(consumed).toBeLessThan(1)
  })

  it('is deterministic (same seed, same numbers), and a different seed differs', () => {
    const b = run(1)
    expect(Array.from(b.sim.pos.subarray(0, 60))).toEqual(Array.from(a.sim.pos.subarray(0, 60)))
    expect(b.passes.map((q) => q.time)).toEqual(a.passes.map((q) => q.time))
    expect(Array.from(run(2).sim.pos.subarray(0, 60))).not.toEqual(Array.from(a.sim.pos.subarray(0, 60)))
  }, 60000)
})
