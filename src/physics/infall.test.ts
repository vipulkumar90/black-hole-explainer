/**
 * Tests for the free fall into the hole: closed forms, and the edge of the black circle against rays traced with the
 * same equation and the same starting values as the shader (blackhole.frag.glsl, FALL).
 */

import { describe, expect, it } from 'vitest'
import { friendSeesYou, infallSpeed, shadowEdge, timeToCentre, youSeeFriend } from './infall'

const deg = (rad: number) => (rad * 180) / Math.PI

/** Trace one ray backwards from the falling camera at r0, psi away from straight in. True if it came from the sky. */
function seesSky(r0: number, psi: number): boolean {
  const B = infallSpeed(r0)
  const E = 1 - B * Math.cos(psi)
  if (E <= 0) return false
  let [x, y, vx, vy] = [r0, 0, B - Math.cos(psi), Math.sin(psi)]
  const h2 = (x * vy) ** 2
  for (let i = 0; i < 20000; i++) {
    const dt = (0.01 * Math.hypot(x, y)) / Math.hypot(vx, vy)
    x += (vx * dt) / 2
    y += (vy * dt) / 2
    const k = (-1.5 * h2 * dt) / Math.hypot(x, y) ** 5
    vx += k * x
    vy += k * y
    x += (vx * dt) / 2
    y += (vy * dt) / 2
    const r = Math.hypot(x, y)
    // like the shader: keep the in-out speed on its exact value, or rounding wins deep inside
    const vr = (x * vx + y * vy) / r
    const fix =
      ((E * E + (h2 * (1 / r - 1)) / (r * r) - vr * vr) * vr) / (2 * vr * vr + 0.001 * (vx * vx + vy * vy)) / r
    vx += fix * x
    vy += fix * y
    if (r > 100) return true
    if (r < 1 && x * vx + y * vy < 0) return false
  }
  return false
}

describe('edge of the black circle', () => {
  it.each([20, 5, 1.6, 1.5, 1.4, 1.01, 1, 0.99, 0.5, 0.1, 0.06])('matches traced rays at r = %f', (r) => {
    let black = 0
    let sky = Math.PI
    for (let i = 0; i < 18; i++) {
      const mid = (black + sky) / 2
      if (seesSky(r, mid)) sky = mid
      else black = mid
    }
    expect(Math.abs(deg(shadowEdge(r)) - deg(sky))).toBeLessThan(0.1)
  })
  it('has the known values', () => {
    for (const [r, edge] of [
      [5, 17.32],
      [1.5, 35.26],
      [1, 42.1],
      [0.5, 53.27],
      [0.1, 72.26],
    ])
      expect(deg(shadowEdge(r))).toBeCloseTo(edge, 1)
  })
  it('is what a camera at rest far away sees when the speed is 0', () =>
    expect(shadowEdge(20, 0)).toBeCloseTo(Math.asin((3 * Math.sqrt(3)) / 2 / 20), 6))
  it('grows steadily, without a jump at the photon sphere or the horizon, to half the view', () => {
    let last = shadowEdge(20)
    for (let r = 19.99; r > 0.01; r -= 0.01) {
      const now = shadowEdge(r)
      expect(now).toBeGreaterThan(last)
      if (r > 0.1) expect(now - last).toBeLessThan(0.05)
      last = now
    }
    expect(deg(shadowEdge(1e-6))).toBeCloseTo(90, 0)
  })
})

describe('speed and clocks', () => {
  it('falls at light speed at the horizon', () => expect(infallSpeed(1)).toBe(1))
  it('leaves 28 s from the horizon of Sgr A* to the centre', () => expect(timeToCentre(1) * 42.4).toBeCloseTo(28.3, 1))
  it('is the time the fall takes: d(time)/dr = 1/speed', () =>
    expect((timeToCentre(2.001) - timeToCentre(1.999)) / 0.002).toBeCloseTo(1 / infallSpeed(2), 5))
  it('a far friend sees your watch stop at the horizon and never sees more', () => {
    expect(friendSeesYou(4)).toBe(0.5)
    expect(friendSeesYou(1)).toBe(0)
    expect(friendSeesYou(0.5)).toBe(0)
  })
  it('you see the friend at half speed at the horizon, and slower after it', () => {
    expect(youSeeFriend(1)).toBe(0.5)
    expect(youSeeFriend(0.25)).toBeCloseTo(1 / 3, 9)
  })
})
