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
 * Reduced motion: advance() does nothing animated, it keeps returning the opening still; use stillAtAsync(seconds) for the
 * "Next step" stills (computed off the main thread; stillAt is the synchronous twin, kept for tests and fallbacks).
 * No show worker is started in that mode.
 *
 * Fallback (no Worker): the same producer runs on the main thread with HALF the particles (n/2), because the page also has
 * to render; it works in ~9 ms slices through a MessageChannel loop (so it uses idle time between frames, not a fixed duty
 * cycle) and the show clock waits when it falls behind. frame.n tells the consumer the count; it is constant within a run
 * except once if a worker crashes mid-show (the fallback then takes over at the current show time with n/2).
 */

import { PENDING, StillMaker, TdeShow, lerpFrame, type TdeFrame } from './tdeShow'
import type { FromWorker } from './tdeWorker'
import { SHOW_DURATION } from './schedule'

export type { TdePhase } from './phase'
export type { TdeFrame } from './tdeShow'
export { lerpFrame } from './tdeShow'

/** Show seconds of frames kept queued ahead of the clock (the worker uses its own LEAD of the same size). */
const LEAD = 2
/** Main-thread fallback: time per idle slice [ms], and the small slice advance() itself may spend when it has nothing to show. */
const FALLBACK_SLICE_MS = 9
const FALLBACK_URGENT_MS = 3

