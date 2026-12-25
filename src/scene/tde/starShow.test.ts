import { describe, expect, it } from 'vitest'
import { phaseAt, SHOW_SECONDS, simTimeAt, STAR_STILLS, stateAt } from './starShow'
import type { TdeHeader } from './tdeFile'

const keys = 255
const header: TdeHeader = {
  version: 1,
  n: 1,
  keys,
  gap: 26,
  eaten: Array(keys).fill(0),
  stars: Array.from({ length: keys }, (_, k) => ({
    r: 40,
    a: k % 2 ? 3.1 : -3.1, // either side of the seam: a blend must not swing the long way round
    dir: 0,
    long: 13 + Math.max(0, k - 20) * 4,
    wide: 13,
    high: 13,
    skew: 0,
  })),
}
const times = Array.from({ length: 401 }, (_, i) => (i / 400) * SHOW_SECONDS)

describe('star show timeline', () => {
  it('only ever runs forward, without sudden changes of speed', () => {
    const s = times.map(simTimeAt)
    const speed = s.slice(1).map((v, i) => v - s[i])
    expect(Math.min(...speed)).toBeGreaterThan(0)
    for (let i = 1; i < speed.length; i++) expect(Math.abs(speed[i] / speed[i - 1] - 1)).toBeLessThan(0.12)
    expect(simTimeAt(-1)).toBe(0)
    expect(simTimeAt(999)).toBe(s[s.length - 1])
  })

  it('goes through the phases in order, and the stills show them all', () => {
    const order = ['approach', 'stretch', 'torn', 'stream', 'disk']
    expect([...new Set(times.map(phaseAt))]).toEqual(order)
    expect(STAR_STILLS.map(phaseAt)).toEqual(order)
  })

  it('the solid star gives way to gas, and the everyday disk is fully back at the end', () => {
    const start = stateAt(header, 0)
    const end = stateAt(header, SHOW_SECONDS)
    expect(start).toMatchObject({ body: 0, gas: 0, disk: 1, gain: 1 })
    expect(stateAt(header, 3).body).toBe(1)
    expect(end.body).toBe(0)
    expect(end.gas).toBe(0)
    expect(end.disk).toBeCloseTo(1)
    for (const t of times) {
      const s = stateAt(header, t)
      for (const v of [s.body, s.gas, s.disk]) expect(v >= 0 && v <= 1).toBe(true)
      expect(Math.abs(Math.cos(s.a))).toBeGreaterThan(0.99)
    }
  })
})
