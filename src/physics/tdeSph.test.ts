import { describe, expect, it } from 'vitest'
import { TdeSph } from './tdeSph'

const STAR = { massRatio: 0.003, radius: 1.5, periapsis: 7, apoapsis: 23 }
const spread = (s: TdeSph) => {
  const c = [0, 1, 2].map((k) => s.pos.reduce((a, v, i) => (i % 3 === k ? a + v : a), 0) / s.n)
  let r2 = 0
  let far = 0
  for (let i = 0; i < s.n; i++) {
    const d2 = (s.pos[3 * i] - c[0]) ** 2 + (s.pos[3 * i + 1] - c[1]) ** 2 + (s.pos[3 * i + 2] - c[2]) ** 2
    r2 += d2 / s.n
    far = Math.max(far, d2)
  }
  return { rms: Math.sqrt(r2), far: Math.sqrt(far) }
}

describe('gas simulation', () => {
  it('the gravity tree pulls like the star it stands for: GM / r^2 outside, nothing at the centre', () => {
    // a cold start has no pressure balance to hide behind: look at the pull on a few stray lumps far from the rest
    const s = new TdeSph({ n: 1500, ...STAR })
    const far = [0, 1, 2]
    far.forEach((i) => s.pos.set([i === 0 ? 6 : 0, i === 1 ? -7 : 0, i === 2 ? 8 : 0], 3 * i))
    s.step(1e-9) // works out the forces for the new places
    s.vel.fill(0)
    s.step(1e-3)
    const gm = 0.5 * STAR.massRatio
    far.forEach((i) => {
      const r = 6 + i
      const pull = Math.hypot(...s.vel.subarray(3 * i, 3 * i + 3)) / 1e-3
      expect(pull / (gm / r ** 2)).toBeGreaterThan(0.97)
      expect(pull / (gm / r ** 2)).toBeLessThan(1.03)
    })
  })

  it('a star on its own stays in balance: about the right size, and steady', () => {
    const s = new TdeSph({ n: 300, ...STAR })
    s.relax(300)
    const before = spread(s)
    expect(before.far).toBeGreaterThan(0.6 * STAR.radius)
    expect(before.far).toBeLessThan(1.1 * STAR.radius)
    const e0 = s.totals().energy
    while (s.time < 100) s.step() // several times its own free-fall time
    expect(spread(s).rms / before.rms).toBeGreaterThan(0.85)
    expect(spread(s).rms / before.rms).toBeLessThan(1.15)
    expect(Math.abs(s.totals().energy / e0 - 1)).toBeLessThan(0.05)
  })

  it('the hole tears it apart near closest approach, conserving angular momentum and never gaining energy', () => {
    const s = new TdeSph({ n: 300, ...STAR })
    s.relax(300)
    const round = spread(s).rms
    s.launch()
    const start = s.totals()
    while (s.time < 100) s.step()
    expect(spread(s).rms / round).toBeLessThan(1.6) // still a star on the way in
    while (s.time < 330) s.step()
    expect(spread(s).rms / round).toBeGreaterThan(5) // a long ribbon after
    const end = s.totals()
    expect(s.eaten()).toBe(0)
    expect(Math.abs(end.lz / start.lz - 1)).toBeLessThan(1e-3) // the gravity tree is approximate
    expect(end.energy).toBeLessThan(start.energy + 0.01 * Math.abs(start.energy))
  })
})
