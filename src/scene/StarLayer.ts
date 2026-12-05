/**
 * Draws a procedural, animated Sun-like star (granulated disc, sunspots, prominences, corona)
 * into whatever framebuffer is currently bound. It owns its own program, VAO and buffer, outputs
 * premultiplied alpha, and puts back the GL state it touched, so it can run mid-frame.
 */

import fragSrc from './star.frag.glsl?raw'

/** The quad reaches this many star radii from the centre (disc = 1, corona fades out by ~3.1). */
const QUAD_RADII = 3.2

const VERT = `#version 300 es
in vec2 aPos;               // unit quad corner, -1..1
uniform vec2 uRes;          // framebuffer size in pixels
uniform vec2 uCenter;       // star centre in pixels (origin bottom-left)
uniform float uRadiusPx;
out vec2 vOff;             // offset from the centre in star radii
void main() {
  vOff = aPos * ${QUAD_RADII.toFixed(1)};
  vec2 px = uCenter + vOff * uRadiusPx;
  gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
}`

export interface StarDrawParams {
  /** Seconds. A fixed value gives a fixed (deterministic) frame. */
  time: number
  /** Star centre in pixels of the bound framebuffer, origin bottom-left. */
  cx: number
  cy: number
  radiusPx: number
  /** Size of the bound framebuffer in pixels. */
  width: number
  height: number
  /** Brightness multiplier, 1 = default. */
  intensity: number
}

export class StarLayer {
  /** False if the shader failed to compile or link; draw() then does nothing. */
  readonly ok: boolean
  private gl: WebGL2RenderingContext
  private program: WebGLProgram | null = null
  private vao: WebGLVertexArrayObject | null = null
  private buf: WebGLBuffer | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.ok = this.init()
  }

  private compile(type: number, src: string): WebGLShader | null {
    const gl = this.gl
    const sh = gl.createShader(type)
    if (!sh) return null
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('StarLayer shader error:', gl.getShaderInfoLog(sh))
      gl.deleteShader(sh)
      return null
    }
    return sh
  }

  private init(): boolean {
    const gl = this.gl
    const vs = this.compile(gl.VERTEX_SHADER, VERT)
    const fs = this.compile(gl.FRAGMENT_SHADER, fragSrc)
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs)
      if (fs) gl.deleteShader(fs)
      return false
    }
    const prog = gl.createProgram()
    if (!prog) return false
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.bindAttribLocation(prog, 0, 'aPos')
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('StarLayer link error:', gl.getProgramInfoLog(prog))
      gl.deleteProgram(prog)
      return false
    }
    this.program = prog
    for (const n of ['uRes', 'uCenter', 'uRadiusPx', 'uTime', 'uIntensity']) this.u[n] = gl.getUniformLocation(prog, n)

    // Build the VAO + vertex buffer, then restore whatever was bound before.
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null
    this.vao = gl.createVertexArray()
    this.buf = gl.createBuffer()
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(prevVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf)
    return true
  }

  draw(p: StarDrawParams): void {
    const gl = this.gl
    if (!this.ok || !this.program || !(p.radiusPx > 0) || !(p.width > 0) || !(p.height > 0)) return
    if (gl.isContextLost()) return

    // Remember the state we change.
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const blendOn = gl.isEnabled(gl.BLEND)
    const srcRgb = gl.getParameter(gl.BLEND_SRC_RGB) as number
    const dstRgb = gl.getParameter(gl.BLEND_DST_RGB) as number
    const srcA = gl.getParameter(gl.BLEND_SRC_ALPHA) as number
    const dstA = gl.getParameter(gl.BLEND_DST_ALPHA) as number
    const depthOn = gl.isEnabled(gl.DEPTH_TEST)
    const cullOn = gl.isEnabled(gl.CULL_FACE)

    gl.useProgram(this.program)
    gl.uniform2f(this.u.uRes, p.width, p.height)
    gl.uniform2f(this.u.uCenter, p.cx, p.cy)
    gl.uniform1f(this.u.uRadiusPx, p.radiusPx)
    gl.uniform1f(this.u.uTime, p.time)
    gl.uniform1f(this.u.uIntensity, p.intensity)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA) // premultiplied alpha-over
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // Put everything back.
    gl.bindVertexArray(prevVao)
    gl.useProgram(prevProg)
    gl.blendFuncSeparate(srcRgb, dstRgb, srcA, dstA)
    if (!blendOn) gl.disable(gl.BLEND)
    if (depthOn) gl.enable(gl.DEPTH_TEST)
    if (cullOn) gl.enable(gl.CULL_FACE)
  }

  dispose(): void {
    const gl = this.gl
    if (this.program) gl.deleteProgram(this.program)
    if (this.vao) gl.deleteVertexArray(this.vao)
    if (this.buf) gl.deleteBuffer(this.buf)
    this.program = null
    this.vao = null
    this.buf = null
  }
}
