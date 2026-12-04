/**
 * Post-processing for the black hole picture, in plain WebGL2.
 *
 * The ray-marched scene is drawn into an off-screen texture instead of straight to the canvas. Then:
 *  1. optional supersampling: the scene shader is blended into the texture with a weight (see beginScene), each frame
 *     shifted by a sub-pixel jitter, so edges get anti-aliased over several frames;
 *  2. bloom: bright parts are picked out at quarter resolution, blurred (separable, two widths) and added back;
 *  3. final pass at the canvas (native) resolution: bilinear upscale of the scene, a contrast-adaptive sharpen
 *     (like AMD's CAS: sharpens soft edges, leaves already-crisp or noisy areas alone), and the bloom added.
 *
 * The scene may be rendered into only the lower-left part of the texture (a lower render scale); `uvMax` tells the
 * later passes which part holds the picture.
 */

import { bloomKernel } from './quality'

const VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`

/** Bright-pass and downsample: four bilinear taps cover a 4x4 block; only the part above the threshold is kept. */
const EXTRACT = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uUvMax;  // part of the texture that holds the picture
uniform vec2 uTexel;  // one source texel
uniform float uThreshold;
in vec2 vUv;
out vec4 o;
vec3 tap(vec2 d) {
  vec3 c = texture(uTex, clamp(vUv * uUvMax + d * uTexel, vec2(0.0), uUvMax)).rgb;
  float b = max(c.r, max(c.g, c.b));
  return c * smoothstep(uThreshold, uThreshold + 0.25, b);
}
void main() {
  o = vec4(0.25 * (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))), 1.0);
}`

/** One direction of the blur. The tap offsets and weights come from bloomKernel() so tests cover the same numbers. */
function blurSource(): string {
  const { offsets, weights } = bloomKernel()
  const f = (n: number) => n.toFixed(8)
  let body = `c += texture(uTex, vUv).rgb * ${f(weights[0])};\n`
  for (let i = 1; i < offsets.length; i++) {
    body += `  c += (texture(uTex, vUv + uDir * ${f(offsets[i])}).rgb + texture(uTex, vUv - uDir * ${f(offsets[i])}).rgb) * ${f(weights[i])};\n`
  }
  return `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDir; // one texel step along the blur direction (uv units), times the width multiplier
in vec2 vUv;
out vec4 o;
void main() {
  vec3 c = vec3(0.0);
  ${body}
  o = vec4(c, 1.0);
}`
}