/** 9000 particles by default, 4500 on weak devices (4 or fewer cores, or a coarse pointer: phones and tablets). */
export function defaultParticleCount(): number {
  const few = typeof navigator !== 'undefined' && (navigator.hardwareConcurrency ?? 8) <= 4
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  return few || coarse ? 4500 : 9000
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
  private idle: MessageChannel | null = null // drives the fallback between frames
  private out: TdeFrame | null = null // the reused return value of advance()

  // stills (reduced motion / "Next step"): a synchronous producer (stillAt), an off-thread one (stillAtAsync), one cache
  private maker: StillMaker | null = null
  private stillWorker: Worker | null = null
  private stillId = 0
  private readonly stillPending = new Map<number, { key: number; resolve: (f: TdeFrame) => void; s: number }>()
  private readonly stillInFlight = new Map<number, Promise<TdeFrame>>()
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
        // ignore anything from a worker that is no longer the current one (stop()/restart/crash handling)
        w.onmessage = (e: MessageEvent<FromWorker>) => {
          if (this.worker === w && e.data.type === 'frames') this.receive(e.data.frames)
        }
        w.onerror = () => {
          if (this.worker === w) this.useFallback() // failed to load or crashed: carry on on the main thread
        }
        w.postMessage({ type: 'init', n: this.n, seed: this.seed })
        this.worker = w
        return
      } catch {
        // fall through to the main-thread producer
      }
    }
    this.fallback = new TdeShow(this.fallbackN(), this.seed)
  }

  /** Stops producing and forgets the running show (cached stills stay). */
  stop(): void {
    this.started = false
    const w = this.worker
    this.worker = null
    w?.postMessage({ type: 'stop' })
    w?.terminate()
    this.fallback = null
    this.closeIdle()
    this.queue = []
    this.complete = false
    this.clock = 0
    this.out = null
  }

  /**
   * Moves the show clock on by `realDtSeconds` (held back if the producer has not caught up) and returns the frame at
   * the new show time, or null until the first frame has arrived (or before start()). While the main-thread fallback is
   * catching up the previous frame is returned again (the clock holds).
   */
  advance(realDtSeconds: number): TdeFrame | null {
    if (this.reducedMotion) return this.started ? this.stillAt(0) : null
    if (!this.started) return null
    if (this.fallback) {
      // little left ahead of the clock (idle slices have not kept up): spend a little right now
      const last = this.queue[this.queue.length - 1]
      if (!last || last.t < this.clock + 0.5) this.pumpFallback(FALLBACK_URGENT_MS)
      this.wakeFallback()
    }
    if (this.queue.length === 0) return this.out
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
   * A deterministic frame at show time `showSeconds` (clamped to the show), computed SYNCHRONOUSLY on the calling thread
   * and cached: the same request gives the same object, a fresh controller with the same seed and n gives equal values.
   * This blocks (about 0.2 to 1.5 s at n = 9000 depending on how late the time is); the UI should use stillAtAsync.
   */
  stillAt(showSeconds: number): TdeFrame {
    const s = this.clampShow(showSeconds)
    const key = Math.round(s * 100)
    const hit = this.stillCache.get(key)
    if (hit) return hit
    this.maker ??= new StillMaker(this.n, this.seed)
    const frame = this.maker.at(s)
    this.stillCache.set(key, frame)
    return frame
  }

  /**
   * Same frame as stillAt(s) (equal values), but computed in a Web Worker so the page stays responsive; the arrays come
   * back transferred, not copied. Resolves immediately from the cache for a time asked before (and then stillAt(s) returns
   * the same object). Without Worker support it computes synchronously and resolves with that.
   */
  stillAtAsync(showSeconds: number): Promise<TdeFrame> {
    const s = this.clampShow(showSeconds)
    const key = Math.round(s * 100)
    const hit = this.stillCache.get(key)
    if (hit) return Promise.resolve(hit)
    const flying = this.stillInFlight.get(key)
    if (flying) return flying
    if (typeof Worker === 'undefined') return Promise.resolve(this.stillAt(s))
    let w = this.stillWorker
    if (!w) {
      try {
        w = new Worker(new URL('./tdeWorker.ts', import.meta.url), { type: 'module' })
      } catch {
        return Promise.resolve(this.stillAt(s))
      }
      const sw = w
      sw.onmessage = (e: MessageEvent<FromWorker>) => {
        if (this.stillWorker !== sw || e.data.type !== 'still') return
        const p = this.stillPending.get(e.data.id)
        if (!p) return
        this.stillPending.delete(e.data.id)
        this.stillCache.set(p.key, e.data.frame)
        p.resolve(e.data.frame)
      }
      sw.onerror = () => {
        if (this.stillWorker !== sw) return
        // the still worker is gone: answer everything that is waiting with the synchronous path
        this.stillWorker = null
        sw.terminate()
        const waiting = [...this.stillPending.values()]
        this.stillPending.clear()
        for (const p of waiting) p.resolve(this.stillAt(p.s))
      }
      this.stillWorker = sw
    }
    const id = ++this.stillId
    const p = new Promise<TdeFrame>((resolve) => {
      this.stillPending.set(id, { key, resolve, s })
    }).finally(() => this.stillInFlight.delete(key))
    this.stillInFlight.set(key, p)
    w.postMessage({ type: 'still', id, s, n: this.n, seed: this.seed })
    return p
  }

  dispose(): void {
    this.stop()
    this.maker = null
    this.stillWorker?.terminate()
    this.stillWorker = null
    this.stillPending.clear()
    this.stillInFlight.clear()
    this.stillCache.clear()
  }

  private clampShow(s: number): number {
    return Math.min(Math.max(Number.isFinite(s) ? s : 0, 0), SHOW_DURATION)
  }

  /** Particle count of the main-thread fallback: half (it shares the thread with rendering). */
  private fallbackN(): number {
    return Math.max(200, this.n >> 1)
  }

  private receive(frames: TdeFrame[]) {
    if (!this.started) return
    for (const f of frames) {
      this.queue.push(f)
      if (f.t >= SHOW_DURATION) this.complete = true
    }
    if (this.complete) {
      const w = this.worker
      this.worker = null // (cleared first so a late event from it is ignored)
      w?.terminate() // nothing more is coming
    }
  }

  /** Switches to the main-thread producer, which seeks to the show time already reached (the clock is not reset). */
  private useFallback() {
    const w = this.worker
    this.worker = null
    w?.terminate()
    if (!this.started || this.fallback || this.complete) return
    this.fallback = new TdeShow(this.fallbackN(), this.seed)
    this.queue = [] // pumpFallback discards frames before the clock, so it catches up to the current show time
  }

  /** Produces frames for up to `budgetMs` (until a lead of LEAD show seconds is queued). */
  private pumpFallback(budgetMs: number) {
    const show = this.fallback
    if (!show || this.complete) return
    const t0 = performance.now()
    while (performance.now() - t0 < budgetMs) {
      const last = this.queue[this.queue.length - 1]
      if (last && last.t >= this.clock + LEAD) break
      const f = show.tryNext(t0 + budgetMs)
      if (f === PENDING) break // out of time: carry on in the next slice
      if (!f) break
      // while seeking to the clock keep only the newest frame that is still behind it
      if (f.t < this.clock) this.queue.length = 0
      this.queue.push(f)
      if (f.t >= SHOW_DURATION) {
        this.complete = true
        this.fallback = null
        break
      }
    }
  }

  /** Makes sure an idle slice is scheduled while the fallback has work to do. */
  private wakeFallback() {
    if (!this.fallback || this.idle || typeof MessageChannel === 'undefined') return
    const ch = new MessageChannel()
    this.idle = ch
    ch.port1.onmessage = () => {
      if (this.idle !== ch) return
      this.pumpFallback(FALLBACK_SLICE_MS)
      const last = this.queue[this.queue.length - 1]
      if (this.fallback && !(last && last.t >= this.clock + LEAD))
        ch.port2.postMessage(0) // more to do: next macrotask
      else this.closeIdle() // lead reached (advance() wakes it again) or finished
    }
    ch.port2.postMessage(0)
  }

  private closeIdle() {
    const ch = this.idle
    this.idle = null
    if (ch) {
      ch.port1.onmessage = null
      ch.port1.close()
      ch.port2.close()
    }
  }

  private copyOut(a: TdeFrame): TdeFrame {
    return (this.out = lerpFrame(a, a, 0, this.clock, this.out ?? undefined))
  }
}
