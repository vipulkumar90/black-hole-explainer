/**
 * Draws the gas particles of "Feed it a star" as a continuous luminous gas cloud plus a few bright sparks into whatever framebuffer is bound (the scene
 * target, before post-processing, so the bloom picks them up). One instanced quad per particle; the fragment shader paints
 * two scales of glow in one sprite (a wide faint halo and a small hot core) so thousands of overlapping particles read as
 * clouds of gas rather than dots. Colour comes from the particle's heat through a blackbody-style ramp.
 *
 * Two parts:
 *  - buildInstances(): pure CPU code, per frame. It projects each particle with the light-bending table (bendTable.ts), so
 *    gas near the hole appears displaced the way the disk is, sizes it by distance, and fades it at the horizon.
 *  - ParticleLayer: the GL side. Uploads the instances with bufferSubData and draws; puts back the GL state it touched.
 *
 * Particles that lie behind the hole are multiplied by a soft circle (the hole's shadow, as for the star's mask), so
 * nothing glows through the black disc.
 */

import type { Orbit } from '../camera'
import { finishProgram, programsDone, startProgram, type PendingProgram } from '../glCompile'
import { STAR_RADIUS as STAR_R, cameraBasis, shadowImpact } from '../starPlacement'
import type { View } from '../view'
import { makeBender } from './bendTable'

/**
 * Floats per particle instance: x, y (render px, origin bottom-left), halo radius (px), heat 0..1, alpha, behind (0 or 1),
 * then the sprite's long axis on screen (unit dx, dy), how many times longer than wide it is (1 = round), and the
 * sparkle weight (0 = only part of the gas cloud, 1 = also drawn as a bright individual spark).
 */
export const STRIDE = 10
/** Most particles one frame may draw (the buffer is allocated for this many). */
export const MAX_PARTICLES = 12288

/** The part of a TdeFrame the renderer reads (structural, so a TdeFrame fits). */
export type ParticleFrame = {
  n: number
  pos: Float32Array
  heat: Float32Array
  bound: number
  /** Per particle 0..1: how settled into the disk plane its orbit is (absent: 0). */
  settled?: Float32Array
  /** 0..1, rises toward the end of the show: settled gas melts into the shader's own disk by (1 - settled * fade). */
  fade?: number
  /** The star's centre, and its radius relative to the start: with them the gas flowing off its hole-facing side is drawn as a funnel. */
  centre?: readonly number[]
  starRadiusFraction?: number
}

export type BuildOptions = {
  orbit: Orbit
  view: View
  /** Canvas height in CSS px (the shader's half-height unit is cssH / 2). */
  cssH: number
  /** Render pixels per CSS px. */
  k: number
  /** Gravity strength 0..1 (the slider). */
  gravity: number
  /** Sub-pixel picture shift in render px (the supersampling jitter), added to every position. */
  jx?: number
  jy?: number
  /** Render target size in px (for culling). */
  width: number
  height: number
}

/** Halo radius of one particle in r_s: at the default camera this is roughly 15 px, big enough for neighbours to merge into gas. */
const HALO_RS = 0.5
/** Smallest halo radius in render px (far or zoomed-out particles stay visible as faint haze). */
const MIN_HALO_PX = 3.5

/** Particles farther than this from the hole (r_s) are not drawn; they fade out over the last third. */
const FAR_CULL = 30
const smoothFar = (r: number) => {
  const t = Math.min(1, Math.max(0, (r - 0.75 * FAR_CULL) / (0.25 * FAR_CULL)))
  return t * t * (3 - 2 * t)
}
/** Largest halo radius, as a fraction of the render height. */
const MAX_HALO_FRAC = 0.02

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Fades a particle as it nears the horizon (r = 1) so it dims into the hole instead of vanishing: 1 beyond 1.8 r_s, 0 at 1.05. */
export function horizonFade(r: number): number {
  const t = Math.min(1, Math.max(0, (r - 1.05) / 0.75))
  return t * t * (3 - 2 * t)
}

/**
 * Writes one instance per visible particle into `out` (STRIDE floats each) and returns how many were written.
 * Skipped early: NaN, particles at or inside the horizon, far gas, behind the camera, or off screen. While the star is
 * still bound, the gas keeps the star's own orange instead of its heat colour. Gas moves round the hole the way the disk
 * does (the shader: velocity (z, 0, -x) / rho); each sprite is stretched along that flow on screen (a motion streak, longer
 * for faster gas nearer the hole). The flow direction uses the straight projection (cheap), the position the bent one.
 */
