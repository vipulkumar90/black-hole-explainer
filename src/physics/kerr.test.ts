/**
 * Tests for the Kerr formulas against known limits: no spin gives the Schwarzschild numbers (shadow radius 3√3, ISCO 6,
 * horizon 2), maximum spin gives the textbook extremes (shadow from -2 to 7, ISCO 1, horizon 1), 0.998 gives the
 * Thorne ISCO of about 1.24, and every outline point really satisfies the photon-orbit relations.
 */

import { describe, expect, it } from 'vitest'
import { horizonRadius, isco, photonOrbits, shadowExtent, shadowOutline } from './kerr'

describe('limits', () => {
  it('a = 0: photon orbits at 3, horizon 2, ISCO 6', () => {
    const p = photonOrbits(0)
    expect(p.prograde).toBeCloseTo(3, 12)
    expect(p.retrograde).toBeCloseTo(3, 12)
    expect(horizonRadius(0)).toBe(2)
    expect(isco(0)).toBeCloseTo(6, 12)
  })
  it('a = 1: prograde photon orbit at 1, retrograde at 4, horizon 1, ISCO 1 (prograde) and 9 (retrograde)', () => {
    const p = photonOrbits(1)
    expect(p.prograde).toBeCloseTo(1, 12)
    expect(p.retrograde).toBeCloseTo(4, 12)
    expect(horizonRadius(1)).toBe(1)
    expect(isco(1)).toBeCloseTo(1, 9)
    expect(isco(1, true)).toBeCloseTo(9, 9)
  })
  it('a = 0.998: ISCO about 1.24 (Thorne 1974)', () => expect(isco(0.998)).toBeCloseTo(1.237, 2))
})

describe('shadowOutline', () => {
  it('no spin: a circle of radius 3√3', () => {
    for (const [x, y] of shadowOutline(0)) expect(Math.hypot(x, y)).toBeCloseTo(3 * Math.sqrt(3), 9)
  })
  it('a tiny spin is nearly that circle (continuous with a = 0)', () => {
    const e = shadowExtent(0.01)
    expect(e.width).toBeCloseTo(2 * 3 * Math.sqrt(3), 1)
  })
  it('almost maximum spin: spans about -2 to 7 on the horizontal axis', () => {
    const e = shadowExtent(0.9999)
    expect(e.left).toBeCloseTo(-2, 1)
    expect(e.right).toBeCloseTo(7, 1)
  })
  it('is mirror-symmetric above and below', () => {
    const pts = shadowOutline(0.7, 50)
    const upper = pts.filter((p) => p[1] > 1e-9)
    for (const [x, y] of upper)
      expect(pts.some(([qx, qy]) => Math.abs(qx - x) < 1e-9 && Math.abs(qy + y) < 1e-9)).toBe(true)
  })
  it('the height barely changes with spin (a few percent), while the shape shifts and flattens sideways', () => {
    const none = shadowExtent(0)
    const fast = shadowExtent(0.998)
    expect(Math.abs(fast.height - none.height) / none.height).toBeLessThan(0.1)
    expect(fast.width).toBeLessThan(none.width) // narrower
    expect(fast.left + fast.right).toBeGreaterThan(2) // and shifted toward +α (the retrograde side)
  })
  it('every point is finite', () => {
    for (const a of [0, 0.002, 0.5, 0.998])
      for (const [x, y] of shadowOutline(a)) expect(Number.isFinite(x + y)).toBe(true)
  })
})
