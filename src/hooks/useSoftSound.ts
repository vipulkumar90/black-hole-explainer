/**
 * An optional, quiet hum for the sandbox. Space itself is silent: this is an artistic sonification, and the page says so.
 *  - Two slightly detuned low sine waves ("beating" slowly) through a low-pass filter.
 *  - Moving the camera raises the pitch (55 → about 110 Hz) and the volume, then it settles back when you stop.
 *  - The sound pans left or right with the camera's azimuth, like the side of the disk coming toward you.
 * Off unless `enabled`. Browsers only allow sound after a user gesture, so if it was turned on in an earlier visit the
 * hum starts at the first touch or key press. It is suspended whenever the tab is hidden, faded in and out (no clicks),
 * and the audio context is closed when it is turned off or the page is left.
 */

import { useEffect, useRef } from 'react'
import type { Orbit } from '../scene/camera'

/** Storage key for the on/off choice (prefixed `bhx-`: every GitHub Pages site shares one storage). */
const KEY = 'bhx-hum'

export const readHum = (): boolean => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false // storage blocked (private mode): just off
  }
}

export const saveHum = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
}

const BASE_HZ = 55
const MAX_GAIN = 0.1 // keep it soft: the loudest it gets

type Rig = {
  ctx: AudioContext
  osc: OscillatorNode[]
  gain: GainNode
  pan: StereoPannerNode
  raf: number
}

export function useSoftSound(orbit: Orbit, enabled: boolean, depth = 0) {
  const deep = useRef(depth) // 0..1, how far down the "Fall in" dive is: it raises the hum like camera movement does
  useEffect(() => {
    deep.current = depth
  }, [depth])
  const rig = useRef<Rig | null>(null)
  const speed = useRef(0) // 0..1, how much the camera is moving (decays when it stops)
  const last = useRef<{ orbit: Orbit; t: number } | null>(null) // set by the first orbit effect run
  const az = useRef(orbit.az)

  // Camera speed from orbit changes.
  useEffect(() => {
    const now = performance.now()
    const prev = last.current
    const dt = prev ? (now - prev.t) / 1000 : 0
    const o = prev?.orbit ?? orbit
    if (dt > 0.001) {
      const inst = Math.hypot(orbit.az - o.az, orbit.el - o.el, (orbit.dist - o.dist) / 12) / dt
      speed.current = Math.max(speed.current, Math.min(1, inst / 3))
    }
    last.current = { orbit, t: now }
    az.current = orbit.az
  }, [orbit])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let cleanup = () => {}

    const start = () => {
      if (cancelled || rig.current) return
      try {
        const ctx = new AudioContext()
        if (ctx.state === 'suspended') void ctx.resume() // created inside a gesture, but make sure it is running
        const gain = ctx.createGain()
        gain.gain.value = 0
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = 320
        const pan = ctx.createStereoPanner()
        const osc = [BASE_HZ, BASE_HZ * 1.006].map((f) => {
          const o = ctx.createOscillator()
          o.type = 'sine'
          o.frequency.value = f
          o.connect(filter)
          o.start()
          return o
        })
        filter.connect(gain).connect(pan).connect(ctx.destination)
        const r: Rig = { ctx, osc, gain, pan, raf: 0 }
        rig.current = r
        const loop = () => {
          const t = ctx.currentTime
          speed.current *= 0.94 // settle when the camera stops
          const s = Math.max(speed.current, deep.current)
          osc[0].frequency.setTargetAtTime(BASE_HZ * (1 + s), t, 0.08)
          osc[1].frequency.setTargetAtTime(BASE_HZ * 1.006 * (1 + s), t, 0.08)
          gain.gain.setTargetAtTime(0.02 + (MAX_GAIN - 0.02) * s, t, 0.12)
          pan.pan.setTargetAtTime(Math.sin(az.current) * 0.7, t, 0.1)
          r.raf = requestAnimationFrame(loop)
        }
        loop()
        const onVis = () => (document.visibilityState === 'hidden' ? void ctx.suspend() : void ctx.resume())
        document.addEventListener('visibilitychange', onVis)
        cleanup = () => {
          document.removeEventListener('visibilitychange', onVis)
          cancelAnimationFrame(r.raf)
          const t = ctx.currentTime
          gain.gain.cancelScheduledValues(t)
          gain.gain.setTargetAtTime(0, t, 0.03) // fade out first, then close
          setTimeout(() => {
            osc.forEach((o) => o.stop())
            void ctx.close()
          }, 250)
          rig.current = null
        }
      } catch {
        /* no audio available: stay silent */
      }
    }

    // Sound is only allowed after a user gesture: start now if the page has certainly had one, otherwise at the first one.
    // (pointerup, click and keydown count as activation in browsers; pointerdown does not on touch screens.)
    if (navigator.userActivation?.hasBeenActive === true) start()
    else {
      const once = () => start()
      const events = ['pointerup', 'click', 'keydown'] as const
      for (const e of events) window.addEventListener(e, once, { once: true })
      cleanup = () => {
        for (const e of events) window.removeEventListener(e, once)
      }
    }
    return () => {
      cancelled = true
      cleanup()
    }
  }, [enabled])
}
