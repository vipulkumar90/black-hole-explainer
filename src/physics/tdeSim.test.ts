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
