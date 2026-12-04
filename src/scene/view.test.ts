/**
 * Tests for the shared camera framing: finite output at any size, and the hole placement per layout.
 */

import { describe, expect, it } from 'vitest'
import { computeView, PLATE_BREAKPOINT, project } from './view'

describe('computeView', () => {
  it.each([
    [0, 0],
    [0, 800],
    [1280, 0],
  ])('stays finite for a %ix%i element (hidden or collapsed)', (w, h) => {
    for (const variant of ['story', 'sandbox'] as const) {
      const v = computeView(w, h, variant)
      for (const x of [v.cx, v.cy, v.unitsPerPx, v.tanHalf]) expect(Number.isFinite(x)).toBe(true)
    }
  })
  it('centres the hole in the sandbox', () => {
    const v = computeView(1000, 600, 'sandbox')
    expect(v.cx).toBe(500)
    expect(v.cy).toBe(300)
  })
  it('puts the story hole in the left plate on wide screens and high up on phones', () => {
    expect(computeView(PLATE_BREAKPOINT, 800, 'story').cx).toBeLessThan(PLATE_BREAKPOINT / 2)
    expect(computeView(375, 740, 'story').cy).toBeCloseTo(740 * 0.34, 6)
  })
  it('project() maps the hole centre to (cx, cy)', () => {
    const v = computeView(1280, 800, 'story')
    expect(project(v, 0, 0)).toEqual({ x: v.cx, y: v.cy })
  })
})
