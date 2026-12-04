/**
 * Tests for the "Feed it a star" choreography: the orbit (periapsis, start distance, energy), the stretch, the blob
 * budget the shader allows, the flare window and the end of the animation.
 */

import { describe, expect, it } from 'vitest'
import { MAX_BLOBS, STAR_FEED_DURATION, STAR_FEED_POSES, starFeedFrame, starPath, stretchAt } from './starFeed'

describe('starPath', () => {
  it('is at periapsis (6 r_s) at t = 6 s', () => expect(starPath(6).r).toBeCloseTo(6, 6))
  it('starts about 24 r_s out at t = 0 and is never closer than periapsis', () => {
    expect(starPath(0).r).toBeGreaterThan(22)
    expect(starPath(0).r).toBeLessThan(26)
    for (let t = 0; t <= STAR_FEED_DURATION; t += 0.25) expect(starPath(t).r).toBeGreaterThanOrEqual(6 - 1e-9)
  })
  it('moves inward before periapsis and outward after', () => {
    expect(starPath(4).r).toBeLessThan(starPath(2).r)
    expect(starPath(9).r).toBeGreaterThan(starPath(7).r)
  })
  it('has a unit direction vector and a finite position at every moment', () => {
    for (let t = 0; t <= STAR_FEED_DURATION; t += 0.5) {
      const p = starPath(t)
      expect(Math.hypot(...p.dir)).toBeCloseTo(1, 9)
      expect(p.pos.every(Number.isFinite)).toBe(true)
    }
  })
  it('satisfies Barker: radius = periapsis (1 + tan²(θ/2)) is the parabola r = 2·periapsis / (1 + cos θ)', () => {
    const p = starPath(3)
    // angle from periapsis direction (+x): cosθ = x / r
    const cosT = p.pos[0] / p.r
    expect(p.r).toBeCloseTo((2 * 6) / (1 + cosT), 6)
  })
})

describe('stretchAt', () => {
  it('is 1 (round) far away and at its maximum once past periapsis', () => {
    expect(stretchAt(0)).toBe(1)
    expect(stretchAt(6)).toBeCloseTo(7, 6)
    expect(stretchAt(12)).toBeCloseTo(7, 6) // kept after periapsis
  })
  it('grows monotonically on the way in', () => {
    let last = 1
    for (let t = 0; t <= 6; t += 0.25) {
      const s = stretchAt(t)
      expect(s).toBeGreaterThanOrEqual(last - 1e-12)
      last = s
    }
  })
})

describe('starFeedFrame', () => {
  it('never exceeds the shader blob budget and has no NaNs', () => {
    for (let t = 0; t < STAR_FEED_DURATION; t += 0.2) {
      const f = starFeedFrame(t)
      expect(f.blobs.length).toBeLessThanOrEqual(MAX_BLOBS)
      for (const b of f.blobs) expect([b.x, b.y, b.z, b.radius, ...b.color].every(Number.isFinite)).toBe(true)
    }
  })
  it('has a trail only after the star starts to be stretched', () => {
    expect(starFeedFrame(0).blobs.length).toBe(3) // just the body
    expect(starFeedFrame(9).blobs.length).toBeGreaterThan(5)
  })
  it('the disk is untouched (gain exactly 1) outside the flare window, and brighter inside it', () => {
    expect(starFeedFrame(3).diskGain).toBe(1)
    expect(starFeedFrame(8).diskGain).toBe(1)
    expect(starFeedFrame(12.5).diskGain).toBeGreaterThan(1.5)
    expect(starFeedFrame(16.9).diskGain).toBe(1)
  })
  it('is empty and done after the duration', () => {
    const f = starFeedFrame(STAR_FEED_DURATION)
    expect(f.done).toBe(true)
    expect(f.blobs).toEqual([])
    expect(f.diskGain).toBe(1)
  })
  it('the four still poses show the four phases, one each and in order', () => {
    expect(STAR_FEED_POSES.map((t) => starFeedFrame(t).phase)).toEqual([0, 1, 2, 3])
  })
})