export function buildInstances(frame: ParticleFrame, o: BuildOptions, out: Float32Array): number {
  const n = Math.min(frame.n, MAX_PARTICLES, Math.floor(out.length / STRIDE))
  const jx = o.jx ?? 0
  const jy = o.jy ?? 0
  // Many particles add up: keep the total brightness about the same whether there are 2000 or 8000.
  const gain = Math.min(2.5, 4500 / Math.max(n, 1))
  const star = Math.min(1, Math.max(0, (frame.bound - 0.5) / 0.4)) // 1 while it is still the star
  const bend = makeBender(o.orbit, o.view, o.cssH, o.gravity) // camera set up once per frame
  const { right, up } = cameraBasis(o.orbit)
  const q = new Float64Array(5) // x, y, depth, k, b
  const dist = o.orbit.dist
  const pos = frame.pos
  const settled = frame.settled
  const endFade = 1 - smoothstep(0.5, 0.95, Math.min(1, Math.max(0, frame.fade ?? 0))) // whatever is left goes with the very end
  const meltFade = Math.min(1, Math.max(0, frame.fade ?? 0))
  // The funnel: gas on the hole-facing side of the star, from its surface out to about 3 star radii, is boosted (denser,
  // brighter, hotter, softer and longer sprites, aligned with the stream toward the hole).
  const c = frame.centre
  const cr = c ? Math.hypot(c[0], c[1], c[2]) : 0
  const R = Math.max(1.2, STAR_R * (frame.starRadiusFraction ?? 1)) // never thinner than a stream
  const hx = c && cr > 1 ? -c[0] / cr : 0
  const hy = c && cr > 1 ? -c[1] / cr : 0
  const hz = c && cr > 1 ? -c[2] / cr : 0
  const hsx = hx * right[0] + hy * right[1] + hz * right[2] // the direction to the hole on screen
  const hsy = hx * up[0] + hy * up[1] + hz * up[2]
  const hsl = Math.hypot(hsx, hsy)
  let m = 0
  for (let i = 0; i < n; i++) {
    const px = pos[3 * i]
    const py = pos[3 * i + 1]
    const pz = pos[3 * i + 2]
    const r2 = px * px + py * py + pz * pz
    if (!(r2 < FAR_CULL * FAR_CULL)) continue // far (the unbound half flies off to hundreds of r_s) or NaN
    const r = Math.sqrt(r2)
    const fade = horizonFade(r) * (1 - smoothFar(r))
    if (fade <= 0) continue // swallowed or parked at the origin
    if (!bend(px, py, pz, q)) continue
    let funnel = 0
    if (c && cr > 1) {
      const dx = px - c[0]
      const dy = py - c[1]
      const dz = pz - c[2]
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const toward = d > 1e-6 ? (dx * hx + dy * hy + dz * hz) / d : 0 // 1: straight toward the hole from the star
      funnel = smoothstep(0.6 * R, 1.1 * R, d) * (1 - smoothstep(2 * R, 3.6 * R, d)) * smoothstep(0, 0.5, toward)
    }
    const halo = Math.min(MAX_HALO_FRAC * o.height, Math.max(MIN_HALO_PX, HALO_RS * (1 + 0.9 * funnel) * q[3] * o.k)) // a sprite near the camera must not become a screen-sized blob
    const x = q[0] * o.k + jx
    const y = q[1] * o.k + jy
    if (x < -halo || x > o.width + halo || y < -halo || y > o.height + halo) continue
    // flow direction on screen and elongation
    let sx = 1
    let sy = 0
    let elong = 1
    const rho = Math.sqrt(px * px + pz * pz)
    if (rho >= 0.5) {
      const tx = (0.5 * pz) / rho
      const tz = (-0.5 * px) / rho
      const dx = tx * right[0] + tz * right[2]
      const dy = tx * up[0] + tz * up[2]
      const l = Math.sqrt(dx * dx + dy * dy)
      if (l > 1e-9) {
        sx = dx / l
        sy = dy / l
        elong = 1 + Math.min(3, 6 * Math.sqrt(0.5 / Math.max(r - 1, 0.3)))
      }
    }
    if (funnel > 0.02 && hsl > 1e-6) {
      // the funnel streams toward the hole: streak along it
      sx += (hsx / hsl - sx) * funnel
      sy += (hsy / hsl - sy) * funnel
      const sl = Math.hypot(sx, sy) || 1
      sx /= sl
      sy /= sl
      elong += 1.8 * funnel
    }
    // Gas falling in (r under about 8 r_s) glows brighter and hotter; far gas is cooler orange.
    const infall = 1 - smoothstep(3, 8, r)
    const heat = Math.min(0.85, frame.heat[i] * (0.6 + 0.4 * (1 - smoothstep(6, 30, r)))) + 0.4 * infall + 0.3 * funnel // white only for the infalling few
    const melt = settled ? 1 - Math.min(1, Math.max(0, settled[i])) * meltFade : 1 // settled in-plane gas melts into the disk
    // gas that swings close to the camera (it would be a screen-sized blur) fades out
    const near = smoothstep(2, 9, q[2])
    if (melt <= 0.003 || near <= 0.003) continue
    const j = m * STRIDE
    out[j] = x
    out[j + 1] = y
    out[j + 2] = halo
    out[j + 3] = heat * (1 - 0.55 * star) + 0.3 * star // the star's own cool surface orange while bound
    out[j + 4] =
      fade *
      gain *
      (1 + 1.2 * infall + 2.2 * funnel) *
      (1 - 0.7 * smoothstep(12, 26, r) * (1 - funnel)) *
      melt *
      near *
      endFade
    out[j + 5] = q[2] > dist ? 1 : 0 // farther than the hole: the shadow can hide it
    out[j + 6] = sx
    out[j + 7] = sy
    out[j + 8] = elong
    out[j + 9] = infall > 0.25 ? 1 : i % 40 === 0 ? 0.5 : 0 // hot or infalling gas, and a few others, sparkle
    m++
  }
  return m
}

