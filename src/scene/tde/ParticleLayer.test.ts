/** Tests for the CPU half of the particle layer: which particles are drawn, where, and how fast the frame is built. */

import { describe, expect, it } from 'vitest'
import { DEFAULT_ORBIT } from '../camera'
import { computeView } from '../view'
import {
  MAX_PARTICLES,
  STRIDE,
  buildInstances,
  horizonFade,
  shadowRadiusPx,
  stretchOf,
  stretchAxis,
  type BuildOptions,
} from './ParticleLayer'

const view = computeView(1280, 800, 'sandbox')
const opts: BuildOptions = { orbit: DEFAULT_ORBIT, view, cssH: 800, k: 1, gravity: 1, width: 1280, height: 800 }

function frame(points: number[][], heat = 0.5, bound = 0) {
  const pos = new Float32Array(points.flat())
  return { n: points.length, pos, heat: new Float32Array(points.length).fill(heat), bound }
}

describe('horizonFade', () => {
  it('is 0 at the horizon and 1 well outside', () => {
    expect(horizonFade(1)).toBe(0)
    expect(horizonFade(2)).toBe(1)
    expect(horizonFade(1.4)).toBeGreaterThan(0)
    expect(horizonFade(1.4)).toBeLessThan(1)
  })
})

describe('buildInstances', () => {
  it('drops particles inside the horizon and NaNs, keeps the rest at finite places', () => {
    const out = new Float32Array(10 * STRIDE)
    const n = buildInstances(
      frame([
        [6, 0, 0],
        [0.5, 0, 0],
        [NaN, 0, 0],
        [-6, 0, 3],
      ]),
      opts,
      out,
    )
    expect(n).toBe(2)
    for (let i = 0; i < n * STRIDE; i++) expect(Number.isFinite(out[i])).toBe(true)
  })
  it('puts the particle on the right of the hole on the right of the screen', () => {
    const out = new Float32Array(STRIDE)
    buildInstances(frame([[8, 0, 0]]), opts, out)
    expect(out[0]).toBeGreaterThan(view.cx)
    expect(Math.abs(out[1] - (800 - view.cy))).toBeLessThan(40)
  })
  it('flags particles behind the hole, and not those in front', () => {
    const out = new Float32Array(2 * STRIDE)
    buildInstances(
      frame([
        [0, 0, -8],
        [0, 0, 8],
      ]),
      opts,
      out,
    )
    expect(out[5]).toBe(1)
    expect(out[STRIDE + 5]).toBe(0)
  })
  it('scales the halo with distance and keeps a minimum', () => {
    const out = new Float32Array(2 * STRIDE)
    buildInstances(
      frame([
        [0, 0, 10],
        [0, 0, -10],
      ]),
      opts,
      out,
    )
    expect(out[2]).toBeGreaterThan(out[STRIDE + 2]) // the near one is bigger
    expect(out[STRIDE + 2]).toBeGreaterThanOrEqual(3)
  })
  it('builds 9000 particles quickly (all drawn, at full and at weak gravity)', () => {
    const n = 9000
    const pos = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) {
      const a = i * 0.37
      const r = 3 + (i % 400) * 0.06
      pos[3 * i] = r * Math.cos(a)
      pos[3 * i + 1] = (i % 7) * 0.2 - 0.6
      pos[3 * i + 2] = r * Math.sin(a)
    }
    const out = new Float32Array(MAX_PARTICLES * STRIDE)
    const f = { n, pos, heat: new Float32Array(n).fill(0.4), bound: 0 }
    for (const g of [1, 0.06]) {
      const o = { ...opts, gravity: g }
      buildInstances(f, o, out) // the first call builds the bend tables
      const t0 = performance.now()
      for (let i = 0; i < 10; i++) buildInstances(f, o, out)
      const per = (performance.now() - t0) / 10
      console.log(`buildInstances 9000 particles, g=${g}: ${per.toFixed(2)} ms`)
      expect(per).toBeLessThan(20) // generous (a busy CI machine); the target is under 4 ms
    }
  })
  it('has a shadow radius near the shadow edge on screen', () => {
    const px = shadowRadiusPx(opts)
    expect(px).toBeGreaterThan(60) // 2.6 r_s at about 35 px per r_s
    expect(px).toBeLessThan(130)
  })
})

describe('stretchOf', () => {
  const ball = (sx: number, sy: number, sz: number) => {
    // a deterministic filled ellipsoid
    const pts: number[][] = []
    for (let i = 0; i < 2000; i++) {
      const u = Math.cbrt(((i * 0.618034) % 1) + 1e-6)
      const z = 1 - 2 * ((i * 0.7548776662) % 1)
      const a = i * 2.399963
      const s = Math.sqrt(1 - z * z)
      pts.push([5 + sx * u * s * Math.cos(a), sy * u * z, sz * u * s * Math.sin(a)])
    }
    return frame(pts)
  }
  it('is about 1 for a round star and grows as it is pulled long', () => {
    const round = stretchOf(ball(3.9, 3.9, 3.9), [5, 0, 0], 3.9)
    const long = stretchOf(ball(9, 3.9, 3.9), [5, 0, 0], 3.9)
    expect(round).toBeGreaterThan(0.9)
    expect(round).toBeLessThan(1.15)
    expect(long).toBeGreaterThan(2)
  })
  it('is 1 with nothing near', () => {
    expect(stretchOf(frame([[100, 0, 0]]), [0, 0, 0], 3.9)).toBe(1)
  })
})

describe('stretchAxis', () => {
  it('finds the long axis of a cloud pulled along z', () => {
    const pts: number[][] = []
    for (let i = 0; i < 400; i++)
      pts.push([((i * 7) % 11) * 0.1 - 0.5, ((i * 5) % 13) * 0.1 - 0.6, ((i % 40) - 20) * 0.4])
    const [x, y, z] = stretchAxis(frame(pts), [0, 0, 0], 3.9)
    expect(Math.abs(z)).toBeGreaterThan(0.95)
    expect(Math.abs(x) + Math.abs(y)).toBeLessThan(0.3)
  })
  it('falls back to x with nothing near', () => {
    expect(stretchAxis(frame([[100, 0, 0]]), [0, 0, 0], 3.9)).toEqual([1, 0, 0])
  })
})

describe('melting into the disk', () => {
  const base = frame([
    [8, 0, 0],
    [-8, 0, 0],
  ])
  const withFade = (settled: number[], fade: number) => ({ ...base, settled: new Float32Array(settled), fade })
  it('keeps everything while the fade is 0', () => {
    const out = new Float32Array(2 * STRIDE)
    expect(buildInstances(withFade([1, 1], 0), opts, out)).toBe(2)
  })
  it('dims settled particles with the fade and removes them at 1, leaving unsettled ones alone', () => {
    const out = new Float32Array(2 * STRIDE)
    const full = new Float32Array(2 * STRIDE)
    buildInstances(withFade([1, 0], 0), opts, full)
    expect(buildInstances(withFade([1, 0], 0.5), opts, out)).toBe(2)
    expect(out[4]).toBeCloseTo(0.5 * full[4], 5)
    expect(out[STRIDE + 4]).toBeCloseTo(full[STRIDE + 4], 5)
    expect(buildInstances(withFade([1, 0], 1), opts, out)).toBe(1)
  })
})
