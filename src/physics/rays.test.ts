/**
 * Tests for the light-ray tracer against known results: weak-field deflection 2/b (plus its second-order term),
 * capture below the critical impact parameter 3√3/2, and the long winding of rays that just clear it.
 */

import { describe, expect, it } from 'vitest'
import { CRITICAL_IMPACT, traceRay, weakFieldDeflection } from './rays'

describe('critical impact parameter', () => {
  it('is 3√3/2 ≈ 2.598', () => expect(CRITICAL_IMPACT).toBeCloseTo(2.598, 3))
})

describe('traceRay', () => {
  it('a ray aimed straight at the hole is swallowed', () => expect(traceRay(0.3).outcome).toBe('swallowed'))
  it('a ray just inside the critical impact parameter is swallowed', () =>
    expect(traceRay(CRITICAL_IMPACT - 0.03).outcome).toBe('swallowed'))
  it('a ray just outside it escapes, after turning back by more than half a turn', () => {
    const r = traceRay(CRITICAL_IMPACT + 0.03)
    expect(r.outcome).toBe('looped')
    expect(r.deflection).toBeGreaterThan(Math.PI)
  })
  it('the closer to critical, the more it winds', () => {
    const near = traceRay(CRITICAL_IMPACT + 0.003).deflection
    const far = traceRay(CRITICAL_IMPACT + 0.3).deflection
    expect(near).toBeGreaterThan(far)
  })
  it('far away the deflection matches the weak-field 2/b plus its second-order term 15π/(16 b²)', () => {
    for (const b of [20, 40]) {
      const expected = weakFieldDeflection(b) + (15 * Math.PI) / (16 * b * b)
      // start far out (25 b): the bend is spread over a few b, so a short run would cut off its tails
      expect(Math.abs(traceRay(b, { start: 25 * b }).deflection - expected) / expected).toBeLessThan(0.02)
    }
  })
  it('the bend does not depend on how far out the trace starts (the cut-off tails are added back)', () => {
    for (const b of [8, 20, 40]) {
      const short = traceRay(b, { start: 45 }).deflection
      const long = traceRay(b, { start: 40 * b }).deflection
      expect(Math.abs(short - long) / long).toBeLessThan(0.01) // was up to 44% before the tails were added back
    }
  })
  it('a ray that is still circling when the step budget runs out counts as looped, not as passing by', () => {
    expect(traceRay(CRITICAL_IMPACT + 1e-7, { maxSteps: 3000 }).outcome).toBe('looped')
  })
  it('a ray at negative b is the mirror image of the positive one', () => {
    const up = traceRay(6)
    const down = traceRay(-6)
    expect(down.deflection).toBeCloseTo(up.deflection, 9)
    expect(down.points[10][1]).toBeCloseTo(-up.points[10][1], 9)
  })
  it('starts at the left edge heading right, and ends far from the hole when it escapes', () => {
    const r = traceRay(8)
    expect(r.points[0]).toEqual([-40, 8])
    const end = r.points[r.points.length - 1]
    expect(Math.hypot(...end)).toBeGreaterThan(39)
  })
  it('rejects a non-finite impact parameter', () => {
    expect(() => traceRay(NaN)).toThrow(RangeError)
    expect(() => traceRay(Infinity)).toThrow(RangeError)
  })
  it('every point is finite', () => {
    for (const b of [0.5, 2.5, 2.6, 2.7, 5, 12]) expect(traceRay(b).points.flat().every(Number.isFinite)).toBe(true)
  })
})
