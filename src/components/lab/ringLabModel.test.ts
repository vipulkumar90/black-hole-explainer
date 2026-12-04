/**
 * Tests for the Einstein-ring picture: a galaxy exactly behind the lens makes a ring around the lens (bright pixels
 * all at about θ_E, none at the centre), and moving it off alignment breaks the ring into an arc.
 */

import { describe, expect, it } from 'vitest'
import { ALIGNED, galaxyBrightness, renderRing, ringState } from './ringLabModel'

const W = 120
const H = 90
const SPAN = 6 / W

const brightPixels = (cx: number, cy: number) => {
  const buf = new Uint8ClampedArray(W * H * 4)
  renderRing(buf, W, H, cx, cy)
  const pts: { r: number; angle: number }[] = []
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      if (buf[(j * W + i) * 4 + 2] > 140) {
        const x = (i + 0.5 - W / 2) * SPAN
        const y = (H / 2 - (j + 0.5)) * SPAN
        pts.push({ r: Math.hypot(x, y), angle: Math.atan2(y, x) })
      }
    }
  return pts
}

describe('galaxyBrightness', () => {
  it('is brightest at the centre and fades away from it', () => {
    expect(galaxyBrightness(0, 0, 0, 0)).toBeGreaterThan(galaxyBrightness(0.3, 0, 0, 0))
    expect(galaxyBrightness(2, 2, 0, 0)).toBeLessThan(1e-6)
  })
  it('moves with the galaxy', () => expect(galaxyBrightness(1, 1, 1, 1)).toBeCloseTo(galaxyBrightness(0, 0, 0, 0), 12))
})

describe('renderRing', () => {
  it('perfect alignment: a ring at the Einstein radius, nothing at the lens', () => {
    const pts = brightPixels(0, 0)
    expect(pts.length).toBeGreaterThan(50)
    for (const p of pts) expect(Math.abs(p.r - 1)).toBeLessThan(0.45) // a ring about θ_E, as wide as the galaxy
    // all around the circle, not only on one side: bright pixels in each of the four quadrants
    const quadrants = new Set(pts.map((p) => Math.floor((p.angle + Math.PI) / (Math.PI / 2))))
    expect(quadrants.size).toBe(4)
  })
  it('galaxy far off to one side: the main image sits on that side, not all around', () => {
    const pts = brightPixels(1.5, 0)
    expect(pts.length).toBeGreaterThan(5)
    const onThatSide = pts.filter((p) => Math.cos(p.angle) > 0).length
    expect(onThatSide / pts.length).toBeGreaterThan(0.8) // the big image is on the galaxy's side; the inner one is tiny
  })
  it('opaque everywhere and finite', () => {
    const buf = new Uint8ClampedArray(W * H * 4)
    renderRing(buf, W, H, 0.3, -0.2)
    for (let k = 3; k < buf.length; k += 4) expect(buf[k]).toBe(255)
  })
})

describe('ringState', () => {
  it('names the regimes', () => {
    expect(ringState(0)).toBe('ring')
    expect(ringState(ALIGNED)).toBe('ring')
    expect(ringState(0.3)).toBe('arc')
    expect(ringState(1)).toBe('two')
    expect(ringState(2)).toBe('far')
  })
})
