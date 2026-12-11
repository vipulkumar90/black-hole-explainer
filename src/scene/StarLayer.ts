/**
 * Draws a procedural, animated Sun-like star (granulated disc, sunspots, prominences, corona)
 * into whatever framebuffer is currently bound. It owns its own program, VAO and buffer, outputs
 * premultiplied alpha, and puts back the GL state it touched, so it can run mid-frame.
 */

import fragSrc from './star.frag.glsl?raw'
import { finishProgram, programsDone, startProgram, type PendingProgram } from './glCompile'

/** The quad reaches this many star radii from the centre (disc = 1, corona fades out by ~3.1). */
const QUAD_RADII = 3.2

const VERT = `#version 300 es
in vec2 aPos;               // unit quad corner, -1..1
uniform vec2 uRes;          // framebuffer size in pixels
uniform vec2 uCenter;       // star centre in pixels (origin bottom-left)
uniform float uRadiusPx;
uniform vec3 uStretch;      // cos and sin of the elongation axis (screen, y up) and the stretch factor F (1 = round)
out vec2 vOff;             // offset from the centre in star radii
void main() {
  vOff = aPos * ${QUAD_RADII.toFixed(1)};
  // Elongate: the quad (and so the disc, corona and prominences drawn in it) is F times longer along the axis and
  // F^-0.35 as wide across it (about the same area). The fragment shader still sees the round-star offset vOff.
  vec2 axis = uStretch.xy;
  vec2 local = vec2(vOff.x * uStretch.z, vOff.y * pow(uStretch.z, -0.35));
  vec2 px = uCenter + (axis * local.x + vec2(-axis.y, axis.x) * local.y) * uRadiusPx;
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
  /**
   * Optional soft circular hole, in framebuffer pixels (origin bottom-left, like cx/cy). The star is multiplied by
   * clamp((distance(pixel, (cx,cy)) - r) / soft + 0.5, 0, 1): fully hidden inside r - soft/2, fully visible beyond
   * r + soft/2, linear in between (soft is in px; use >= 1 for an anti-aliased edge). Absent: no masking.
   */
  mask?: { cx: number; cy: number; r: number; soft: number }
  /**
   * Optional tidal stretch: `angle` is the direction of the long axis on screen (radians, y up), `factor` (1..4) how many
   * times longer than round it becomes (it is squashed across by 1/sqrt(factor)). Absent or 1: a round star.
   */
  stretch?: { angle: number; factor: number }
}

export class StarLayer {
  /** False once the shader has failed to compile or link; draw() then does nothing. */
  ok = true
  /** True once the shader has compiled and the layer can draw. Call poll() each frame until it is. */
  ready = false
  private gl: WebGL2RenderingContext
  private program: WebGLProgram | null = null
  private pending: PendingProgram | null
  private vao: WebGLVertexArrayObject | null = null
  private buf: WebGLBuffer | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}

  /** Starts compiling in the background (see glCompile.ts); nothing blocks. */
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.pending = startProgram(gl, 'star', VERT, fragSrc, (p) => gl.bindAttribLocation(p, 0, 'aPos'))
    if (!this.pending) this.ok = false
  }

  /** Finishes set-up once the background compile is done. Returns true when the layer is ready to draw. */
  poll(): boolean {
    if (this.ready) return true
    if (!this.ok || !this.pending || !programsDone(this.gl, [this.pending])) return false
    const pending = this.pending
    this.pending = null
    this.ok = this.init(finishProgram(this.gl, pending, 'StarLayer'))
    this.ready = this.ok
    return this.ready
  }

  private init(prog: WebGLProgram | null): boolean {
    const gl = this.gl
    if (!prog) return false
    this.program = prog
    for (const n of ['uRes', 'uCenter', 'uRadiusPx', 'uTime', 'uIntensity', 'uMask', 'uMaskOn', 'uStretch'])
      this.u[n] = gl.getUniformLocation(prog, n)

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
    if (!this.ready || !this.program || !(p.radiusPx > 0) || !(p.width > 0) || !(p.height > 0)) return
    if (gl.isContextLost()) return // nothing has been touched yet, so there is nothing to restore

    // Remember the state we change (one read each per draw). Stencil, scissor and stencil func are never
    // touched here, so the caller's values (and an enabled stencil test) apply and stay exactly as found.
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
    gl.uniform1f(this.u.uMaskOn, p.mask ? 1 : 0)
    const st = p.stretch
    const F = st ? Math.min(4, Math.max(1, st.factor)) : 1
    gl.uniform3f(this.u.uStretch, st ? Math.cos(st.angle) : 1, st ? Math.sin(st.angle) : 0, F)
    if (p.mask) gl.uniform4f(this.u.uMask, p.mask.cx, p.mask.cy, p.mask.r, p.mask.soft)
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
    if (this.pending) {
      for (const sh of this.pending.shaders) gl.deleteShader(sh)
      gl.deleteProgram(this.pending.program)
      this.pending = null
    }
    if (this.program) gl.deleteProgram(this.program)
    if (this.vao) gl.deleteVertexArray(this.vao)
    if (this.buf) gl.deleteBuffer(this.buf)
    this.program = null
    this.vao = null
    this.buf = null
  }
}
