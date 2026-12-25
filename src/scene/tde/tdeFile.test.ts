/// <reference types="node" />
import fs from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ANGLE_STEPS, decodeTde, encodeTde, type TdeHeader } from './tdeFile'
import { simTimeAt, SHOW_SECONDS } from './starShow'

const shape = { r: 1, a: 0, dir: 0, long: 1, wide: 1, high: 1, skew: 0 }

describe('star recording file', () => {
  it('gives back exactly what was stored, also across the full-turn seam, far jumps and swallowed gas', () => {
    const n = 5
    const keys = 40
    const header: TdeHeader = {
      version: 1,
      n,
      keys,
      gap: 8,
      stars: Array(keys).fill(shape),
      eaten: Array(keys).fill(0),
    }
    const r = new Uint16Array(n * keys)
    const angle = new Uint16Array(n * keys)
    const size = new Uint8Array(n * keys)
    const heat = new Uint8Array(n * keys)
    for (let k = 0; k < keys; k++)
      for (let i = 0; i < n; i++) {
        const p = k * n + i
        const gone = i === 2 && k > 20
        r[p] = gone ? 0 : (i * 7919 + k * k * 23) % 32768
        angle[p] = (i * 3000 + k * 900 * (i + 1)) % ANGLE_STEPS
        size[p] = gone ? 0 : 1 + ((k * 37 + i) % 255)
        heat[p] = (k * 91 + i * 5) % 256
      }
    const d = decodeTde(encodeTde(header, r, angle, size, heat))
    expect(d.header).toEqual(header)
    expect([...d.polar].filter((_, i) => i % 2 === 0)).toEqual([...r])
    expect([...d.polar].filter((_, i) => i % 2 === 1).map((a) => a / 8)).toEqual([...angle])
    expect([...d.glow].filter((_, i) => i % 2 === 0)).toEqual([...size])
    expect([...d.glow].filter((_, i) => i % 2 === 1)).toEqual([...heat])
  })

  it('refuses something that is not a whole recording', () => {
    expect(() => decodeTde(new Uint8Array(0))).toThrow()
    expect(() => decodeTde(new TextEncoder().encode('<!doctype html><title>404</title>'))).toThrow()
    const header: TdeHeader = { version: 1, n: 1, keys: 2, gap: 8, stars: [shape, shape], eaten: [0, 0] }
    const whole = encodeTde(header, new Uint16Array(2), new Uint16Array(2), new Uint8Array(2), new Uint8Array(2))
    expect(() => decodeTde(whole.subarray(0, whole.length - 1))).toThrow('wrong size')
  })

  it('the shipped recording covers the show, and the hole ends up with most of the gas', () => {
    const file = fs.readFileSync(new URL('../../assets/tde.bin', import.meta.url))
    expect(file.length).toBeLessThan(5e6)
    const { header } = decodeTde(new Uint8Array(gunzipSync(file)))
    expect((header.keys - 1) * header.gap).toBeGreaterThanOrEqual(simTimeAt(SHOW_SECONDS))
    expect(header.stars).toHaveLength(header.keys)
    expect(header.eaten.every((v, i, a) => i === 0 || v >= a[i - 1])).toBe(true)
    expect(header.eaten[header.keys - 1]).toBeGreaterThan(0.6)
  })
})
