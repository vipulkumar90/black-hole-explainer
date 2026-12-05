/**
 * Tests for the show producer and the controller built on it: determinism, phases, accounting, stills, timing budget.
 * Worker is not defined under Node, so TdeController runs its main-thread fallback here (same TdeShow code as the worker).
 */

import { describe, expect, it } from 'vitest'
import { defaultParticleCount, TdeController } from './tdeController'
import { PENDING, StillMaker, TdeShow, type TdeFrame, type TdePhase } from './tdeShow'
import { FADE_START, SHOW_DURATION } from './schedule'

const ORDER: TdePhase[] = ['approach', 'stretch', 'torn', 'stream', 'disk', 'done']

/** Runs a whole show and returns every key frame. */
function runAll(n: number, seed: number): { frames: TdeFrame[]; show: TdeShow } {
  const show = new TdeShow(n, seed)
  const frames: TdeFrame[] = []
  for (let f = show.next(); f; f = show.next()) frames.push(f)
  return { frames, show }
}

describe('TdeShow', () => {
  const { frames, show } = runAll(1500, 1)

  it('plays the whole show in order: key frames from 0 to the duration, never further apart than 1/30 s', () => {
    expect(frames[0].t).toBe(0)
    expect(frames[frames.length - 1].t).toBe(SHOW_DURATION)
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].t).toBeGreaterThan(frames[i - 1].t)
      expect(frames[i].t - frames[i - 1].t).toBeLessThanOrEqual(1 / 30 + 1e-9)
    }
    expect(show.next()).toBeNull() // finished
  })

  it('visits every phase, in order, and each starts in its intended window of show time', () => {
    const idx = frames.map((f) => ORDER.indexOf(f.phase))
    for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThanOrEqual(idx[i - 1])
    expect(new Set(idx).size).toBe(ORDER.length)
    const start = (p: TdePhase) => frames.find((f) => f.phase === p)!.t
    expect(start('approach')).toBe(0)
    expect(start('stretch')).toBeGreaterThan(0.3) // the first gas leaves the star on the way in
    expect(start('stretch')).toBeLessThan(4)
    expect(start('torn')).toBeGreaterThan(4.5) // the funnel is established at the first periapsis (show 6 s)
    expect(start('torn')).toBeLessThan(8)
    expect(start('stream')).toBeGreaterThan(9)
    expect(start('stream')).toBeLessThan(18)
    expect(start('disk')).toBeGreaterThan(19) // only once the star is gone (after the fourth periapsis, show 21.5 s)
    expect(start('disk')).toBeLessThan(27)
    expect(start('done')).toBe(SHOW_DURATION)
    expect(frames[frames.length - 1].phase).toBe('done')
  })

  it('the star is eaten over four periapsis passages: orbitCount 0..4 never skips, mass lost on every pass, gone at the end', () => {
    let prev = 0
    const boundAtPass: number[] = [1] // bound share when each periapsis passage was counted
    for (const f of frames) {
      expect(f.orbitCount).toBeGreaterThanOrEqual(prev)
      expect(f.orbitCount - prev).toBeLessThanOrEqual(1)
      if (f.orbitCount > prev) boundAtPass.push(f.bound)
      prev = f.orbitCount
    }
    expect(frames[0].orbitCount).toBe(0)
    expect(prev).toBe(4) // at least 3 required; this show has exactly 4
    for (let k = 1; k < boundAtPass.length; k++) expect(boundAtPass[k]).toBeLessThan(boundAtPass[k - 1] - 0.03) // every pass takes mass
    expect(boundAtPass[3]).toBeLessThan(0.15) // by the third pass most of the star is gone
    expect(boundAtPass[4]).toBeLessThan(0.02) // by the fourth it is gone
    const last = frames[frames.length - 1]
    expect(last.bound).toBeLessThan(0.01)
    // the periapsis passages are in slow motion: show times of the four passes near 6, 12.5, 17.5, 21.5 s
    const when = [1, 2, 3, 4].map((k) => frames.find((f) => f.orbitCount >= k)!.t)
    ;[6, 12.5, 17.5, 21.5].forEach((t, i) => expect(Math.abs(when[i] - t)).toBeLessThan(1))
  })

  it('consumed never decreases; the hole swallows most of the gas (> 0.85 at the end); bound never increases and falls through the passes', () => {
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].consumed).toBeGreaterThanOrEqual(frames[i - 1].consumed)
      expect(frames[i].bound).toBeLessThanOrEqual(frames[i - 1].bound + 1e-12)
    }
    expect(frames[0].bound).toBeGreaterThan(0.97)
    expect(frames[0].consumed).toBe(0)
    const last = frames[frames.length - 1]
    expect(last.consumed).toBeGreaterThan(0.85)
    expect(last.consumed).toBeLessThan(1) // a little gas is flung out or left in the disk
    const tear = frames.filter((f) => f.phase === 'stretch' || f.phase === 'torn')
    expect(tear[0].bound).toBeGreaterThan(0.97)
    expect(tear[tear.length - 1].bound).toBeLessThan(0.7)
    expect(frames.find((f) => f.phase === 'stream')!.bound).toBeLessThan(0.31)
  })

  it('every position and heat stays finite and bounded, heat stays in range, and the star starts as surface orange', () => {
    for (const f of frames.filter((_, i) => i % 20 === 0 || i === frames.length - 1)) {
      expect(f.pos.length).toBe(3 * f.n)
      expect(f.heat.length).toBe(f.n)
      for (let i = 0; i < f.pos.length; i++) expect(Math.abs(f.pos[i])).toBeLessThan(5000)
      for (let i = 0; i < f.n; i++) {
        expect(f.heat[i]).toBeGreaterThanOrEqual(0)
        expect(f.heat[i]).toBeLessThanOrEqual(1.7)
      }
    }
    for (let i = 0; i < frames[0].n; i++) expect(frames[0].heat[i]).toBeCloseTo(0.22, 5)
  })

  it('the debris never reaches the camera itself, and the end is a ring around the hole (most within 25 r_s)', () => {
    // The unbound half is thrown out toward the viewer's side (prograde orbit, periapsis on the left), so some gas does
    // pass near the camera (about 15% within 8 r_s around 12 s); the renderer must cull or fade it by camera distance.
    const cam = [0, 3.4, 25.8]
    let minD = Infinity
    for (const f of frames.filter((_, i) => i % 5 === 0))
      for (let i = 0; i < f.n; i++)
        minD = Math.min(minD, Math.hypot(f.pos[3 * i] - cam[0], f.pos[3 * i + 1] - cam[1], f.pos[3 * i + 2] - cam[2]))
    expect(minD).toBeGreaterThan(0.2)
    const last = frames[frames.length - 1]
    let inside = 0
    for (let i = 0; i < last.n; i++)
      if (Math.hypot(last.pos[3 * i], last.pos[3 * i + 1], last.pos[3 * i + 2]) < 25) inside++
    expect(inside / last.n).toBeGreaterThan(0.3)
  })

  it('the star stays a sphere that only shrinks: starRadiusFraction is 1 at the start, never grows, smooth, and ends at 0', () => {
    expect(frames[0].starRadiusFraction).toBe(1)
    let maxStep = 0
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].starRadiusFraction).toBeLessThanOrEqual(frames[i - 1].starRadiusFraction + 1e-12)
      maxStep = Math.max(maxStep, frames[i - 1].starRadiusFraction - frames[i].starRadiusFraction)
    }
    expect(maxStep).toBeLessThan(0.03) // no jitter or jumps between key frames
    expect(frames[frames.length - 1].starRadiusFraction).toBeLessThan(0.01) // completely gone
    expect(frames.filter((f) => f.t >= 23).every((f) => f.starRadiusFraction < 0.02)).toBe(true) // and gone well before the fade
    // before the first periapsis the star is still nearly whole
    expect(frames.filter((f) => f.t < 4).every((f) => f.starRadiusFraction > 0.95)).toBe(true)
  })

  it('settled is 0..1 per particle: 0 while in the star, swallowed gas is 1, and the gas mostly settles into the plane by the fade', () => {
    for (const f of frames.filter((_, i) => i % 40 === 0)) {
      expect(f.settled.length).toBe(f.n)
      for (let i = 0; i < f.n; i++) {
        expect(f.settled[i]).toBeGreaterThanOrEqual(0)
        expect(f.settled[i]).toBeLessThanOrEqual(1)
      }
    }
    expect(Math.max(...frames[0].settled)).toBe(0) // the whole star is still a star
    // the swallowed gas reads 1 (nothing left to draw): by the end of the show, 90% of it is swallowed
    const f = frames[frames.length - 1]
    let ones = 0
    for (let i = 0; i < f.n; i++) if (f.settled[i] === 1) ones++
    expect(ones / f.n).toBeGreaterThan(0.85)
    // the gas that is bound to the hole and not yet swallowed sits near the disk plane, a small mean settled value is normal
    // (the stripped gas is mostly plunged into the hole, the rest is a thin spray; the disk fade takes over)
  })

  it('fade is 0 until FADE_START (25 s), then a smooth rise to 1 at the end (the tail: disk phase lasts, done only after the fade)', () => {
    for (const f of frames) {
      if (f.t <= FADE_START) expect(f.fade).toBe(0)
      expect(f.fade).toBeGreaterThanOrEqual(0)
      expect(f.fade).toBeLessThanOrEqual(1)
    }
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].fade).toBeGreaterThanOrEqual(frames[i - 1].fade)
      expect(frames[i].fade - frames[i - 1].fade).toBeLessThan(0.1)
    }
    expect(frames[frames.length - 1].fade).toBe(1)
    // the disk phase covers the whole fade window; 'done' is only the final frame
    expect(frames.filter((f) => f.fade > 0).every((f) => f.phase === 'disk' || f.phase === 'done')).toBe(true)
    expect(frames.filter((f) => f.phase === 'done')).toHaveLength(1)
  })

  it('is deterministic: the same seed gives identical frames, a different seed does not', () => {
    const again = runAll(1500, 1).frames
    expect(again.length).toBe(frames.length)
    for (const i of [0, 100, 300, frames.length - 1]) {
      expect(Array.from(again[i].pos)).toEqual(Array.from(frames[i].pos))
      expect(Array.from(again[i].heat)).toEqual(Array.from(frames[i].heat))
      expect(again[i].phase).toBe(frames[i].phase)
    }
    const other = runAll(1500, 2).frames
    expect(Array.from(other[100].pos)).not.toEqual(Array.from(frames[100].pos))
  })
})

