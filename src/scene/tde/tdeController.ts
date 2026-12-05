/**
 * TdeController: a ready-to-render stream of frames for the scale-model star falling into the black hole.
 *
 * The expensive part (a leapfrog n-body run, see physics/tdeSim.ts and tdeShow.ts) happens in a Web Worker, ahead of the
 * render clock. The main thread keeps a short queue of key frames (30 per show second, closer when the sim moves fast) and
 * linearly interpolates between the two that surround the show clock, so the motion is smooth at any display rate. If a
 * Worker cannot be created (tests, very old browsers) the same producer runs on the main thread in slices of a few ms.
 * If the producer falls behind, the show clock simply waits (it never skips ahead).
 *
 * The frame returned by advance() is a reused object: read or upload it before the next advance() call. stillAt() returns
 * independent cached frames.
 *
 * Reduced motion: advance() does nothing animated, it keeps returning the opening still; use stillAt(seconds) for the
 * "Next step" stills. No worker is started in that mode.
 */

import { PENDING, TdeShow, type TdeFrame } from './tdeShow'
import type { FromWorker } from './tdeWorker'
import { SHOW_DURATION } from './schedule'

export type { TdePhase } from './phase'
export type { TdeFrame } from './tdeShow'

/** Show seconds of frames kept queued ahead of the clock (the worker uses its own LEAD of the same size). */
const LEAD = 2
/** Main-thread fallback: longest time spent producing per advance() call [ms]. */
const FALLBACK_SLICE_MS = 5

/** 9000 particles by default, 4500 on weak devices (4 or fewer cores, or a coarse pointer: phones and tablets). */
export function defaultParticleCount(): number {
  const few = typeof navigator !== 'undefined' && (navigator.hardwareConcurrency ?? 8) <= 4
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  return few || coarse ? 4500 : 9000
}

/** Linear blend of two frames (a at f = 0, b at f = 1); the phase is a's. Writes into `out` if given. */
export function lerpFrame(a: TdeFrame, b: TdeFrame, f: number, t: number, out?: TdeFrame): TdeFrame {
  const n = a.n
  const o: TdeFrame = out ?? {
    n,
    pos: new Float32Array(3 * n),
    heat: new Float32Array(n),
    centre: [0, 0, 0],
    bound: 0,
    consumed: 0,
    phase: a.phase,
    t,
  }
  const g = 1 - f
  for (let i = 0; i < 3 * n; i++) o.pos[i] = g * a.pos[i] + f * b.pos[i]
  for (let i = 0; i < n; i++) o.heat[i] = g * a.heat[i] + f * b.heat[i]
  for (let k = 0; k < 3; k++) o.centre[k] = g * a.centre[k] + f * b.centre[k]
  o.bound = g * a.bound + f * b.bound
  o.consumed = g * a.consumed + f * b.consumed
  o.phase = a.phase
  o.t = t
  return o
}

export class TdeController {
  readonly n: number
  readonly seed: number
  readonly reducedMotion: boolean
  /** Show seconds the whole story takes. */
  readonly duration = SHOW_DURATION

  private started = false
  private clock = 0
  private queue: TdeFrame[] = []
  private complete = false // the final 'done' frame has arrived
  private worker: Worker | null = null
  private fallback: TdeShow | null = null
  private out: TdeFrame | null = null // the reused return value of advance()

  // stills (reduced motion / "Next step"): a forward-only producer plus a cache
  private stillShow: TdeShow | null = null
  private stillPrev: TdeFrame | null = null
  private stillCur: TdeFrame | null = null
  private readonly stillCache = new Map<number, TdeFrame>()

  constructor(opts: { n?: number; seed?: number; reducedMotion?: boolean } = {}) {
    this.n = opts.n ?? defaultParticleCount()
    this.seed = opts.seed ?? 1
    this.reducedMotion = opts.reducedMotion ?? false
  }

