/**
 * Web Worker that runs the tidal-disruption sim (TdeShow) ahead of the render clock and posts key frames to the main
 * thread, transferring their Float32Array buffers (no copies). Protocol (see TdeController):
 *   main -> worker  { type: 'init', n, seed }   build the show
 *                   { type: 'clock', t }        the render clock is at show time t: keep frames ready up to t + LEAD
 *                   { type: 'stop' }            stop producing
 *                   { type: 'still', id, s, n, seed }  compute the frame at show time s (reduced-motion stills); a worker
 *                                               used for stills is a separate instance and never gets 'init'
 *   worker -> main  { type: 'frames', frames }  key frames in time order
 * The sim is cheap (about 0.6 s for the whole show at n = 2500), so it stays only LEAD seconds ahead, which bounds memory.
 */

import { StillMaker, TdeShow, type TdeFrame } from './tdeShow'

/** How many show seconds of frames to keep ready ahead of the render clock. */
export const LEAD = 2
/** Longest time the worker computes before it yields to look at new messages [ms]. */
const SLICE_MS = 10

type ToWorker =
  | { type: 'init'; n: number; seed: number }
  | { type: 'clock'; t: number }
  | { type: 'stop' }
  | { type: 'still'; id: number; s: number; n: number; seed: number }
export type FromWorker = { type: 'frames'; frames: TdeFrame[] } | { type: 'still'; id: number; frame: TdeFrame }

// The project's tsconfig has the DOM lib, not WebWorker, so describe the little of the worker scope we use.
const scope = self as unknown as {
  postMessage(message: FromWorker, options: { transfer: Transferable[] }): void
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null
}

let show: TdeShow | null = null
let clock = 0
let produced = -Infinity // show time of the last key frame posted
let stills: StillMaker | null = null
let timer: ReturnType<typeof setTimeout> | null = null

function pump() {
  timer = null
  if (!show) return
  const t0 = performance.now()
  const batch: TdeFrame[] = []
  while (produced < clock + LEAD && performance.now() - t0 < SLICE_MS) {
    const f = show.next()
    if (!f) {
      show = null // the 'done' frame was the last one
      break
    }
    batch.push(f)
    produced = f.t
  }
  if (batch.length) {
    const transfer: Transferable[] = []
    for (const f of batch) transfer.push(f.pos.buffer, f.heat.buffer, f.settled.buffer)
    scope.postMessage({ type: 'frames', frames: batch }, { transfer })
  }
  // more to do right now (slice used up before the lead was reached): continue after letting messages through
  if (show && produced < clock + LEAD) timer = setTimeout(pump, 0)
}

scope.onmessage = (e) => {
  const m = e.data
  if (m.type === 'still') {
    if (!stills || stills.n !== m.n || stills.seed !== m.seed) stills = new StillMaker(m.n, m.seed)
    const frame = stills.at(m.s) // a fresh object, so its buffers can be transferred
    scope.postMessage(
      { type: 'still', id: m.id, frame },
      { transfer: [frame.pos.buffer, frame.heat.buffer, frame.settled.buffer] },
    )
    return
  }
  if (m.type === 'init') {
    show = new TdeShow(m.n, m.seed)
    clock = 0
    produced = -Infinity
  } else if (m.type === 'clock') {
    clock = m.t
  } else if (m.type === 'stop') {
    show = null
    if (timer !== null) clearTimeout(timer)
    timer = null
    return
  }
  if (show && timer === null) timer = setTimeout(pump, 0)
}