/**
 * The long axis of the gas near the star, as a unit world vector (power iteration on the same covariance as stretchOf).
 * Returns [1, 0, 0] when there is too little gas near `centre` to say.
 */
export function stretchAxis(
  frame: ParticleFrame,
  centre: readonly number[],
  starRadius: number,
): [number, number, number] {
  const reach = 2.5 * starRadius
  let n = 0
  const c = [0, 0, 0, 0, 0, 0]
  for (let i = 0; i < frame.n; i++) {
    const x = frame.pos[3 * i] - centre[0]
    const y = frame.pos[3 * i + 1] - centre[1]
    const z = frame.pos[3 * i + 2] - centre[2]
    if (x * x + y * y + z * z > reach * reach) continue
    n++
    c[0] += x * x
    c[1] += y * y
    c[2] += z * z
    c[3] += x * y
    c[4] += x * z
    c[5] += y * z
  }
  if (n < 10) return [1, 0, 0]
  let v = [1, 0.7, 0.4]
  for (let it = 0; it < 12; it++) {
    const w = [
      c[0] * v[0] + c[3] * v[1] + c[4] * v[2],
      c[3] * v[0] + c[1] * v[1] + c[5] * v[2],
      c[4] * v[0] + c[5] * v[1] + c[2] * v[2],
    ]
    const l = Math.hypot(w[0], w[1], w[2])
    if (l < 1e-12) return [1, 0, 0]
    v = [w[0] / l, w[1] / l, w[2] / l]
  }
  return [v[0], v[1], v[2]]
}

/**
 * How stretched the star is, from the gas itself: the spread of the particles within 2.5 star radii of `centre` along
 * their longest axis, over the spread of a round uniform star (R / sqrt(5)). 1 = round; the tidal stretch and the stream
 * pulled off the star raise it. (Covariance of those particles, longest axis by power iteration.)
 */
