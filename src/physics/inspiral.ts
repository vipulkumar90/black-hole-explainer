/**
 * The gravitational-wave "chirp" of two black holes spiralling together, and a simple synthetic waveform of it.
 *
 * Inspiral (Newtonian / quadrupole order, Peters & Mathews 1963): with the chirp mass Mc = (m1 m2)^(3/5)/(m1+m2)^(1/5)
 * and τ the time left before the merger, the wave's frequency is
 *     f(τ) = (1/π) · (5 / (256 τ))^(3/8) · (G Mc / c³)^(-5/8).
 * It is accurate while the holes are far apart and fails in the last few milliseconds, so the model caps it at the
 * ringdown frequency. After the merger the new, single black hole "rings" at a fixed pitch that fades quickly.
 * Facts (Abbott et al. 2016, PRL 116, 061102; verified): GW150914 had source-frame masses 36 and 29 M☉, a signal that
 * sweeps from 35 to 250 Hz in about 0.2 s, and a detector-frame chirp mass of about 30 M☉.
 * The ringdown pitch (250 Hz) and its fade time (4 ms) are illustrative round numbers, and the amplitude follows the
 * simple f^(2/3) rule: this is a teaching picture, not a numerical-relativity waveform.
 */

import { SUN_TIME } from './constants'

/** Chirp mass of two masses (any unit). */
export function chirpMass(m1: number, m2: number): number {
  return Math.pow(m1 * m2, 0.6) / Math.pow(m1 + m2, 0.2)
}

/** GW150914's detector-frame chirp mass [M☉] (the paper's "about 30"). */
export const GW150914_CHIRP_MASS = 30
/** Ringdown pitch [Hz] and fade time [s]: illustrative (the real final black hole rang near 250 Hz). */
export const RING_FREQUENCY = 250
export const RING_DECAY = 0.004

/** Inspiral frequency [Hz] a time τ [s] before the merger, for chirp mass Mc [M☉]. Capped at the ringdown pitch. */
export function chirpFrequency(tau: number, chirpMassSolar = GW150914_CHIRP_MASS): number {
  if (!(tau > 0)) return RING_FREQUENCY
  const f = (1 / Math.PI) * Math.pow(5 / (256 * tau), 3 / 8) * Math.pow(chirpMassSolar * SUN_TIME, -5 / 8)
  return Math.min(f, RING_FREQUENCY)
}

/** Time before the merger [s] at which the inspiral frequency is f [Hz]: the inverse of chirpFrequency. */
export function timeToMerger(f: number, chirpMassSolar = GW150914_CHIRP_MASS): number {
  return (5 / 256) * Math.pow(Math.PI * f, -8 / 3) * Math.pow(chirpMassSolar * SUN_TIME, -5 / 3)
}

/** The signal starts this long before the merger [s] (the formula gives about 32 Hz here; the real signal was seen from 35 Hz, about 0.17 s out). */
export const LEAD_TIME = 0.22
/** ...and the ringdown is shown for this long after it [s]. */
export const TAIL_TIME = 0.04

export type Signal = {
  /** Samples of the (unitless) strain, scaled to peak at 1. */
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
  /** Index of the merger. */
  mergerIndex: number
  /** Instantaneous frequency at each sample [Hz] (after the pitch factor). */
  frequency: Float32Array
  /** The wave's phase [radians] at each sample (the orbit has turned by half of this). */
  phase: Float64Array
}

/**
 * Builds the waveform. `pitch` multiplies every frequency (1 = the real pitch; a higher value is easier to hear on a
 * phone speaker, which cannot play 35 Hz). The strain rises with f^(2/3) until the merger, then fades as a ringdown.
 */
export function buildSignal(sampleRate: number, pitch = 1, chirpMassSolar = GW150914_CHIRP_MASS): Signal {
  const n = Math.round((LEAD_TIME + TAIL_TIME) * sampleRate)
  const mergerIndex = Math.round(LEAD_TIME * sampleRate)
  const samples = new Float32Array(n)
  const frequency = new Float32Array(n)
  const phases = new Float64Array(n)
  let phase = 0
  let peak = 0
  for (let i = 0; i < n; i++) {
    const t = (i - mergerIndex) / sampleRate // negative before the merger
    const f = t < 0 ? chirpFrequency(-t, chirpMassSolar) : RING_FREQUENCY
    const amp = t < 0 ? Math.pow(f / RING_FREQUENCY, 2 / 3) : Math.exp(-t / RING_DECAY)
    phase += (2 * Math.PI * f * pitch) / sampleRate
    frequency[i] = f * pitch
    phases[i] = phase
    samples[i] = amp * Math.cos(phase)
    peak = Math.max(peak, Math.abs(samples[i]))
  }
  for (let i = 0; i < n; i++) samples[i] /= peak || 1
  return { samples, sampleRate, mergerIndex, frequency, phase: phases }
}
