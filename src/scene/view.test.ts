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
  it('follows the `wide` flag the CSS media query reports, not the element width', () => {
    // 885px of element width + a 15px scrollbar = a 900px viewport: the CSS already shows the plate layout.
    const css = computeView(885, 800, 'story', true)
    expect(css.cx).toBeLessThan(885 / 2)
    expect(computeView(885, 800, 'story', false).cy).toBeCloseTo(800 * 0.34, 6)
    expect(computeView(885, 800, 'story').cy).toBeCloseTo(800 * 0.34, 6) // default: judged by width alone
  })
  it('project() maps the hole centre to (cx, cy)', () => {
    const v = computeView(1280, 800, 'story')
    expect(project(v, 0, 0)).toEqual({ x: v.cx, y: v.cy })
  })

  it('peek strip: hole centred below the top bar, same scale as the hero on a phone', () => {
    const hero = computeView(390, 844, 'story', false)
    const peek = computeView(390, 267, 'story', false, 56) // 56px bar + a 211px window (25% of 844)
    expect(peek.cx).toBe(195)
    expect(peek.cy).toBeCloseTo(56 + (267 - 56) / 2)
    expect(peek.unitsPerPx / hero.unitsPerPx).toBeLessThan(1.05) // at most ~5% smaller than the hero hole
    expect(Number.isFinite(peek.tanHalf)).toBe(true)
  })
})