export function stretchOf(frame: ParticleFrame, centre: readonly number[], starRadius: number): number {
  const reach = 2.5 * starRadius
  let n = 0
  const c = [0, 0, 0, 0, 0, 0] // xx, yy, zz, xy, xz, yz
  for (let i = 0; i < frame.n; i++) {
    const x = frame.pos[3 * i] - centre[0]
    const y = frame.pos[3 * i + 1] - centre[1]
    const z = frame.pos[3 * i + 2] - centre[2]
    if (x * x + y * y + z * z > reach * reach) continue
    n++
    c[0] += x * x
    c[1] += y * y
    c[2] += z * z
    c[3] += x * y
    c[4] += x * z
    c[5] += y * z
  }
  if (n < 10) return 1
  for (let k = 0; k < 6; k++) c[k] /= n
  let v = [1, 0.7, 0.4]
  let lambda = 0
  for (let it = 0; it < 12; it++) {
    const w = [
      c[0] * v[0] + c[3] * v[1] + c[4] * v[2],
      c[3] * v[0] + c[1] * v[1] + c[5] * v[2],
      c[4] * v[0] + c[5] * v[1] + c[2] * v[2],
    ]
    lambda = Math.hypot(w[0], w[1], w[2])
    if (lambda < 1e-12) return 1
    v = [w[0] / lambda, w[1] / lambda, w[2] / lambda]
  }
  return Math.max(1, Math.sqrt(lambda) / (starRadius / Math.sqrt(5)))
}

/** Pixel radius of the hole's shadow disc on screen (render px), for the mask that hides gas behind it. */
export function shadowRadiusPx(o: BuildOptions): number {
  const D = o.orbit.dist
  const b = Math.min(0.98 * D, 1.04 * shadowImpact(o.gravity))
  const tanA = b / Math.sqrt(Math.max(D * D - b * b, 1))
  return (tanA / o.view.tanHalf) * 0.5 * o.cssH * o.k
}

/** Gas density is splatted at this fraction of the render size (one cheap instanced draw), then resolved to colour at full size. */
const DENSITY_SCALE = 0.5
/** Radius of a particle's density Gaussian, in units of its sprite radius (about 1.5 to 3 particle spacings on screen). */
const SPLAT_RADIUS = 1.6

const VERT = `#version 300 es
layout(location = 0) in vec2 aCorner;   // quad corner -1..1
layout(location = 1) in vec2 aCenter;   // sprite centre, px
layout(location = 2) in float aRadius;  // halo radius, px
layout(location = 3) in float aHeat;
layout(location = 4) in float aAlpha;
layout(location = 5) in float aBehind;
layout(location = 6) in vec3 aAxis;     // long axis (unit x, y) and elongation
layout(location = 7) in float aSparkle;
uniform vec2 uRes;       // target size in px
uniform float uScale;    // target px per instance px (1 for sprites, DENSITY_SCALE for the density splat)
uniform float uRadiusMul;
uniform float uSparkAll; // 1: no density pass, every particle is a sprite
out vec2 vQ;
out float vHeat;
out float vAlpha;
out float vBehind;
void main() {
  vQ = aCorner;
  vHeat = aHeat;
  vAlpha = aAlpha;
  vBehind = aBehind;
  float w = uRadiusMul > 1.5 ? 1.0 : (uSparkAll > 0.5 ? 1.0 : aSparkle); // sprite pass: only sparkling particles
  if (w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // outside the clip volume: not drawn
  vAlpha *= (uRadiusMul > 1.5 ? 1.0 : w);
  vec2 perp = vec2(-aAxis.y, aAxis.x);
  vec2 off = (aAxis.xy * aCorner.x * aAxis.z + perp * aCorner.y) * aRadius * uRadiusMul; // streak along the flow
  vec2 px = (aCenter + off) * uScale;
  gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
}`

const RAMP = `
// Blackbody-style ramp: cool red-orange, orange, pale yellow, white-hot.
vec3 ramp(float h) {
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(vec3(0.62, 0.10, 0.03), vec3(1.0, 0.36, 0.08), smoothstep(0.0, 0.3, h));
  c = mix(c, vec3(1.0, 0.62, 0.20), smoothstep(0.25, 0.55, h));
  c = mix(c, vec3(1.0, 0.88, 0.60), smoothstep(0.5, 0.8, h));
  c = mix(c, vec3(1.0, 0.97, 0.90), smoothstep(0.78, 1.0, h));
  return c;
}`

/** Bright individual sparks (hot or infalling gas, plus a few more). */
const FRAG_SPRITE = `#version 300 es
precision highp float;
uniform vec4 uMask;      // hole shadow: centre px, radius px, softness px
uniform float uIntensity;
in vec2 vQ;
in float vHeat;
in float vAlpha;
in float vBehind;
out vec4 outColor;
${RAMP}
void main() {
  float d2 = dot(vQ, vQ);
  if (d2 >= 1.0) discard;
  float halo = exp(-d2 * 6.0);
  float core = exp(-d2 * 20.0);
  vec3 c = ramp(vHeat);
  vec3 rgb = c * (0.06 * halo) + mix(c, vec3(1.0, 0.95, 0.85), 0.15) * (0.26 * core);
  rgb *= (1.0 - smoothstep(0.6, 1.0, d2)) * vAlpha * uIntensity;
  if (vBehind > 0.5) {
    float m = clamp((length(gl_FragCoord.xy - uMask.xy) - uMask.z) / max(uMask.w, 1e-3) + 0.5, 0.0, 1.0);
    rgb *= m;
  }
  outColor = vec4(rgb, 0.0);
}`

