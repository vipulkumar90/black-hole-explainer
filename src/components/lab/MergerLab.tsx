/**
 * Two black holes merge: hear and see the real kind of signal LIGO measured (GW150914).
 *  - Play makes the sound (off until you press it, never automatic) and draws the waveform and a simplified picture of
 *    the two black holes spiralling in, merging and ringing, all from the same signal (physics/inspiral.ts).
 *  - The scrubber moves through the 0.26 s signal; "Slow motion" plays the picture 12 times slower (no sound).
 *  - "Higher pitch" multiplies every frequency by 4 so a phone speaker can play it (35 Hz is too low for one). It is
 *    on by default and the real range is always shown.
 *  - Reduced motion: Play makes the sound but the picture does not animate; use the scrubber.
 * The picture is a teaching sketch, not a simulation, and is labelled so on the page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDevicePixelRatio } from '../../hooks/useDevicePixelRatio'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { LEAD_TIME, TAIL_TIME, buildSignal } from '../../physics/inspiral'
import { drawMerger, stageAt, type Stage } from './mergerLabDraw'
import './MergerLab.css'

const TOTAL = LEAD_TIME + TAIL_TIME // seconds of signal
const SLOW = 12 // slow motion factor
const PITCH = 4 // "higher pitch" factor
const PICTURE_RATE = 4000 // samples per second for the picture (sound is built at the audio context's own rate)

export function MergerLab() {
  const { t, i18n } = useTranslation()
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const dpr = useDevicePixelRatio()
  const canvas = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const audio = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode | null; gain: GainNode | null } | null>(null)
  const raf = useRef(0)
  const [time, setTime] = useState(0) // seconds into the signal
  const [playing, setPlaying] = useState(false)
  const [slow, setSlow] = useState(false)
  const [high, setHigh] = useState(true)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const picture = useMemo(() => buildSignal(PICTURE_RATE, 1), [])
  const num = useMemo(
    () => new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 0 }),
    [i18n.resolvedLanguage],
  )

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const index = Math.max(0, Math.min(picture.samples.length - 1, Math.round(time * PICTURE_RATE)))
  const stage: Stage = stageAt(time - LEAD_TIME)
  const freq = picture.frequency[index]

  useEffect(() => {
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx || !size.w) return
    const scale = Math.min(dpr, 2)
    if (cv.width !== Math.round(size.w * scale) || cv.height !== Math.round(size.h * scale)) {
      cv.width = Math.round(size.w * scale)
      cv.height = Math.round(size.h * scale)
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    drawMerger(ctx, size.w, size.h, picture, index)
  }, [size, dpr, picture, index])

  const stopSound = useCallback(() => {
    const a = audio.current
    if (!a?.src || !a.gain) return
    const now = a.ctx.currentTime
    a.gain.gain.cancelScheduledValues(now)
    a.gain.gain.setValueAtTime(a.gain.gain.value, now)
    a.gain.gain.linearRampToValueAtTime(0, now + 0.03) // fade out: no click
    a.src.stop(now + 0.04)
    a.src = null
  }, [])

  // The pending frame or (under reduced motion) end-of-play timer: cancel whichever it is.
  const cancelTimer = () => {
    cancelAnimationFrame(raf.current)
    clearTimeout(raf.current)
  }

  const stop = useCallback(() => {
    cancelTimer()
    stopSound()
    setPlaying(false)
  }, [stopSound])

  const play = useCallback(
    async (from: number) => {
      cancelTimer()
      stopSound()
      setPlaying(true) // before the first await, so a quick second press reads "Stop" and does not start a second sound
      const withSound = !slow
      if (withSound) {
        try {
          audio.current ??= { ctx: new AudioContext(), src: null, gain: null }
          const a = audio.current
          if (a.ctx.state === 'suspended') await a.ctx.resume()
          const sig = buildSignal(a.ctx.sampleRate, high ? PITCH : 1)
          const buf = a.ctx.createBuffer(1, sig.samples.length, sig.sampleRate)
          buf.copyToChannel(sig.samples, 0)
          const src = a.ctx.createBufferSource()
          const gain = a.ctx.createGain()
          const now = a.ctx.currentTime
          gain.gain.setValueAtTime(0, now)
          gain.gain.linearRampToValueAtTime(0.35, now + 0.02) // fade in: no click
          src.buffer = buf
          src.connect(gain).connect(a.ctx.destination)
          stopSound() // a press that raced this one may have started a source meanwhile: never keep two
          src.start(now, from)
          a.src = src
          a.gain = gain
        } catch {
          /* no audio available: the picture still plays */
        }
      }
      const speed = slow ? 1 / SLOW : 1
      const started = performance.now()
      if (reduced) {
        // No animation: the picture jumps to the end when the sound is over.
        raf.current = window.setTimeout(
          () => (setTime(TOTAL), setPlaying(false)),
          ((TOTAL - from) / speed) * 1000,
        ) as unknown as number
        return
      }
      const step = (now: number) => {
        // (a frame's timestamp can be a hair earlier than `started`, so never go below the starting point)
        const tt = from + (Math.max(0, now - started) / 1000) * speed
        if (tt >= TOTAL) {
          setTime(TOTAL)
          setPlaying(false)
          return
        }
        setTime(tt)
        raf.current = requestAnimationFrame(step)
      }
      raf.current = requestAnimationFrame(step)
    },
    [slow, high, reduced, stopSound],
  )

  // Stop everything when the tab is hidden or the page is left.
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && stop()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      cancelAnimationFrame(raf.current)
      clearTimeout(raf.current)
      stopSound()
      void audio.current?.ctx.close()
      audio.current = null
    }
  }, [stop, stopSound])

  const atEnd = time >= TOTAL
  return (
    <div className="mergerlab">
      <div ref={wrap} className="mergerlab__stage">
        <canvas ref={canvas} className="mergerlab__canvas" aria-hidden="true" />
      </div>
      <p className="mergerlab__caption" aria-live="polite">
        {t(`lab.merger.stage.${stage}`)}
      </p>
      {/* not a live region: it changes every frame while playing */}
      <p className="mergerlab__pitch tabular">
        {t('lab.merger.pitch', { f: num.format(freq) })}
        {high && ` ${t('lab.merger.pitchHeard', { f: num.format(freq * PITCH) })}`}
      </p>

      <div className="mergerlab__controls">
        <button type="button" className="btn" onClick={() => (playing ? stop() : play(atEnd ? 0 : time))}>
          {playing ? t('lab.merger.stop') : atEnd ? t('lab.merger.replay') : t('lab.merger.play')}
        </button>
        <label className="mergerlab__check">
          <input type="checkbox" checked={high} onChange={(e) => setHigh(e.target.checked)} />
          {t('lab.merger.high', { n: PITCH })}
        </label>
        <label className="mergerlab__check">
          <input type="checkbox" checked={slow} onChange={(e) => setSlow(e.target.checked)} />
          {t('lab.merger.slow', { n: SLOW })}
        </label>
      </div>

      <div className="control">
        <div className="control__head">
          <label htmlFor="merger-time">{t('lab.merger.scrub')}</label>
          <output htmlFor="merger-time" className="tabular" role="none">
            {t('lab.merger.ms', { n: num.format((time - LEAD_TIME) * 1000) })}
          </output>
        </div>
        <input
          id="merger-time"
          type="range"
          min={0}
          max={Math.round(TOTAL * 1000)}
          step={1}
          value={Math.round(time * 1000)}
          onChange={(e) => {
            if (playing) stop()
            setTime(Number(e.target.value) / 1000)
          }}
          style={{ '--fill': `${(time / TOTAL) * 100}%` } as React.CSSProperties}
          aria-valuetext={t('lab.merger.ms', { n: num.format((time - LEAD_TIME) * 1000) })}
        />
      </div>
    </div>
  )
}
