/// <reference types="node" />
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadTde } from './loadTde'
import { encodeTde } from './tdeFile'

afterEach(() => vi.unstubAllGlobals())

describe('loading the star recording', () => {
  it('a failed download can be tried again; a good one is kept', async () => {
    const shape = { r: 1, a: 0, dir: 0, long: 1, wide: 1, high: 1, skew: 0 }
    const plain = encodeTde(
      { version: 1, n: 1, keys: 1, gap: 8, stars: [shape], eaten: [0] },
      new Uint16Array([300]),
      new Uint16Array(1),
      new Uint8Array([9]),
      new Uint8Array(1),
    )
    const get = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('gone', { status: 404 }))
      .mockResolvedValue(new Response(new Uint8Array(gzipSync(plain))))
    vi.stubGlobal('fetch', get)
    await expect(loadTde()).rejects.toThrow('offline')
    await expect(loadTde()).rejects.toThrow('404')
    expect((await loadTde()).polar[0]).toBe(300)
    await loadTde()
    expect(get).toHaveBeenCalledTimes(3)
  })
})
