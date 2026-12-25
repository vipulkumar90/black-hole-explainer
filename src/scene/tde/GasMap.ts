/**
 * Paints the recorded gas into a small texture: the scene seen straight from above, one soft streak per particle. The
 * scene shader reads that map where a light ray passes the disk plane, so the gas is bent, doubled and Doppler-shifted
 * by the same ray tracing as the disk itself.
 *
 * The whole recording is uploaded to the GPU once. Each frame only picks which four key frames to read; the vertex shader
 * blends between them along a smooth curve in (distance, angle), so playback costs the CPU next to nothing.
 */

import { finishProgram, programsDone, startProgram, type PendingProgram } from '../glCompile'
import { R_STEP, SIZE_MAX, type TdeData } from './tdeFile'

/** The map covers this far from the hole in x and z [r_s]. */
export const GAS_SPAN = 110
/** Turns the recording about the hole so the star comes in from behind, passes on the left and is torn in front of the hole. */
export const YAW = (112 * Math.PI) / 180
/** A recorded angle (anticlockwise) as an angle atan2(z, x) in the scene, where the disk turns the other way. */
export const sceneAngle = (a: number): number => YAW - a

const VERT = `#version 300 es
layout(location = 0) in vec2 aP0;    // distance (share of RMAX) and angle (turns) at four key frames in a row
layout(location = 1) in vec2 aP1;
layout(location = 2) in vec2 aP2;
layout(location = 3) in vec2 aP3;
layout(location = 4) in vec2 aG1;    // size and heat at the two in the middle
layout(location = 5) in vec2 aG2;
layout(location = 6) in vec2 aA1;    // which way the gas is drawn out, at the same two (see drawnOut)
layout(location = 7) in vec2 aA2;
uniform float uRare;      // how rare a bright strand is
uniform int uStreaks;     // streaks per particle; the first is its soft body
uniform float uF;         // 0..1 between key frames 1 and 2
uniform float uGap;       // time between key frames
uniform float uAmount;    // column density per particle
uniform float uTexel;     // size of one texel [r_s]
out vec2 vQ;
out vec4 vGas;
const float TAU = 6.2831853;
const float RMAX = ${(65535 * R_STEP).toFixed(2)};       // the attributes arrive scaled to 0..1
// how far the angle moved on: gas goes round one way, so a big step is a fast orbit, not a step back
float onward(float a, float b) { return fract(b - a + 0.1) - 0.1; }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (aG1.x <= 0.0) return;                       // swallowed
  bool dies = aG2.x <= 0.0;
  vec2 p1 = vec2(aP1.x * RMAX, 0.0);
  vec2 p0 = vec2(aP0.x * RMAX, -onward(aP0.y, aP1.y));
  vec2 p2 = dies ? vec2(1.0, -p0.y) : vec2(aP2.x * RMAX, onward(aP1.y, aP2.y));
  vec2 p3 = dies || aP3.x <= 0.0 ? 2.0 * p2 - p1 : vec2(aP3.x * RMAX, p2.y + onward(aP2.y, aP3.y));
  // Catmull-Rom curve through the four, and its slope (the gas's velocity)
  vec2 m1 = 0.5 * (p2 - p0), m2 = 0.5 * (p3 - p1);
  float f = uF, f2 = f * f, f3 = f2 * f;
  vec2 p = (2.0 * f3 - 3.0 * f2 + 1.0) * p1 + (f3 - 2.0 * f2 + f) * m1 + (3.0 * f2 - 2.0 * f3) * p2 + (f3 - f2) * m2;
  vec2 d = (6.0 * f2 - 6.0 * f) * (p1 - p2) + (3.0 * f2 - 4.0 * f + 1.0) * m1 + (3.0 * f2 - 2.0 * f) * m2;
  float ang = ${YAW.toFixed(6)} - (aP1.y + p.y) * TAU;
  vec2 er = vec2(cos(ang), sin(ang)), et = vec2(er.y, -er.x);  // outward, and the way the gas turns
  vec2 vel = (d.x * er + p.x * d.y * TAU * et) / uGap;
  float speed = length(vel);
  vec2 dir = speed > 1e-4 ? vel / speed : et;
  float size = mix(aG1.x, dies ? aG1.x : aG2.x, f) * ${SIZE_MAX.toFixed(2)};
  // Streaks lie along the ribbon, which is not the way the gas moves (they differ by 30 degrees while it flies out);
  // where the gas is not drawn out, the way it moves decides. Both are doubled angles from the outward direction.
  vec2 w = vec2(dot(dir, er), dot(dir, et));
  vec2 axis = mix(aA1, dies ? aA1 : aA2, f);
  float drawn = smoothstep(0.1, 0.4, length(axis));
  axis += mix(0.25, 0.03, drawn) * vec2(w.x * w.x - w.y * w.y, 2.0 * w.x * w.y);
  float turn = 0.5 * atan(axis.y, axis.x);
  if (cos(turn) * w.x + sin(turn) * w.y < 0.0) turn += 3.14159265;   // face the way it moves, or strands would swap sides
  vec2 T = cos(turn) * er + sin(turn) * et, N = cos(turn) * et - sin(turn) * er;

  int streak = gl_InstanceID % uStreaks;
  vec3 dice = fract(sin(float(gl_InstanceID) * vec3(12.9898, 78.233, 39.425)) * 43758.5453);
  bool body = streak == 0;
  float wide = min(size, 0.18 * p.x);             // lone particles near the hole are huge: thin arcs, not smudges
  float across = max((body ? 0.4 : 0.06 + 0.1 * dice.z) * wide, 0.7 * uTexel);
  float along = max((body ? 0.5 : 0.8) * size * (1.0 + 3.0 * max(drawn, min(1.0, 5.0 * speed))), across);
  along = min(along, 0.35 * p.x);
  float offset = body ? 0.0 : (dice.x - 0.5) * 1.7 * wide;
  vQ = 2.6 * vec2(float(gl_VertexID >> 1) / 6.0 - 1.0, float(gl_VertexID & 1) * 2.0 - 1.0);
  float s = vQ.x * along;
  vec2 at = p.x * er + s * T + (offset + vQ.y * across + 0.5 * s * s * sin(turn) / p.x) * N;   // bent round the hole
  gl_Position = vec4(at / ${GAS_SPAN.toFixed(1)}, 0.0, 1.0);
  float thin = mix(0.5, 0.82, drawn);            // share of the gas in strands: less where it is scattered
  // a few bright strands and many faint ones: evenly bright, thousands of them would add up to fog again
  float share = body ? 1.0 - thin : thin * (uRare + 1.0) * pow(dice.y, uRare) / float(uStreaks - 1);
  if (share < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float a = uAmount * share / (across * along) * (dies ? 1.0 - f : 1.0);
  vGas = a * vec4(1.0, mix(aG1.y, aG2.y, f), vel);
}`

