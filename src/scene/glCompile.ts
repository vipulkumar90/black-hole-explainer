/**
 * Non-blocking shader compile for the optional layers (the star disc and the gas sprites).
 *
 * Why: reading COMPILE_STATUS / LINK_STATUS right after linkProgram makes the page wait for the whole compile. On a
 * phone that is seconds with the main thread frozen, so no tap is handled ("Feed it a star" looked like it killed every
 * button). Browsers with KHR_parallel_shader_compile compile in the background and tell us when it is done, so we start
 * the compile, keep running, and read the result once COMPLETION_STATUS_KHR is true. Without the extension the result
 * is simply read when asked for (the old behaviour). BlackHoleRenderer does the same for the main shader.
 */

export type PendingProgram = {
  name: string
  program: WebGLProgram
  shaders: WebGLShader[]
}

/** Creates, compiles and links a program without reading any status. `bind` runs before linking (attribute locations). */
export function startProgram(
  gl: WebGL2RenderingContext,
  name: string,
  vsSrc: string,
  fsSrc: string,
  bind?: (program: WebGLProgram) => void,
): PendingProgram | null {
  const program = gl.createProgram()
  if (!program) return null
  const shaders: WebGLShader[] = []
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vsSrc],
    [gl.FRAGMENT_SHADER, fsSrc],
  ] as const) {
    const s = gl.createShader(type)
    if (!s) {
      for (const d of shaders) gl.deleteShader(d)
      gl.deleteProgram(program)
      return null
    }
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(program, s)
    shaders.push(s)
  }
  bind?.(program)
  gl.linkProgram(program)
  return { name, program, shaders }
}

/** True when every pending program has finished compiling (always true without the parallel-compile extension). */
export function programsDone(gl: WebGL2RenderingContext, pending: readonly (PendingProgram | null)[]): boolean {
  const ext = gl.getExtension('KHR_parallel_shader_compile')
  if (!ext) return true
  return pending.every((p) => !p || gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR))
}

/** Reads the result of a finished compile. Returns the linked program, or null (and logs why) if it failed. */
export function finishProgram(gl: WebGL2RenderingContext, p: PendingProgram, label: string): WebGLProgram | null {
  const ok = p.shaders.every((s) => gl.getShaderParameter(s, gl.COMPILE_STATUS)) && gl.getProgramParameter(p.program, gl.LINK_STATUS)
  if (!ok) {
    const log = p.shaders.map((s) => gl.getShaderInfoLog(s)).find(Boolean) ?? gl.getProgramInfoLog(p.program)
    console.error(`${label} ${p.name} shader error:`, log)
  }
  for (const s of p.shaders) gl.deleteShader(s) // a linked program keeps what it needs
  if (!ok) {
    gl.deleteProgram(p.program)
    return null
  }
  return p.program
}
