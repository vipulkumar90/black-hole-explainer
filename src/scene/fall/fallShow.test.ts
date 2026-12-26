import { describe, expect, it } from 'vitest'
import { shadowEdge } from '../../physics/infall'
import { FALL_SECONDS, FALL_STILLS, fallDistance, fallPhaseAt, fallView } from './fallShow'

const N = 900
const times = Array.from({ length: N + 1 }, (_, i) => (i / N) * FALL_SECONDS)
const LENS = 0.43 // the sandbox's own lens on a wide screen
const lensAt = (aspect: number) => (aspect > 1 ? LENS : 1.12) // ... and on a phone
const STARTS = [
  { az: 0, el: 0.13, dist: 26 },
  { az: 2, el: -1.48, dist: 7 },
  { az: -3, el: 1.48, dist: 60 },
  { az: 1, el: 0, dist: 120 }, // where the star show can leave the camera
]
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

describe('fall timeline', () => {
  it('only ever falls inward, reaches the horizon at 27 s and ends just short of the centre', () => {
    for (const { dist } of STARTS) {
      const r = times.map((t) => fallDistance(t, dist))
      for (let i = 1; i <= N; i++) expect(r[i]).toBeLessThan(r[i - 1])
      expect(r[0]).toBeCloseTo(dist)
      expect(fallDistance(27, dist)).toBeCloseTo(1)
      expect(r[N]).toBeCloseTo(0.06)
    }
  })

  it('begins exactly at the visitor’s camera', () => {
    for (const from of STARTS) {
      const v = fallView(0, from, LENS, 16 / 9)
      expect(v).toMatchObject({ tanHalf: LENS, speed: 0, fade: 1 })
      expect(v.orbit.el).toBe(from.el)
      const inward = [
        -Math.cos(from.el) * Math.sin(from.az),
        -Math.sin(from.el),
        -Math.cos(from.el) * Math.cos(from.az),
      ]
      expect(dot(v.look.slice(6), inward)).toBeCloseTo(1)
      expect(v.look[1]).toBe(0) // level
      expect(v.look[4]).toBeGreaterThan(0) // upright
    }
  })

  it('moves without jumps and never goes through the disk', () => {
    for (const from of STARTS) {
      const v = times.map((t) => fallView(t, from, LENS, 16 / 9))
      for (let i = 1; i <= N; i++) {
        for (let k = 0; k < 9; k++) expect(Math.abs(v[i].look[k] - v[i - 1].look[k])).toBeLessThan(0.04)
        for (const key of ['tanHalf', 'speed', 'fade'] as const)
          expect(Math.abs(v[i][key] - v[i - 1][key])).toBeLessThan(0.06)
        expect(v[i].orbit.el * (from.el < 0 ? -1 : 1)).toBeGreaterThan(0)
      }
    }
  })

  it('keeps the edge of the black in the picture, on a wide screen and on a phone', () => {
    for (const aspect of [16 / 9, 9 / 19])
      for (const from of STARTS)
        for (const t of times) {
          const { orbit, look, tanHalf, speed } = fallView(t, from, lensAt(aspect), aspect)
          const { az, el, dist } = orbit
          const inward = [-Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az)]
          const right = look.slice(0, 3)
          const edge = shadowEdge(dist, Math.max(speed, 1e-6))
          // some point of the edge circle (all the way round the inward direction) must lie inside the frame
          const u = right.map((c, i) => c - dot(right, inward) * inward[i])
          const len = Math.hypot(...u)
          const e1 = u.map((c) => c / len)
          const e2 = [
            inward[1] * e1[2] - inward[2] * e1[1],
            inward[2] * e1[0] - inward[0] * e1[2],
            inward[0] * e1[1] - inward[1] * e1[0],
          ]
          const seen = Array.from({ length: 72 }, (_, i) => (i / 72) * 2 * Math.PI).some((p) => {
            const d = inward.map(
              (c, i) => c * Math.cos(edge) + Math.sin(edge) * (Math.cos(p) * e1[i] + Math.sin(p) * e2[i]),
            )
            const z = dot(d, look.slice(6))
            return (
              z > 0 &&
              Math.abs(dot(d, right)) < 0.9 * z * tanHalf * aspect &&
              Math.abs(dot(d, look.slice(3, 6))) < 0.9 * z * tanHalf
            )
          })
          expect(seen, `t=${t} aspect=${aspect} dist=${from.dist}`).toBe(true)
        }
  })

  it('never lets the black circle shrink on the screen on the way down', () => {
    for (const aspect of [16 / 9, 9 / 19])
      for (const from of STARTS) {
        const size = times
          .filter((t) => t < 22)
          .map((t) => fallView(t, from, lensAt(aspect), aspect))
          .map((v) => Math.tan(shadowEdge(v.orbit.dist, v.speed)) / v.tanHalf)
        size.forEach((v, i) => expect(v / Math.max(...size.slice(0, i + 1))).toBeGreaterThan(0.98))
      }
  })

  it('is half black and half sky at the horizon', () => {
    const { orbit, look } = fallView(27, STARTS[0], LENS, 16 / 9)
    const inward = [0, -Math.sin(orbit.el), -Math.cos(orbit.el)]
    expect(Math.acos(dot(look.slice(6), inward))).toBeCloseTo(shadowEdge(1), 3)
  })

  it('adds the visitor’s turn (right and up are positive) but never tips over', () => {
    const ahead = fallView(4, STARTS[0], LENS, 1).look
    const right = fallView(4, STARTS[0], LENS, 1, { yaw: 0.3, pitch: 0 }).look
    const up = fallView(4, STARTS[0], LENS, 1, { yaw: 0, pitch: 0.3 }).look
    expect(dot(right.slice(6), ahead.slice(0, 3))).toBeGreaterThan(0.2)
    expect(dot(up.slice(6), ahead.slice(3, 6))).toBeGreaterThan(0.2)
    for (const pitch of [-9, 9]) expect(fallView(30, STARTS[0], LENS, 1, { yaw: 0, pitch }).look[4]).toBeGreaterThan(0)
  })

  it('goes through the phases in order; the stills show each once, at full brightness', () => {
    const order = ['release', 'approach', 'sphere', 'horizon', 'inside', 'end']
    expect([...new Set(times.map(fallPhaseAt))]).toEqual(order)
    expect(FALL_STILLS.map(fallPhaseAt)).toEqual(order)
    for (const s of FALL_STILLS) expect(fallView(s, STARTS[0], LENS, 1).fade).toBe(1)
    expect(fallView(FALL_SECONDS, STARTS[0], LENS, 1).fade).toBe(0)
  })
})
