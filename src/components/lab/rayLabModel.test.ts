/** Tests for the ray lab's pure logic: wording choices, beam spacing and the three challenge checks. */

import { describe, expect, it } from 'vitest'
import { CRITICAL_IMPACT, traceRay } from '../../physics/rays'
import { MAX_AIM, atShadowEdge, beamImpacts, challengeMet, summarise } from './rayLabModel'

describe('summarise', () => {
  it('swallowed rays carry no numbers', () => expect(summarise(traceRay(1))).toEqual({ kind: 'swallowed' }))
  it('a wide ray is a small bend in degrees', () => {
    const s = summarise(traceRay(8))
    expect(s.kind).toBe('escaped')
    if (s.kind === 'escaped') expect(s.degrees).toBeGreaterThan(10) // 2/8 rad is about 14 degrees
  })
  it('a ray hugging the shadow loops, with turns = degrees / 360', () => {
    const s = summarise(traceRay(CRITICAL_IMPACT + 0.02))
    expect(s.kind).toBe('looped')
    if (s.kind === 'looped') expect(s.turns).toBeCloseTo(s.degrees / 360, 9)
  })
})

describe('beamImpacts', () => {
  it('is odd-sized, symmetric and includes the centre ray', () => {
    const b = beamImpacts(20) // an even request is bumped to odd (21), plus the two edge-hugging rays
    expect(b.length).toBe(23)
    expect(b[(b.length - 1) / 2]).toBeCloseTo(0, 12)
    expect(b[0]).toBeCloseTo(-b[b.length - 1], 12)
  })
  it('includes rays that loop (just outside the shadow edge), so the picture can show one', () => {
    expect(beamImpacts().some((x) => traceRay(x).outcome === 'looped')).toBe(true)
  })
  it('stays inside the aim range', () => expect(Math.max(...beamImpacts().map(Math.abs))).toBeLessThan(MAX_AIM))
})

describe('atShadowEdge', () => {
  it('is true within 0.1 of 2.598 on either side of the hole, false otherwise', () => {
    expect(atShadowEdge(2.62)).toBe(true)
    expect(atShadowEdge(-2.62)).toBe(true)
    expect(atShadowEdge(2.75)).toBe(false)
    expect(atShadowEdge(1)).toBe(false)
  })
})

describe('challengeMet', () => {
  const met = (id: Parameters<typeof challengeMet>[0], b: number) => challengeMet(id, b, traceRay(b))
  it('pass: wide rays bend a little; a straight-in ray does not count; a very wide ray bends too little', () => {
    expect(met('pass', 8)).toBe(true)
    expect(met('pass', 0.2)).toBe(false) // swallowed
    expect(met('pass', 2.7)).toBe(false) // bent far too much
  })
  it('turn: bent by more than a right angle (b about 3 or less), not a wide ray, not a swallowed one', () => {
    expect(met('turn', 2.7)).toBe(true) // about 167 degrees
    expect(met('turn', 3)).toBe(true) // about 98 degrees
    expect(met('turn', 4)).toBe(false) // about 49 degrees
    expect(met('turn', 1)).toBe(false) // swallowed
  })
  it('edge: just outside the shadow counts, just inside (swallowed) does not', () => {
    expect(met('edge', 2.62)).toBe(true)
    expect(met('edge', 2.58)).toBe(false)
  })
})
