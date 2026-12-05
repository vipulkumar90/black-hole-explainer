/**
 * Tests for the star's screen placement: it must use the same camera convention as the shader.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_ORBIT } from './camera'
import { holeMask, overlapsMask, projectStar, shadowImpact, STAR_POS, STAR_RADIUS } from './starPlacement'
import { computeView } from './view'

const W = 1200
const H = 800
const view = computeView(W, H, 'sandbox')

describe('projectStar', () => {
  it('maps the world origin (the hole) to the view centre, y up', () => {
    const d = projectStar(DEFAULT_ORBIT, view, [0, 0, 0], 1, H)!
    expect(d.cx).toBeCloseTo(view.cx, 6)
    expect(d.cy).toBeCloseTo(H - view.cy, 6)
    expect(d.depth).toBeCloseTo(DEFAULT_ORBIT.dist, 6)
  })

  it('puts a point to the right of the hole (+x at az 0) to the right on screen, and above to the top', () => {
    const o = { az: 0, el: 0, dist: 26 }
    const r = projectStar(o, view, [5, 0, 0], 1, H)!
    expect(r.cx).toBeGreaterThan(view.cx)
    expect(r.cy).toBeCloseTo(H - view.cy, 6)
    const u = projectStar(o, view, [0, 5, 0], 1, H)!
    expect(u.cy).toBeGreaterThan(H - view.cy)
    expect(u.cx).toBeCloseTo(view.cx, 6)
  })

  it('matches the shader pixel formula for an off-axis point', () => {
    // Shader: pixel = centre + (tan angle / tanHalf) * H/2 along each screen axis. At az 0, el 0: x/depth and y/depth.
    const o = { az: 0, el: 0, dist: 30 }
    const d = projectStar(o, view, [3, 2, -10], 1, H)!
    const depth = 40
    expect(d.depth).toBeCloseTo(depth, 6)
    expect(d.cx).toBeCloseTo(view.cx + ((3 / depth / view.tanHalf) * H) / 2, 6)
    expect(d.cy).toBeCloseTo(H - view.cy + ((2 / depth / view.tanHalf) * H) / 2, 6)
  })

  it('scales the radius with 1 / distance', () => {
    const near = projectStar({ az: 0, el: 0, dist: 20 }, view, [0, 0, 0], 3.9, H)!
    const far = projectStar({ az: 0, el: 0, dist: 40 }, view, [0, 0, 0], 3.9, H)!
    expect(near.radiusPx / far.radiusPx).toBeCloseTo(2, 6)
  })

  it('returns null for a star behind the camera', () => {
    // Camera at (0, 0, 26) looking at -z: a point at z = 40 is behind it.
    expect(projectStar({ az: 0, el: 0, dist: 26 }, view, [0, 0, 40], 1, H)).toBeNull()
  })

  it('follows the azimuth: at az 90 the camera is on +x, so screen-right is -z and a point at +z is on the left', () => {
    const d = projectStar({ az: Math.PI / 2, el: 0, dist: 26 }, view, [0, 0, 5], 1, H)!
    expect(d.cx).toBeLessThan(view.cx)
  })

  it('stays finite over a pole (camera up flips to the safe axis)', () => {
    const d = projectStar({ az: 0.4, el: Math.PI / 2, dist: 20 }, view, STAR_POS, STAR_RADIUS, H)!
    for (const x of [d.cx, d.cy, d.radiusPx, d.depth]) expect(Number.isFinite(x)).toBe(true)
  })
})

describe('default star placement', () => {
  it('is 1.5x the shadow radius, ~16 r_s from the hole', () => {
    expect(STAR_RADIUS / shadowImpact(1)).toBeCloseTo(1.5, 6)
    expect(Math.hypot(...STAR_POS)).toBeGreaterThan(13)
    expect(Math.hypot(...STAR_POS)).toBeLessThan(18)
  })

  it('sits at the upper left of the hole and clear of the shadow and disk at the default camera', () => {
    const d = projectStar(DEFAULT_ORBIT, view, STAR_POS, STAR_RADIUS, H)!
    expect(d.cx).toBeLessThan(view.cx)
    expect(d.cy).toBeGreaterThan(H - view.cy)
    const m = holeMask(DEFAULT_ORBIT, view, H, 1)
    expect(overlapsMask(d.cx - view.cx, d.cy - (H - view.cy), d.radiusPx, m)).toBe(false)
    // and the apparent size is about 1.5x the shadow
    const shadowPx = (shadowImpact(1) / Math.sqrt(26 * 26 - shadowImpact(1) ** 2)) * ((0.5 * H) / view.tanHalf)
    expect(d.radiusPx / shadowPx).toBeGreaterThan(1.25)
    expect(d.radiusPx / shadowPx).toBeLessThan(1.6)
  })
})

describe('holeMask', () => {
  it('covers more than the shadow disc and shrinks vertically as the camera drops to the disk plane', () => {
    const flat = holeMask({ az: 0, el: 0, dist: 26 }, view, H, 1)
    const top = holeMask({ az: 0, el: 1.2, dist: 26 }, view, H, 1)
    const shadowPx = (shadowImpact(1) / Math.sqrt(26 * 26 - shadowImpact(1) ** 2)) * ((0.5 * H) / view.tanHalf)
    expect(flat.halo).toBeGreaterThan(shadowPx)
    expect(flat.ay).toBeLessThan(top.ay)
    expect(flat.ay).toBeGreaterThan(0)
    expect(flat.ax).toBeGreaterThan(flat.ay)
  })

  it('overlapsMask is a conservative bounding test', () => {
    const m = { halo: 50, ax: 100, ay: 20 }
    expect(overlapsMask(0, 0, 5, m)).toBe(true)
    expect(overlapsMask(80, 0, 5, m)).toBe(true) // on the disk ellipse
    expect(overlapsMask(300, 0, 50, m)).toBe(false)
    expect(overlapsMask(0, 120, 50, m)).toBe(false)
  })
})