  /** Starts (or restarts) the show from show time 0. */
  start(): void {
    this.stop()
    this.started = true
    if (this.reducedMotion) return // stills only
    if (typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('./tdeWorker.ts', import.meta.url), { type: 'module' })
        w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data.frames)
        w.onerror = () => this.useFallback() // the worker failed to load or crashed: carry on on the main thread
        w.postMessage({ type: 'init', n: this.n, seed: this.seed })
        this.worker = w
        return
      } catch {
        // fall through to the main-thread producer
      }
    }
    this.fallback = new TdeShow(this.n, this.seed)
  }

  /** Stops producing and forgets the running show (cached stills stay). */
  stop(): void {
    this.started = false
    this.worker?.postMessage({ type: 'stop' })
    this.worker?.terminate()
    this.worker = null
    this.fallback = null
    this.queue = []
    this.complete = false
    this.clock = 0
    this.out = null
  }

  /**
   * Moves the show clock on by `realDtSeconds` (held back if the producer has not caught up) and returns the frame at
   * the new show time, or null until the first frame has arrived (or before start()).
   */
  advance(realDtSeconds: number): TdeFrame | null {
    if (this.reducedMotion) return this.started ? this.stillAt(0) : null
    if (!this.started) return null
    this.pumpFallback()
    if (this.queue.length === 0) return null
    // wanted clock, limited to what has been produced so far (wait for the producer rather than skip)
    const have = this.queue[this.queue.length - 1].t
    const want = Math.min(this.clock + Math.max(realDtSeconds, 0), this.complete ? SHOW_DURATION : have)
    this.clock = Math.max(this.clock, want)
    // drop frames the clock has passed, keeping the one just before it
    while (this.queue.length > 1 && this.queue[1].t <= this.clock) this.queue.shift()
    this.worker?.postMessage({ type: 'clock', t: this.clock })
    const a = this.queue[0]
    const b = this.queue[1]
    if (!b) return this.copyOut(a)
    const f = Math.min(Math.max((this.clock - a.t) / (b.t - a.t), 0), 1)
    return (this.out = lerpFrame(a, b, f, this.clock, this.out ?? undefined))
  }

  /**
   * A deterministic frame at show time `showSeconds` (clamped to the show), computed synchronously on the main thread
   * and cached: the same request gives the same object, a fresh controller with the same seed and n gives equal values.
   * Computing up to a late time takes up to about a second (the whole show is about 2 s at n = 9000).
   */
  stillAt(showSeconds: number): TdeFrame {
    const s = Math.min(Math.max(Number.isFinite(showSeconds) ? showSeconds : 0, 0), SHOW_DURATION)
    const key = Math.round(s * 100)
    const hit = this.stillCache.get(key)
    if (hit) return hit
    // forward-only producer: restart only for a request earlier than the frames we already hold
    if (!this.stillShow || !this.stillCur || s < (this.stillPrev ?? this.stillCur).t) {
      this.stillShow = new TdeShow(this.n, this.seed)
      this.stillPrev = null
      this.stillCur = this.stillShow.next()
    }
    while (this.stillCur && this.stillCur.t < s) {
      const nxt = this.stillShow.next()
      if (!nxt) break
      this.stillPrev = this.stillCur
      this.stillCur = nxt
    }
    const cur = this.stillCur!
    const prev = this.stillPrev
    let frame: TdeFrame
    if (!prev || cur.t <= prev.t || s >= cur.t) frame = lerpFrame(cur, cur, 0, s)
    else {
      frame = lerpFrame(prev, cur, (s - prev.t) / (cur.t - prev.t), s)
      frame.phase = s >= cur.t ? cur.phase : prev.phase
    }
    this.stillCache.set(key, frame)
    return frame
  }

  dispose(): void {
    this.stop()
    this.stillShow = null
    this.stillPrev = null
    this.stillCur = null
    this.stillCache.clear()
  }

  private receive(frames: TdeFrame[]) {
    if (!this.started) return
    for (const f of frames) {
      this.queue.push(f)
      if (f.t >= SHOW_DURATION) this.complete = true
    }
    if (this.complete) {
      this.worker?.terminate() // nothing more is coming
      this.worker = null
    }
  }

  /** Switches to the main-thread producer, continuing from the show time already reached. */
  private useFallback() {
    this.worker?.terminate()
    this.worker = null
    if (!this.started || this.fallback || this.complete) return
    this.fallback = new TdeShow(this.n, this.seed)
    this.queue = [] // the fallback re-produces from the start; the clock waits until it has caught up
  }

  private pumpFallback() {
    const show = this.fallback
    if (!show || this.complete) return
    const t0 = performance.now()
    while (performance.now() - t0 < FALLBACK_SLICE_MS) {
      const last = this.queue[this.queue.length - 1]
      if (last && last.t >= this.clock + LEAD) break
      const f = show.tryNext(t0 + FALLBACK_SLICE_MS)
      if (f === PENDING) break // out of time: carry on in the next advance()
      if (!f) break
      // when catching up after a worker failure, discard frames the clock has already passed
      if (f.t < this.clock && this.queue.length > 0) this.queue.length = 0
      this.queue.push(f)
      if (f.t >= SHOW_DURATION) {
        this.complete = true
        this.fallback = null
        break
      }
    }
  }

  private copyOut(a: TdeFrame): TdeFrame {
    return (this.out = lerpFrame(a, a, 0, this.clock, this.out ?? undefined))
  }
}
