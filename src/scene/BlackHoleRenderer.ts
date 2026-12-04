/**
 * Runs the black hole shader (blackhole.frag.glsl) with plain WebGL2, no 3D library.
 *
 * The whole picture is one fragment shader: we draw a single triangle that covers the screen,
 * and the GPU runs the shader once per pixel to trace that pixel's ray of light around the black hole.
 * This class owns the GL context, the animation loop, and the "quality governor" that lowers the
 * render resolution when frames get slow.
 */

import fragSrc from './blackhole.frag.glsl?raw'
import type { View } from './view'

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

type Options = { reducedMotion: boolean; coarsePointer: boolean }

/**
 * Full-screen WebGL2 ray-marcher. Renders below CSS resolution and adapts that scale to hold frame rate.
 * Pauses when hidden. In reduced-motion mode it draws a single still frame (re-drawn on resize only).
 */
export class BlackHoleRenderer {
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram
  private buf: WebGLBuffer | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}
  private raf = 0
  private running = false
  private start = performance.now()
  private view: View | null = null
  private cssW = 1
  private cssH = 1
  private scale: number
  private readonly maxScale: number
  private readonly steps: number
  private frameTimes: number[] = []
  private last = 0

  /** Returns null when WebGL2 is unavailable, so the caller can show the static fallback. */
  static create(canvas: HTMLCanvasElement, opts: Options): BlackHoleRenderer | null {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
    if (!gl) return null
    try {
      return new BlackHoleRenderer(canvas, gl, opts)
    } catch (e) {
      console.warn('[black hole] shader failed, using fallback', e)
      return null
    }
  }

  private canvas: HTMLCanvasElement
  private opts: Options

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: Options) {
    this.canvas = canvas
    this.opts = opts
    this.gl = gl
    const dpr = Math.min(devicePixelRatio || 1, 1.5)
    // Ray marching is per-pixel expensive: start below native resolution, more so on phones.
    this.maxScale = dpr * (opts.coarsePointer ? 0.6 : 0.85)
    this.scale = this.maxScale
    this.steps = opts.coarsePointer ? 180 : 300

    this.prog = this.link(VERT, fragSrc)
    gl.useProgram(this.prog)
    for (const n of ['uResolution', 'uCenter', 'uTanHalf', 'uTime', 'uDist', 'uElev', 'uSteps', 'uGrain', 'uPixelAngle'])
      this.u[n] = gl.getUniformLocation(this.prog, n)

    const buf = gl.createBuffer()
    this.buf = buf
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW) // one big triangle
    const loc = gl.getAttribLocation(this.prog, 'aPos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  }

  private link(vs: string, fs: string) {
    const gl = this.gl
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'compile failed')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link failed')
    return p
  }

  setView(view: View, cssW: number, cssH: number) {
    this.view = view
    this.cssW = cssW
    this.cssH = cssH
    this.resize()
    if (!this.running) this.draw(this.opts.reducedMotion ? 14 : (performance.now() - this.start) / 1000)
  }

  private resize() {
    const w = Math.max(1, Math.round(this.cssW * this.scale))
    const h = Math.max(1, Math.round(this.cssH * this.scale))
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
  }

  private draw(t: number) {
    const v = this.view
    if (!v) return
    const gl = this.gl
    const { width: w, height: h } = this.canvas
    gl.viewport(0, 0, w, h)
    const k = w / this.cssW
    gl.uniform2f(this.u.uResolution, w, h)
    gl.uniform2f(this.u.uCenter, v.cx * k, (this.cssH - v.cy) * k)
    gl.uniform1f(this.u.uTanHalf, v.tanHalf)
    gl.uniform1f(this.u.uTime, t)
    gl.uniform1f(this.u.uDist, v.dist)
    gl.uniform1f(this.u.uElev, v.elev)
    gl.uniform1i(this.u.uSteps, this.steps)
    gl.uniform1f(this.u.uPixelAngle, (2 * v.tanHalf) / h) // radians per render pixel: stars sized in pixels
    gl.uniform1f(this.u.uGrain, this.opts.reducedMotion ? 0.03 : 0.05)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    if (this.last) this.adapt(now - this.last)
    this.last = now
    this.draw((now - this.start) / 1000)
  }

  /** Simple quality governor: shrink render scale when frames are slow, grow back when there is headroom. */
  private adapt(dt: number) {
    this.frameTimes.push(dt)
    if (this.frameTimes.length < 24) return
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
    this.frameTimes = []
    const before = this.scale
    // Grow back while we're keeping up with the display. A 60 Hz screen never beats ~16.7 ms per frame,
    // so the "fast" threshold must sit above that, or quality never recovers after one slow patch.
    if (avg > 24) this.scale = Math.max(0.3, this.scale * 0.82)
    else if (avg < 18.5) this.scale = Math.min(this.maxScale, this.scale * 1.08)
    if (this.scale !== before) this.resize()
  }

  play() {
    if (this.opts.reducedMotion || this.running) return
    this.running = true
    this.last = 0
    this.raf = requestAnimationFrame(this.tick)
  }

  pause() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  dispose() {
    this.pause()
    // Don't force-lose the context: React StrictMode/HMR re-mount on the same <canvas>, and getContext()
    // would hand back the lost context, so the second mount would show the fallback.
    this.gl.deleteBuffer(this.buf)
    this.gl.deleteProgram(this.prog)
  }
}
