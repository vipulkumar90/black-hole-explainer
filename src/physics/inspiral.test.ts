/**
 * Tests for the chirp: the formula against GW150914's published numbers (35 Hz at the start, 250 Hz at the end, about
 * 0.2 s between them, chirp mass about 30 from masses 36 and 29), its inverse, and the synthetic waveform.
 */

import { describe, expect, it } from 'vitest'
import {
  GW150914_CHIRP_MASS,
  LEAD_TIME,
  RING_FREQUENCY,
  buildSignal,
  chirpFrequency,
  chirpMass,
  timeToMerger,
} from './inspiral'

describe('chirpMass', () => {
  it('for two equal masses m it is m / 2^(1/5)', () => {
    expect(chirpMass(10, 10)).toBeCloseTo(10 / Math.pow(2, 0.2), 12)
  })
  it('GW150914 source masses 36 and 29 give about 28 (the detector-frame value 30 is that times 1+z, z = 0.09)', () => {
    expect(chirpMass(36, 29)).toBeCloseTo(28.1, 0)
    expect(Math.abs(chirpMass(36, 29) * 1.09 - GW150914_CHIRP_MASS)).toBeLessThan(1) // the paper's 'about 30' is rounded
  })
})

describe('chirpFrequency', () => {
  it('about 33 to 35 Hz at 0.2 s before the merger (the paper: the signal enters at 35 Hz)', () => {
    const f = chirpFrequency(0.2)
    expect(f).toBeGreaterThan(31)
    expect(f).toBeLessThan(37)
  })
  it('rises as the merger nears and never passes the ringdown pitch', () => {
    expect(chirpFrequency(0.1)).toBeGreaterThan(chirpFrequency(0.2))
    expect(chirpFrequency(0.01)).toBeGreaterThan(chirpFrequency(0.1))
    expect(chirpFrequency(1e-6)).toBe(RING_FREQUENCY)
    expect(chirpFrequency(0)).toBe(RING_FREQUENCY)
  })
  it('reaches 250 Hz in the last millisecond or so (the signal is 0.2 s long, but the end is very fast)', () => {
    expect(timeToMerger(250)).toBeLessThan(0.002)
    expect(timeToMerger(250)).toBeGreaterThan(0.0005)
  })
  it('timeToMerger is the inverse', () => expect(chirpFrequency(timeToMerger(100))).toBeCloseTo(100, 6))
})

describe('buildSignal', () => {
  const rate = 8000
  const sig = buildSignal(rate)
  it('has the right length and a merger in the right place', () => {
    expect(sig.samples.length).toBe(Math.round(0.26 * rate))
    expect(sig.mergerIndex).toBe(Math.round(LEAD_TIME * rate))
  })
  it('peaks at exactly 1 and every sample is finite', () => {
    expect(Math.max(...Array.from(sig.samples, Math.abs))).toBeCloseTo(1, 6)
    expect(Array.from(sig.samples).every(Number.isFinite)).toBe(true)
  })
  it('oscillates faster near the merger than at the start (count zero crossings)', () => {
    const crossings = (a: number, b: number) => {
      let c = 0
      for (let i = a + 1; i < b; i++) if (sig.samples[i - 1] < 0 !== sig.samples[i] < 0) c++
      return c
    }
    const early = crossings(0, Math.round(0.05 * rate))
    const late = crossings(Math.round(0.17 * rate), Math.round(0.22 * rate))
    expect(late).toBeGreaterThan(early * 2)
  })
  it('fades away after the merger', () => {
    const end = Math.max(...Array.from(sig.samples.slice(-40), Math.abs))
    expect(end).toBeLessThan(0.05)
  })
  it('the phase grows steadily and matches the frequency (about 2π f per second)', () => {
    const i = Math.round(0.1 * rate)
    const dphi = (sig.phase[i + 1] - sig.phase[i]) * rate
    expect(dphi / (2 * Math.PI)).toBeCloseTo(sig.frequency[i], 0)
  })
  it('the pitch factor scales the frequencies', () => {
    const higher = buildSignal(rate, 4)
    expect(higher.frequency[0]).toBeCloseTo(sig.frequency[0] * 4, 3)
  })
})