const FRAG = `#version 300 es
precision highp float;
in vec2 vQ;
in vec4 vGas;
out vec4 outGas;
void main() {
  float d2 = dot(vQ, vQ);
  if (d2 > 6.76) discard;
  outGas = vGas * (exp(-0.5 * d2) - 0.034);
}`

/** Overall column density of the gas (tuned by eye: the ribbon is nearly opaque, the settled disk is not). */
const AMOUNT = 420

/** Streaks per particle: one soft body and the rest thin strands. */
const STREAKS = 4

/** How many particles (a fair sample, the list is shuffled) are compared with each one to find its axis; fewer on phones. */
const SAMPLE = 500
const SAMPLE_LIGHT = 200

/**
 * Which way the gas around each particle is drawn out at key frame k: the long axis of its neighbours. Stored as the
 * doubled angle from the outward direction (an axis has no front or back), with length 0 (round) to 1 (a thin line).
 */
export function drawnOut(
  { header: { n, keys }, polar, glow }: TdeData,
  k: number,
  count: number,
  sample = SAMPLE,
): Int8Array {
  const out = new Int8Array(2 * count)
  const pos = (key: number, i: number) => {
    const p = 2 * (Math.min(keys - 1, key) * n + i)
    const r = polar[p] * R_STEP
    const a = (polar[p + 1] / 32768) * Math.PI
    return [r * Math.cos(a), r * Math.sin(a)]
  }
  const m = Math.min(sample, count)
  const found: number[][] = [] // place, and way to the next key frame
  for (let j = 0; j < m; j++) {
    const [x, y] = pos(k, j)
    const [x2, y2] = pos(k + 1, j)
    if (glow[2 * (k * n + j)]) found.push([x, y, x2 - x, y2 - y])
  }
  const near = new Float32Array(found.sort((a, b) => a[0] - b[0]).flat())
  const wider = Math.cbrt(n / m)
  for (let i = 0; i < count; i++) {
    const size = (glow[2 * (k * n + i)] / 255) * SIZE_MAX
    if (!size) continue
    const [x, y] = pos(k, i)
    const [x2, y2] = pos(k + 1, i)
    const far = 3 * size * wider
    const reach = 1 / far ** 2
    // sorted by x, so only a narrow band needs a look: halve the list until its start is found
    let from = 0
    for (let to = near.length / 4; from < to;) {
      const mid = (from + to) >> 1
      if (near[4 * mid] < x - far) from = mid + 1
      else to = mid
    }
    let w = 0,
      sx = 0,
      sy = 0,
      xx = 0,
      xy = 0,
      yy = 0
    for (let j = 4 * from; near[j] < x + far; j += 4) {
      const dx = near[j] - x
      const dy = near[j + 1] - y
      const d = 1 - (dx * dx + dy * dy) * reach
      if (d <= 0) continue
      const ux = near[j + 2] - x2 + x
      const uy = near[j + 3] - y2 + y
      const v = (d * d) / (1 + ux * ux + uy * uy) // a stream crossing this one hardly counts
      w += v
      sx += v * dx
      sy += v * dy
      xx += v * dx * dx
      xy += v * dx * dy
      yy += v * dy * dy
    }
    if (!w) continue
    const c = xx - yy - (sx * sx - sy * sy) / w
    const s = 2 * (xy - (sx * sy) / w)
    const all = xx + yy - (sx * sx + sy * sy) / w + 1 / reach // the last part: two or three neighbours prove nothing
    const r2 = x * x + y * y // turn by minus twice the particle's own angle
    const c2 = (x * x - y * y) / r2
    const s2 = (2 * x * y) / r2
    out[2 * i] = (127 * (c * c2 + s * s2)) / all
    out[2 * i + 1] = (127 * (s * c2 - c * s2)) / all
  }
  return out
}