/** Final pass: upscale, contrast-adaptive sharpen, add bloom. */
const COMPOSE = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uUvMax;
uniform vec2 uLo;      // keeps taps inside the picture (half a texel in)
uniform vec2 uHi;
uniform vec2 uStep;    // one output pixel, in scene-texture uv
uniform float uSharp;  // 0 = off
uniform float uStrength;
in vec2 vUv;
out vec4 o;
vec3 fetch(vec2 uv) { return texture(uScene, clamp(uv, uLo, uHi)).rgb; }
void main() {
  vec2 uv = vUv * uUvMax;
  vec3 e = fetch(uv);
  vec3 c = e;
  if (uSharp > 0.0) {
    vec3 b = fetch(uv + vec2(0.0, uStep.y));
    vec3 d = fetch(uv - vec2(uStep.x, 0.0));
    vec3 f = fetch(uv + vec2(uStep.x, 0.0));
    vec3 h = fetch(uv - vec2(0.0, uStep.y));
    vec3 mn = min(min(min(d, e), min(f, b)), h);
    vec3 mx = max(max(max(d, e), max(f, b)), h);
    // Headroom to black and white decides how hard each channel may be sharpened (so nothing clips or rings).
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
    vec3 w = amp * (-1.0 / mix(8.0, 5.0, uSharp));
    c = clamp((w * (b + d + f + h) + e) / (1.0 + 4.0 * w), 0.0, 1.0);
  }
  if (uStrength > 0.0) c += texture(uBloom, vUv).rgb * uStrength;
  o = vec4(c, 1.0);
}`

type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }

function makeTarget(gl: WebGL2RenderingContext, w: number, h: number) {
  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const fbo = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  return { tex, fbo, w, h }
}
type Target = ReturnType<typeof makeTarget>

export type PresentOptions = {
  /** Size the scene was drawn at (inside the scene texture). */
  renderW: number
  renderH: number
  /** Canvas (output) size. */
  outW: number
  outH: number
  /** Bloom strength and brightness threshold; strength 0 skips the bloom passes. */
  bloom: number
  threshold: number
  /** Sharpen amount 0..1 (0 = off). */
  sharpen: number
}

export class PostFX {
  private gl: WebGL2RenderingContext
  private vao: WebGLVertexArrayObject
  private buf: WebGLBuffer
  private extract: Prog
  private blur: Prog
  private compose: Prog
  private scene: Target | null = null
  private bloomA: Target | null = null
  private bloomB: Target | null = null

  /** Throws if a post shader fails to build; the caller then keeps drawing straight to the canvas. */
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.extract = this.build(EXTRACT, ['uTex', 'uUvMax', 'uTexel', 'uThreshold'])
    this.blur = this.build(blurSource(), ['uTex', 'uDir'])
    this.compose = this.build(COMPOSE, ['uScene', 'uBloom', 'uUvMax', 'uLo', 'uHi', 'uStep', 'uSharp', 'uStrength'])
    // Its own vertex array, so the scene program's attribute setup (on the default one) is left alone.
    this.vao = gl.createVertexArray()!
    this.buf = gl.createBuffer()!
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
  }

  private build(frag: string, names: string[]): Prog {
    const gl = this.gl
    const p = gl.createProgram()!
    const fail = (msg: string | null, fallback: string): never => {
      gl.deleteProgram(p) // do not leak the half-built program when a broken driver rejects a shader
      throw new Error(msg || fallback)
    }
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, frag],
    ] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s)
        gl.deleteShader(s)
        fail(log, 'post shader failed')
      }
      gl.attachShader(p, s)
      gl.deleteShader(s) // the program keeps it
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) fail(gl.getProgramInfoLog(p), 'post link failed')
    const u: Prog['u'] = {}
    for (const n of names) u[n] = gl.getUniformLocation(p, n)
    return { p, u }
  }

  /** (Re)allocates the textures for a canvas of outW x outH. Cheap no-op when the size is unchanged. */
  resize(outW: number, outH: number) {
    if (this.scene && this.scene.w === outW && this.scene.h === outH) return
    const gl = this.gl
    this.freeTargets()
    this.scene = makeTarget(gl, outW, outH)
    const qw = Math.max(1, Math.ceil(outW / 4))
    const qh = Math.max(1, Math.ceil(outH / 4))
    this.bloomA = makeTarget(gl, qw, qh)
    this.bloomB = makeTarget(gl, qw, qh)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /**
   * Binds the scene texture for the scene shader to draw into (viewport = the render size). `weight` < 1 blends the new
   * frame into what is already there (supersampling); 1 replaces it.
   */
  beginScene(renderW: number, renderH: number, weight: number) {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene!.fbo)
    gl.viewport(0, 0, renderW, renderH)
    if (weight < 1) {
      gl.enable(gl.BLEND)
      gl.blendColor(0, 0, 0, weight)
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
    } else gl.disable(gl.BLEND)
  }

  /** Runs the bloom, sharpen and final passes into the canvas. */
  present(o: PresentOptions) {
    const gl = this.gl
    const scene = this.scene!
    gl.disable(gl.BLEND)
    gl.bindVertexArray(this.vao)
    const uvMax: [number, number] = [o.renderW / scene.w, o.renderH / scene.h]

    if (o.bloom > 0) {
      const a = this.bloomA!
      const b = this.bloomB!
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo)
      gl.viewport(0, 0, a.w, a.h)
      gl.useProgram(this.extract.p)
      this.bindTex(0, scene.tex, this.extract.u.uTex)
      gl.uniform2f(this.extract.u.uUvMax, uvMax[0], uvMax[1])
      gl.uniform2f(this.extract.u.uTexel, 1 / scene.w, 1 / scene.h)
      gl.uniform1f(this.extract.u.uThreshold, o.threshold)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      // Blur twice, the second time twice as wide, for a soft halo with a long tail.
      gl.useProgram(this.blur.p)
      const pass = (src: Target, dst: Target, dx: number, dy: number) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
        this.bindTex(0, src.tex, this.blur.u.uTex)
        gl.uniform2f(this.blur.u.uDir, dx / src.w, dy / src.h)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
      pass(a, b, 1, 0)
      pass(b, a, 0, 1)
      pass(a, b, 2.5, 0)
      pass(b, a, 0, 2.5)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, o.outW, o.outH)
    const c = this.compose
    gl.useProgram(c.p)
    this.bindTex(0, scene.tex, c.u.uScene)
    this.bindTex(1, this.bloomA!.tex, c.u.uBloom)
    gl.uniform2f(c.u.uUvMax, uvMax[0], uvMax[1])
    gl.uniform2f(c.u.uLo, 0.5 / scene.w, 0.5 / scene.h)
    gl.uniform2f(c.u.uHi, uvMax[0] - 0.5 / scene.w, uvMax[1] - 0.5 / scene.h)
    gl.uniform2f(c.u.uStep, uvMax[0] / o.outW, uvMax[1] / o.outH)
    gl.uniform1f(c.u.uSharp, o.sharpen)
    gl.uniform1f(c.u.uStrength, o.bloom)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }

  private bindTex(unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(loc, unit)
  }

  private freeTargets() {
    const gl = this.gl
    for (const t of [this.scene, this.bloomA, this.bloomB]) {
      if (!t) continue
      gl.deleteTexture(t.tex)
      gl.deleteFramebuffer(t.fbo)
    }
    this.scene = this.bloomA = this.bloomB = null
  }

  dispose() {
    const gl = this.gl
    this.freeTargets()
    for (const p of [this.extract, this.blur, this.compose]) gl.deleteProgram(p.p)
    gl.deleteVertexArray(this.vao)
    gl.deleteBuffer(this.buf)
  }
}
