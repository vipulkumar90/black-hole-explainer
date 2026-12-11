import { describe, expect, it } from 'vitest'
import { finishProgram, programsDone, startProgram } from './glCompile'

/** A tiny fake GL: compile/link results are set per test, COMPLETION_STATUS_KHR is a switch. */
function fakeGl(opts: { ext: boolean; complete: boolean; ok: boolean }) {
  const calls: string[] = []
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => calls.push('compile'),
    attachShader: () => {},
    linkProgram: () => calls.push('link'),
    deleteShader: () => calls.push('deleteShader'),
    deleteProgram: () => calls.push('deleteProgram'),
    getShaderInfoLog: () => 'bad shader',
    getProgramInfoLog: () => 'bad link',
    getExtension: () => (opts.ext ? { COMPLETION_STATUS_KHR: 99 } : null),
    getProgramParameter: (_p: unknown, k: number) => (k === 99 ? opts.complete : opts.ok),
    getShaderParameter: () => opts.ok,
  }
  return { gl: gl as unknown as WebGL2RenderingContext, calls }
}

describe('glCompile', () => {
  it('starting a program never reads a status (nothing blocks)', () => {
    const { gl, calls } = fakeGl({ ext: true, complete: false, ok: true })
    expect(startProgram(gl, 'x', 'v', 'f')).not.toBeNull()
    expect(calls).toEqual(['compile', 'compile', 'link'])
  })

  it('waits for the background compile when the extension exists, and never waits without it', () => {
    const a = fakeGl({ ext: true, complete: false, ok: true })
    const pa = startProgram(a.gl, 'x', 'v', 'f')
    expect(programsDone(a.gl, [pa])).toBe(false)
    const b = fakeGl({ ext: true, complete: true, ok: true })
    expect(programsDone(b.gl, [startProgram(b.gl, 'x', 'v', 'f')])).toBe(true)
    const c = fakeGl({ ext: false, complete: false, ok: true })
    expect(programsDone(c.gl, [startProgram(c.gl, 'x', 'v', 'f')])).toBe(true)
    expect(programsDone(c.gl, [null])).toBe(true) // a missing optional program does not hold things up
  })

  it('finish returns the program, or null and cleans up when the compile failed', () => {
    const good = fakeGl({ ext: false, complete: true, ok: true })
    const pg = startProgram(good.gl, 'x', 'v', 'f')!
    expect(finishProgram(good.gl, pg, 'T')).toBe(pg.program)
    expect(good.calls.filter((c) => c === 'deleteProgram')).toHaveLength(0)

    const bad = fakeGl({ ext: false, complete: true, ok: false })
    const pb = startProgram(bad.gl, 'x', 'v', 'f')!
    const quiet = console.error
    console.error = () => {}
    expect(finishProgram(bad.gl, pb, 'T')).toBeNull()
    console.error = quiet
    expect(bad.calls).toContain('deleteProgram')
  })
})