/** Density splat: a Gaussian blob of density (R) and density-weighted heat (G), added up in the half-size target. */
const FRAG_SPLAT = `#version 300 es
precision highp float;
uniform vec4 uMask;      // in target px
uniform float uDensScale; // 1 for float targets, smaller for 8-bit (headroom)
in vec2 vQ;
in float vHeat;
in float vAlpha;
in float vBehind;
out vec4 outColor;
void main() {
  float d2 = dot(vQ, vQ);
  if (d2 >= 1.0) discard;
  float g = exp(-d2 * 4.0) * (1.0 - smoothstep(0.7, 1.0, d2)) * vAlpha * uDensScale * 0.12;
  if (vBehind > 0.5) {
    g *= clamp((length(gl_FragCoord.xy - uMask.xy) - uMask.z) / max(uMask.w, 1e-3) + 0.5, 0.0, 1.0);
  }
  outColor = vec4(g, g * vHeat, 0.0, 0.0);
}`

const VERT_FULL = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); // one big triangle
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

/** Turns density and mean heat into gas: tone-mapped, blackbody-coloured, with moving fine noise so it looks turbulent. */
const FRAG_RESOLVE = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;       // render size px
uniform float uTime;
uniform float uDensScale;
uniform float uIntensity;
out vec4 outColor;
${RAMP}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec4 t = texture(uTex, gl_FragCoord.xy / uRes);
  float d = t.r / uDensScale;
  if (d < 0.003) { outColor = vec4(0.0); return; }
  float heat = clamp(t.g / max(t.r, 1e-6), 0.0, 1.3);
  // fine turbulence, drifting with time; strongest where the gas is thin (wisps and filaments), weak in the dense core
  vec2 p = gl_FragCoord.xy / (uRes.y * 0.045) + vec2(uTime * 0.35, -uTime * 0.2);
  float n = 0.55 * vnoise(p) + 0.3 * vnoise(p * 2.7 + 5.0) + 0.15 * vnoise(p * 6.1 + 11.0);
  d *= mix(0.25 + 1.5 * n, 1.0, clamp(d * 0.3, 0.0, 1.0));
  float a = 1.0 - exp(-1.5 * d);                 // compressive: dense gas saturates softly
  vec3 col = ramp(heat * 0.6 + 0.3 * a * a);    // white only at high density and high heat
  outColor = vec4(col * a * 1.0 * uIntensity, 0.0);
}`

export class ParticleLayer {
  /** False once the sprite shader has failed; draw() then does nothing. */
  ok = true
  /** True once the shaders have compiled and the layer can draw. Call poll() each frame until it is. */
  ready = false
  private pending: (PendingProgram | null)[] = []
  /** The instance buffer the caller fills with buildInstances() and passes to draw(). */
  readonly data = new Float32Array(MAX_PARTICLES * STRIDE)
  private gl: WebGL2RenderingContext
  private sprite: WebGLProgram | null = null
  private splat: WebGLProgram | null = null
  private resolve: WebGLProgram | null = null
  private vao: WebGLVertexArrayObject | null = null
  private corner: WebGLBuffer | null = null
  private inst: WebGLBuffer | null = null
  private us: Record<string, WebGLUniformLocation | null> = {}
  private up: Record<string, WebGLUniformLocation | null> = {}
  private ur: Record<string, WebGLUniformLocation | null> = {}
  // the half-size density target (null = not available, the gas is then drawn with sprites only)
  private tex: WebGLTexture | null = null
  private fbo: WebGLFramebuffer | null = null
  private tw = 0
  private th = 0
  private float = false // the target holds 16-bit floats (else 8-bit with headroom)
  private densityOk = true

  /** Starts compiling the three programs in the background (see glCompile.ts); nothing blocks. */
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.pending = [
      startProgram(gl, 'sprite', VERT, FRAG_SPRITE),
      startProgram(gl, 'splat', VERT, FRAG_SPLAT),
      startProgram(gl, 'resolve', VERT_FULL, FRAG_RESOLVE),
    ]
    if (!this.pending[0]) this.ok = false // sprites are required; splat and resolve are optional
  }

  /** Finishes set-up once the background compile is done. Returns true when the layer is ready to draw. */
  poll(): boolean {
    if (this.ready) return true
    if (!this.ok || !programsDone(this.gl, this.pending)) return false
    const [sprite, splat, resolve] = this.pending
    this.pending = []
    this.ok = this.init(
      sprite ? finishProgram(this.gl, sprite, 'ParticleLayer') : null,
      splat ? finishProgram(this.gl, splat, 'ParticleLayer') : null,
      resolve ? finishProgram(this.gl, resolve, 'ParticleLayer') : null,
    )
    this.ready = this.ok
    return this.ready
  }

  private init(sprite: WebGLProgram | null, splat: WebGLProgram | null, resolve: WebGLProgram | null): boolean {
    const gl = this.gl
    this.sprite = sprite
    this.splat = splat
    this.resolve = resolve
    if (!this.sprite) {
      for (const p of [splat, resolve]) if (p) gl.deleteProgram(p)
      this.splat = this.resolve = null
      return false
    }
    if (!this.splat || !this.resolve) this.densityOk = false // sprites alone still work
    for (const n of ['uRes', 'uScale', 'uRadiusMul', 'uSparkAll', 'uMask', 'uIntensity'])
      this.us[n] = gl.getUniformLocation(this.sprite, n)
    if (this.splat)
      for (const n of ['uRes', 'uScale', 'uRadiusMul', 'uSparkAll', 'uMask', 'uDensScale'])
        this.up[n] = gl.getUniformLocation(this.splat, n)
    if (this.resolve)
      for (const n of ['uTex', 'uRes', 'uTime', 'uDensScale', 'uIntensity'])
        this.ur[n] = gl.getUniformLocation(this.resolve, n)
    this.float = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))

    // VAO: the quad corners (per vertex) and the instance data (per instance); then restore what was bound.
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null
    this.vao = gl.createVertexArray()
    this.corner = gl.createBuffer()
    this.inst = gl.createBuffer()
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corner)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    const bytes = STRIDE * 4
    const attr = (loc: number, size: number, offset: number) => {
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, bytes, offset * 4)
      gl.vertexAttribDivisor(loc, 1)
    }
    attr(1, 2, 0)
    attr(2, 1, 2)
    attr(3, 1, 3)
    attr(4, 1, 4)
    attr(5, 1, 5)
    attr(6, 3, 6)
    attr(7, 1, 9)
    gl.bindVertexArray(prevVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf)
    return true
  }

  /** (Re)creates the density target for a render size; returns false (and turns the density pass off) if it cannot be made. */
  private ensureTarget(width: number, height: number): boolean {
    const gl = this.gl
    const w = Math.max(1, Math.round(width * DENSITY_SCALE))
    const h = Math.max(1, Math.round(height * DENSITY_SCALE))
    if (this.tex && this.tw === w && this.th === h) return true
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    if (this.tex) gl.deleteTexture(this.tex)
    if (this.fbo) gl.deleteFramebuffer(this.fbo)
    this.tex = gl.createTexture()
    this.fbo = gl.createFramebuffer()
    const attempt = (float: boolean): boolean => {
      gl.bindTexture(gl.TEXTURE_2D, this.tex)
      if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0)
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    }
    let ok = false
    if (this.float) ok = attempt(true)
    if (!ok) {
      this.float = false
      ok = attempt(false)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo)
    gl.bindTexture(gl.TEXTURE_2D, prevTex)
    if (!ok) {
      this.densityOk = false
      return false
    }
    this.tw = w
    this.th = h
    return true
  }

  /**
   * Draws `count` instances from `data` (filled by buildInstances) into the bound framebuffer of size width x height:
   * first the gas as a density field (splat into a half-size target, then one full-size resolve pass), then the bright
   * sparks. `mask`: the hole's shadow in framebuffer px (centre, radius, softness), applied to particles flagged as behind
   * it. `time` (seconds) moves the fine turbulence.
   */
  draw(
    count: number,
    width: number,
    height: number,
    mask: { cx: number; cy: number; r: number; soft: number },
    intensity = 1,
    time = 0,
  ) {
    const gl = this.gl
    if (!this.ready || !this.sprite || count <= 0 || gl.isContextLost()) return
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const prevBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    const prevVp = gl.getParameter(gl.VIEWPORT) as Int32Array
    const prevClear = gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array
    const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number
    gl.activeTexture(gl.TEXTURE0) // work on unit 0 and put it (and the active unit) back exactly as found
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null
    const blendOn = gl.isEnabled(gl.BLEND)
    const srcRgb = gl.getParameter(gl.BLEND_SRC_RGB) as number
    const dstRgb = gl.getParameter(gl.BLEND_DST_RGB) as number
    const srcA = gl.getParameter(gl.BLEND_SRC_ALPHA) as number
    const dstA = gl.getParameter(gl.BLEND_DST_ALPHA) as number
    const depthOn = gl.isEnabled(gl.DEPTH_TEST)
    const cullOn = gl.isEnabled(gl.CULL_FACE)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count * STRIDE)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(this.vao)

    const useDensity = this.densityOk && !!this.splat && !!this.resolve && this.ensureTarget(width, height)
    const densScale = this.float ? 1 : 0.1 // 8-bit targets: leave headroom so overlapping splats do not clip at once
    if (useDensity) {
      // 1. all particles into the density target, added up
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
      gl.viewport(0, 0, this.tw, this.th)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      gl.useProgram(this.splat)
      gl.uniform2f(this.up.uRes, this.tw, this.th)
      gl.uniform1f(this.up.uScale, this.tw / width)
      gl.uniform1f(this.up.uRadiusMul, SPLAT_RADIUS)
      gl.uniform1f(this.up.uSparkAll, 0)
      gl.uniform1f(this.up.uDensScale, densScale)
      const s = this.tw / width
      gl.uniform4f(this.up.uMask, mask.cx * s, mask.cy * s, mask.r * s, mask.soft * s)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
      // 2. one full-size pass turns density into gas, added (screen) to the scene
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo)
      gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3])
      gl.clearColor(prevClear[0], prevClear[1], prevClear[2], prevClear[3])
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE)
      gl.useProgram(this.resolve)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.tex)
      gl.uniform1i(this.ur.uTex, 0)
      gl.uniform2f(this.ur.uRes, width, height)
      gl.uniform1f(this.ur.uTime, time)
      gl.uniform1f(this.ur.uDensScale, densScale)
      gl.uniform1f(this.ur.uIntensity, intensity)
      gl.bindVertexArray(null)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(this.vao)
    }

    // 3. bright individual sparks on top
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE) // 'screen': light adds but compresses toward 1
    gl.useProgram(this.sprite)
    gl.uniform2f(this.us.uRes, width, height)
    gl.uniform1f(this.us.uScale, 1)
    gl.uniform1f(this.us.uRadiusMul, 0.7)
    gl.uniform1f(this.us.uSparkAll, useDensity ? 0 : 1)
    gl.uniform4f(this.us.uMask, mask.cx, mask.cy, mask.r, mask.soft)
    gl.uniform1f(this.us.uIntensity, intensity)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)

    gl.bindTexture(gl.TEXTURE_2D, prevTex)
    gl.activeTexture(prevActive)
    gl.bindVertexArray(prevVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, prevBuf)
    gl.useProgram(prevProg)
    gl.blendFuncSeparate(srcRgb, dstRgb, srcA, dstA)
    if (!blendOn) gl.disable(gl.BLEND)
    if (depthOn) gl.enable(gl.DEPTH_TEST)
    if (cullOn) gl.enable(gl.CULL_FACE)
  }

  dispose() {
    const gl = this.gl
    for (const p of this.pending) {
      if (!p) continue
      for (const sh of p.shaders) gl.deleteShader(sh)
      gl.deleteProgram(p.program)
    }
    this.pending = []
    for (const p of [this.sprite, this.splat, this.resolve]) if (p) gl.deleteProgram(p)
    if (this.vao) gl.deleteVertexArray(this.vao)
    if (this.corner) gl.deleteBuffer(this.corner)
    if (this.inst) gl.deleteBuffer(this.inst)
    if (this.tex) gl.deleteTexture(this.tex)
    if (this.fbo) gl.deleteFramebuffer(this.fbo)
    this.sprite = this.splat = this.resolve = null
    this.vao = this.corner = this.inst = null
    this.tex = null
    this.fbo = null
  }
}
