import { describe, expect, it } from 'vitest'
import {
  JITTER_2X2,
  accumWeight,
  bloomKernel,
  bloomParams,
  isNativeScale,
  jitter,
  nativeDpr,
  saverCeiling,
  scaleCeiling,
} from './quality'

describe('scale ceiling', () => {
  it('lets a fast device reach exactly native resolution', () => {
    expect(scaleCeiling(1)).toBe(1)
    expect(scaleCeiling(nativeDpr(2, false))).toBe(1.5)
    expect(scaleCeiling(nativeDpr(3, true))).toBe(2)
  })
  it('draws about a third of the pixels in the battery saver', () => {
    expect(saverCeiling(1) ** 2).toBeCloseTo(0.36)
    expect(saverCeiling(2)).toBeCloseTo(1.2)
    expect(saverCeiling(0.5)).toBe(0.5)
  })
  it('treats a missing pixel ratio as 1', () => {
    expect(nativeDpr(0, false)).toBe(1)
  })
  it('knows when the render is already native', () => {
    expect(isNativeScale(1, 1)).toBe(true)
    expect(isNativeScale(1.5, 1.5)).toBe(true)
    expect(isNativeScale(0.85, 1)).toBe(false)
  })
})

describe('supersampling jitter', () => {
  it('is a 2x2 grid whose offsets average to the pixel centre', () => {
    const sx = JITTER_2X2.reduce((a, j) => a + j[0], 0)
    const sy = JITTER_2X2.reduce((a, j) => a + j[1], 0)
    expect(sx).toBe(0)
    expect(sy).toBe(0)
    expect(new Set(JITTER_2X2.map((j) => j.join())).size).toBe(4)
  })
  it('cycles every four frames', () => {
    expect(jitter(0)).toEqual(jitter(4))
    expect(jitter(1)).toEqual(jitter(5))
  })
  it('blends the first four frames as an exact average, then steadily', () => {
    let v = 0
    const samples = [1, 2, 3, 4]
    samples.forEach((s, n) => (v += (s - v) * accumWeight(n)))
    expect(v).toBeCloseTo(2.5, 12)
    expect(accumWeight(10)).toBe(0.25)
  })
})

describe('bloom', () => {
  it('grows from a small glow to a strong one as Cinema goes 0 to 1', () => {
    const lo = bloomParams(0)
    const hi = bloomParams(1)
    expect(lo.strength).toBeGreaterThan(0)
    expect(lo.strength).toBeLessThan(0.15)
    expect(hi.strength).toBeGreaterThan(lo.strength * 4)
    expect(hi.threshold).toBeLessThan(lo.threshold)
  })
  it('clamps and survives bad input', () => {
    expect(bloomParams(5)).toEqual(bloomParams(1))
    expect(bloomParams(-1)).toEqual(bloomParams(0))
    expect(bloomParams(NaN)).toEqual(bloomParams(0))
  })
  it('has blur weights that sum to 1 with offsets inside the 4-texel reach', () => {
    const { offsets, weights } = bloomKernel()
    const sum = weights[0] + 2 * weights.slice(1).reduce((a, b) => a + b, 0)
    expect(sum).toBeCloseTo(1, 12)
    expect(offsets[0]).toBe(0)
    for (const o of offsets.slice(1)) {
      expect(o).toBeGreaterThan(0)
      expect(o).toBeLessThanOrEqual(4)
    }
  })
})