export class GasMap {
  /** True once the shader has compiled; call poll() until then. */
  ready = false
  /** False when this device cannot do it (no float render targets, or the shader failed). */
  ok = true
  readonly texture: WebGLTexture | null
  private readonly gl: WebGL2RenderingContext
  private readonly data: TdeData
  private readonly size: number
  private readonly count: number
  private readonly sample: number
  private pending: PendingProgram | null
  private program: WebGLProgram | null = null
  private u: Record<string, WebGLUniformLocation | null> = {}
  private readonly fbo: WebGLFramebuffer | null
  private readonly vao: WebGLVertexArrayObject | null
  private readonly polar: WebGLBuffer | null
  private readonly glow: WebGLBuffer | null
  private readonly axis: WebGLBuffer | null
  /** Which key frames of `axis` are filled in. */
  private readonly known: Uint8Array

  /** `light`: a smaller map and half the particles, for phones. */
  constructor(gl: WebGL2RenderingContext, data: TdeData, light: boolean) {
    this.gl = gl
    this.data = data
    this.size = light ? 640 : 1152
    this.count = light ? data.header.n >> 1 : data.header.n
    this.sample = light ? SAMPLE_LIGHT : SAMPLE
    this.known = new Uint8Array(data.header.keys)
    this.pending = startProgram(gl, 'gas', VERT, FRAG)
    if (!gl.getExtension('EXT_color_buffer_float')) gl.getExtension('EXT_color_buffer_half_float')

    this.texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, this.size, this.size, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0)
    if (!this.pending || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) this.ok = false
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    const upload = (bytes: Uint16Array | Uint8Array | Int8Array) => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW)
      return b
    }
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    this.polar = upload(data.polar)
    this.glow = upload(data.glow)
    this.axis = upload(new Int8Array(2 * data.header.n * data.header.keys))
    for (let i = 0; i < 8; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribDivisor(i, STREAKS)
    }
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
  }

  poll(): boolean {
    if (this.ready || !this.ok || !this.pending) return this.ready
    if (!programsDone(this.gl, [this.pending])) return false
    this.program = finishProgram(this.gl, this.pending, 'GasMap')
    this.pending = null
    if (!this.program) return (this.ok = false)
    for (const n of ['uF', 'uGap', 'uAmount', 'uTexel', 'uStreaks', 'uRare'])
      this.u[n] = this.gl.getUniformLocation(this.program, n)
    return (this.ready = true)
  }

  /** Redraws the map for a simulation time. Leaves the framebuffer, program, vertex array and blending at their defaults. */
  paint(simTime: number): void {
    const { gl, data, count, size } = this
    if (!this.ready) return
    const { n, keys, gap } = data.header
    const at = Math.min(keys - 1.001, Math.max(0, simTime / gap))
    const k = Math.floor(at)
    const key = (i: number) => Math.min(keys - 1, Math.max(0, i)) * n
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.viewport(0, 0, size, size)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(this.program)
    gl.uniform1f(this.u.uF, at - k)
    gl.uniform1f(this.u.uGap, gap)
    gl.uniform1f(this.u.uAmount, AMOUNT / count)
    gl.uniform1i(this.u.uStreaks, STREAKS)
    gl.uniform1f(this.u.uRare, (count * (STREAKS - 1)) / 320) // the same number of bright strands for any count
    gl.uniform1f(this.u.uTexel, (2 * GAS_SPAN) / size)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.polar)
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 2, gl.UNSIGNED_SHORT, true, 0, 4 * key(k - 1 + i))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glow)
    for (let i = 0; i < 2; i++) gl.vertexAttribPointer(4 + i, 2, gl.UNSIGNED_BYTE, true, 0, 2 * key(k + i))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.axis)
    for (let i = 0; i < 2; i++) {
      const at = Math.min(keys - 1, k + i)
      if (!this.known[at]) gl.bufferSubData(gl.ARRAY_BUFFER, 2 * at * n, drawnOut(data, at, count, this.sample))
      this.known[at] = 1
      gl.vertexAttribPointer(6 + i, 2, gl.BYTE, true, 0, 2 * at * n)
    }
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 26, count * STREAKS)
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.generateMipmap(gl.TEXTURE_2D) // squeezed images behind the hole read a coarser copy, or the strands would sparkle
    gl.bindTexture(gl.TEXTURE_2D, null)
  }

  dispose(): void {
    const { gl } = this
    if (this.pending) {
      for (const s of this.pending.shaders) gl.deleteShader(s)
      gl.deleteProgram(this.pending.program)
      this.pending = null
    }
    gl.deleteProgram(this.program)
    gl.deleteTexture(this.texture)
    gl.deleteFramebuffer(this.fbo)
    gl.deleteVertexArray(this.vao)
    gl.deleteBuffer(this.polar)
    gl.deleteBuffer(this.glow)
    gl.deleteBuffer(this.axis)
    this.ready = false
  }
}
