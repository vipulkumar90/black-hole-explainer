/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadSky, STARS_H, STARS_W } from './loadSky'

const stars = gunzipSync(readFileSync('src/assets/stars.bin'))

/** The star catalogue as the shader reads it: galactic longitude and latitude [deg] and magnitude. */
function catalogue() {
  const all: { l: number; b: number; mag: number }[] = []
  for (let i = 0; i < stars.length; i += 4) {
    if (!stars[i + 2]) continue
    const col = (i / 4) % STARS_W
    const row = Math.floor(i / 4 / STARS_W)
    const face = Math.floor(row / 64)
    const axis = face >> 1
    const v = [0, 0, 0]
    v[axis] = face & 1 ? -1 : 1
    v[(axis + 1) % 3] = ((col >> 1) + stars[i] / 255) / 32 - 1
    v[(axis + 2) % 3] = ((row % 64) + stars[i + 1] / 255) / 32 - 1
    const deg = 180 / Math.PI
    all.push({
      l: (Math.atan2(v[1], v[0]) * deg + 360) % 360,
      b: Math.atan2(v[2], Math.hypot(v[0], v[1])) * deg,
      mag: (1 - stars[i + 2] / 255) * 9.5 - 1.5,
    })
  }
  return all.sort((a, b) => a.mag - b.mag)
}

describe('the real sky', () => {
  it('has the brightest stars at their catalogue places', () => {
    expect(stars.length).toBe(STARS_W * STARS_H * 4)
    const [sirius, canopus] = catalogue()
    expect(sirius.l).toBeCloseTo(227.2, 0)
    expect(sirius.b).toBeCloseTo(-8.9, 0)
    expect(sirius.mag).toBeCloseTo(-1.44, 1)
    expect(canopus.l).toBeCloseTo(261.2, 0)
    expect(canopus.b).toBeCloseTo(-25.3, 0)
  })

  it('is turned, never mirrored', () => {
    const src = readFileSync('src/scene/blackhole.frag.glsl', 'utf8')
    const m = /GALAXY = mat3\(([^)]*)\)/.exec(src)![1].split(',').map(Number)
    const [a, b, c] = [m.slice(0, 3), m.slice(3, 6), m.slice(6)]
    const dot = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    expect(dot(a, a)).toBeCloseTo(1, 4)
    expect(dot(a, b)).toBeCloseTo(0, 4)
    expect(dot(cross, c)).toBeCloseTo(1, 4) // -1 would be a mirror image
  })
})

describe('loading the sky', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a failed download can be tried again; a good one is kept', async () => {
    const get = vi.fn().mockRejectedValue(new TypeError('offline'))
    vi.stubGlobal('fetch', get)
    vi.stubGlobal('createImageBitmap', () => Promise.resolve('photo'))
    await expect(loadSky(true)).rejects.toThrow('offline')
    get.mockImplementation(() => Promise.resolve(new Response(new Uint8Array(stars))))
    expect((await loadSky(true)).stars.length).toBe(stars.length)
    const calls = get.mock.calls.length
    await loadSky(true)
    expect(get).toHaveBeenCalledTimes(calls)
  })
})