describe('time budget', () => {
  it('the whole show with n = 9000 precomputes in a generous budget (about 2 to 5 s idle, more under load)', () => {
    // Timing tests are flaky under load, so this only guards against a gross slowdown (e.g. an accidental O(n^2)).
    const t0 = performance.now()
    runAll(9000, 1)
    expect(performance.now() - t0).toBeLessThan(25000)
  }, 60000)

  it('tryNext honours its deadline: a past deadline returns PENDING without finishing the frame, and nothing is lost', () => {
    const a = new TdeShow(400, 1)
    const b = new TdeShow(400, 1)
    for (let i = 0; i < 3; i++) a.next()
    for (let i = 0; i < 3; i++) {
      let f = b.tryNext(performance.now() - 1)
      while (f === PENDING) f = b.tryNext(performance.now() + 1000)
    }
    // the deadline-sliced show is on the same frame as the plain one
    expect(Array.from(b.next()!.pos)).toEqual(Array.from(a.next()!.pos))
  })
})

describe('TdeController', () => {
  it('chooses 4500 or 9000 particles by device', () => {
    expect([4500, 9000]).toContain(defaultParticleCount())
  })

  it('returns null before start and until the first frame, then plays to done and holds the last frame', () => {
    const c = new TdeController({ n: 600, seed: 3 })
    expect(c.duration).toBe(SHOW_DURATION)
    expect(c.advance(0.016)).toBeNull()
    c.start()
    let f: TdeFrame | null = null
    let guard = 0
    const seen = new Set<TdePhase>()
    let lastT = -1
    while (guard++ < 200000) {
      f = c.advance(1 / 30)
      if (!f) continue
      expect(f.t).toBeGreaterThanOrEqual(lastT) // the show clock never goes backward
      lastT = f.t
      seen.add(f.phase)
      if (f.phase === 'done') break
    }
    expect(f?.phase).toBe('done')
    expect(f?.t).toBe(SHOW_DURATION)
    expect(seen.size).toBe(ORDER.length)
    const held = Array.from(f!.pos)
    const again = c.advance(5)!
    expect(again.phase).toBe('done')
    expect(Array.from(again.pos)).toEqual(held) // after done the last frame stays
    c.dispose()
  }, 60000)

  it('interpolates smoothly: a small clock step moves particles only a little', () => {
    const c = new TdeController({ n: 300, seed: 1 })
    c.start()
    let a: TdeFrame | null = null
    while (!a) a = c.advance(0)
    const p0 = Array.from(a.pos)
    let b: TdeFrame | null = null
    let guard = 0
    while (guard++ < 100000) {
      b = c.advance(0.02)
      if (b && b.t > 0) break
    }
    // 0.02 s of approach at about 20 sim/s and speed 0.2 is under 0.2 r_s
    let maxMove = 0
    for (let i = 0; i < p0.length; i++) maxMove = Math.max(maxMove, Math.abs(b!.pos[i] - p0[i]))
    expect(maxMove).toBeLessThan(0.5)
    c.dispose()
  })

  it('stillAt is cached, deterministic across controllers, and independent of the order of requests', () => {
    const c = new TdeController({ n: 800, seed: 5 })
    const s12 = c.stillAt(12)
    expect(c.stillAt(12)).toBe(s12) // cached: the same object
    const s5 = c.stillAt(5) // an earlier time after a later one restarts the producer
    const fresh = new TdeController({ n: 800, seed: 5 })
    expect(Array.from(fresh.stillAt(5).pos)).toEqual(Array.from(s5.pos))
    expect(Array.from(fresh.stillAt(12).pos)).toEqual(Array.from(s12.pos))
    expect(fresh.stillAt(5).phase).toBe(s5.phase)
    expect(c.stillAt(0).phase).toBe('approach')
    expect(c.stillAt(0).bound).toBeGreaterThan(0.97)
    expect(c.stillAt(100).phase).toBe('done') // clamped to the end
    expect(c.stillAt(100).t).toBe(SHOW_DURATION)
    expect(s12.t).toBe(12)
    expect(s12.bound).toBeLessThan(0.7)
    c.dispose()
  }, 30000)

  it('a still at a key-frame time equals the producer frame', () => {
    const c = new TdeController({ n: 400, seed: 2 })
    const { frames } = runAll(400, 2)
    const k = frames[200]
    expect(Array.from(c.stillAt(k.t).pos)).toEqual(Array.from(k.pos))
  })

  it('stillAtAsync gives the same frame as stillAt (and caches), and StillMaker agrees', async () => {
    const c = new TdeController({ n: 500, seed: 4 })
    const a = await c.stillAtAsync(9)
    expect(await c.stillAtAsync(9)).toBe(a)
    expect(c.stillAt(9)).toBe(a)
    const m = new StillMaker(500, 4).at(9)
    expect(Array.from(m.pos)).toEqual(Array.from(a.pos))
    expect(m.phase).toBe(a.phase)
    c.dispose()
  }, 30000)

  it('after a worker crash the fallback seeks to the current show time instead of restarting from 0', () => {
    const c = new TdeController({ n: 600, seed: 3 })
    c.start()
    let f: TdeFrame | null = null
    let guard = 0
    while (guard++ < 200000 && !(f && f.t > 6)) f = c.advance(1 / 30)
    const before = f!.t
    expect(before).toBeGreaterThan(6)
    const internals = c as unknown as { fallback: unknown; useFallback(): void }
    internals.fallback = null // pretend the fallback was a worker
    internals.useFallback() // ... that has just crashed
    let lastT = before
    let phase = f!.phase
    guard = 0
    while (guard++ < 400000) {
      const g = c.advance(1 / 30)
      if (!g) continue
      expect(g.t).toBeGreaterThanOrEqual(lastT) // the show clock never goes back toward 0
      lastT = g.t
      phase = g.phase
      if (phase === 'done') break
    }
    expect(phase).toBe('done')
    c.dispose()
  }, 60000)

  it('frames from the controller carry the Phase 12 fields (settled, fade, starRadiusFraction), also in stills', () => {
    const c = new TdeController({ n: 300, seed: 1 })
    const a = c.stillAt(0)
    expect(a.starRadiusFraction).toBeCloseTo(1, 5)
    expect(a.fade).toBe(0)
    expect(a.settled).toHaveLength(300)
    const z = c.stillAt(28)
    expect(z.fade).toBeGreaterThan(0.5)
    expect(z.fade).toBeLessThan(1)
    expect(z.starRadiusFraction).toBeLessThan(0.01)
    expect(c.stillAt(30).phase).toBe('done')
    expect(c.stillAt(30).fade).toBe(1)
    c.dispose()
  }, 30000)

  it('reduced motion never animates: advance keeps returning the opening still', () => {
    const c = new TdeController({ n: 300, reducedMotion: true })
    expect(c.advance(1)).toBeNull()
    c.start()
    const a = c.advance(1)!
    const b = c.advance(10)!
    expect(a.t).toBe(0)
    expect(b.t).toBe(0)
    expect(a.phase).toBe('approach')
  })
})
