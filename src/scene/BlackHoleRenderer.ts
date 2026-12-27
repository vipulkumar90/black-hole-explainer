/**
 * Runs the black hole shader (blackhole.frag.glsl) with plain WebGL2, no 3D library.
 *
 * The whole picture is one fragment shader: we draw a single triangle that covers the screen,
 * and the GPU runs the shader once per pixel to trace that pixel's ray of light around the black hole.
 * This class owns:
 *  - the GL context and shader program (rebuilt if the browser drops the context, common on phones)
 *  - the animation loop, with a 30 fps cap on touch devices to save battery
 *  - the camera: callers set a *target* orbit; each frame eases toward it (see camera.ts)
 *  - the "quality governor", which lowers render resolution when frames are slow and raises it back
 *  - the optional "Feed it a star" show (feedStar): plays a recorded gas simulation (tde/) through a second copy of the
 *    scene shader that also ray-traces the star and its gas
 *  - the optional "Fall in" show (startFall): the camera itself falls through the horizon (fall/), drawn by a third copy
 *  - the picture-quality pipeline (see postfx.ts and quality.ts): render scale up to native, high-quality supersampling
 *    when the camera rests, a bloom glow driven by setCinema, and a contrast-adaptive sharpen at native resolution
 */

import fragSrc from './blackhole.frag.glsl?raw'
import diskSrc from './disk.frag.glsl?raw'
import { DEFAULT_ORBIT, EL_LIMIT, glideTowards, orbitsClose, stepTowards, wrapAngle, type Orbit } from './camera'
import { showHud } from './hud'
import { PostFX } from './postfx'
import {
  REST_MS,
  accumWeight,
  bloomParams,
  isNativeScale,
  jitter,
  nativeDpr,
  saverCeiling,
  scaleCeiling,
} from './quality'
import { finishProgram, programsDone, startProgram, type PendingProgram } from './glCompile'
import {
  AHEAD,
  FALL_SECONDS,
  FALL_STILLS,
  fallPhaseAt,
  fallView,
  type FallInfo,
  type FallView,
  type Turn,
} from './fall/fallShow'
import { GAS_SPAN, GasMap, sceneAngle } from './tde/GasMap'
import { loadSky, STARS_H, STARS_W } from './sky/loadSky'
import { loadTde } from './tde/loadTde'
import { SHOW_SECONDS, STAR_STILLS, phaseAt, simTimeAt, stateAt, type ShowState, type StarPhase } from './tde/starShow'
import type { TdeData } from './tde/tdeFile'
import { computeView, type View } from './view'

/** localStorage key: how many pixels per frame this device kept up with last time (see adapt). */
const SPEED_KEY = 'bhx-render-px'
const MIN_SCALE = 0.5
/** A refinement frame slower than this (ms) counts as too slow for high quality on this device. */
const REFINE_SLOW_MS = 250
const readSpeed = () => {
  try {
    const n = Number(localStorage.getItem(SPEED_KEY))
    return n > 0 ? n : 0
  } catch {
    return 0
  }
}

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

const UNIFORMS = [
  'uResolution',
  'uCenter',
  'uTanHalf',
  'uTime',
  'uDist',
  'uElev',
  'uAzim',
  'uGravity',
  'uDoppler',
  'uSteps',
  'uGrain',
  'uPixelAngle',
  'uCinema', // film look 0..1; the shader may not have it (yet), so the location can be null
  'uSky',
  'uStars',
  'uSkyOn',
  'uDisk',
] as const

/** The extra inputs of the shader copy that also draws the star and its gas. */
const STAR_UNIFORMS = [
  'uGas',
  'uGasSpan',
  'uGasOn',
  'uDiskOn',
  'uDiskGain',
  'uStarPos',
  'uStarDir',
  'uStarSize',
  'uStarOn',
] as const

/** The extra inputs of the shader copy for the falling camera. */
const FALL_UNIFORMS = ['uLook', 'uFallB', 'uFallFade'] as const

type Locations<N extends string> = Partial<Record<(typeof UNIFORMS)[number] | N, WebGLUniformLocation | null>>

/** How a run of the star show (or of the fall) ended. */
export type StarEnd = 'finished' | 'stopped' | 'failed'
export type StarListener = (phase: StarPhase | null, end?: StarEnd) => void
export type FallListener = (info: FallInfo | null, end?: StarEnd) => void

/** After a fall [s]: the picture goes dark (only if it was stopped half-way), then the usual scene brightens. */
const DIM = 0.4
const BRIGHTEN = 1.2
/** How long the real sky takes to appear once it is loaded. */
const SKY_FADE_MS = 1200
/** Easing rate [1/s] when the visitor asks to look ahead again. */
const LOOK_BACK = 3

/** Camera easing rate [1/s]: normal, the slow glide of the star show, and catching up after the visitor breaks off that glide. */
const EASE = 10
const GLIDE = 0.8
const CATCH_UP = 1
const STILL: Readonly<Orbit> = { az: 0, el: 0, dist: 0 }

type Options = {
  reducedMotion: boolean
  coarsePointer: boolean
  /** Called if a lost GL context can't be rebuilt, so the page can show the static fallback. */
  onFail?: () => void
  /** Render at exactly the requested pixel size (no quality scaling) with the full step count: used for saved pictures. */
  exact?: boolean
}

/**
 * 'auto' adapts to the device; 'high' renders native resolution and supersamples edges while the camera rests; 'low' is
 * the battery saver: a smaller picture, 30 times a second.
 */
export type Quality = 'low' | 'auto' | 'high'

/** Contrast-adaptive sharpen amount used when the picture is upscaled to the screen (0..1). */
const SHARPEN = 0.6

export class BlackHoleRenderer {
  private canvas: HTMLCanvasElement
  private opts: Options
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram | null = null
  private buf: WebGLBuffer | null = null
  private shaders: WebGLShader[] = [] // alive only between link() and finishInit()
  private ready = false // true once the program is linked and its uniforms are set up
  private initRaf = 0
  private post: PostFX | null = null // off-screen passes (bloom, sharpen, supersampling); null until built or if unavailable
  private u: Partial<Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>> = {}

  // "Feed it a star": a second copy of the scene shader with the star and gas compiled in, and the gas map it reads.
  // Both are built on the first run, never for pages that do not show it.
  private starPending: PendingProgram | null = null
  private starProg: WebGLProgram | null = null
  private su: Locations<(typeof STAR_UNIFORMS)[number]> = {}
  private gas: GasMap | null = null

  // "Fall in": a third copy, compiled when the button is pressed.
  private fallPending: PendingProgram | null = null
  private fallProg: WebGLProgram | null = null
  private fu: Locations<(typeof FALL_UNIFORMS)[number]> = {}

  // The real sky: loaded in the background; until then (or if that fails) only the invented faint stars show.
  private sky: { photo: WebGLTexture; stars: WebGLTexture; since: number } | null = null
  private skyLoad: Promise<void> | null = null

  // The disk's fine structure: painted once by its own small shader, then only looked up.
  private diskPending: PendingProgram | null = null
  private diskTex: WebGLTexture | null = null

  // loop state
  private raf = 0
  private running = false
  private lost = false
  private start = performance.now()
  private lastDraw = 0
  private pendingDraw = 0

  // scene state
  private view: View | null = null
  private cssW = 1
  private cssH = 1
  private orbit: Orbit = { ...DEFAULT_ORBIT }
  private target: Orbit = { ...DEFAULT_ORBIT }
  private gravity = 1 // what is drawn: eases toward gravityTarget while the loop runs
  private gravityTarget = 1
  private doppler = 1 // Doppler beaming strength, eased like gravity
  private dopplerTarget = 1

  // "Feed it a star": the recording, and where the show is
  private tde: TdeData | null = null
  private show: number | null = null // show time [s]; null = no star
  private showLast = 0 // rAF time of the previous advance of either show (0 = none yet: the first frame starts the clock)
  private runId = 0 // a load that finishes after Stop or a restart is ignored
  private stillIdx = -1 // reduced motion: which still is showing; -1 = none
  private tail: { on: number; gain: number } | null = null // after a run: the disk eases back to normal
  private starPhase: StarPhase | null = null
  private starListener: StarListener | null = null
  private gliding = false // the camera moves slowly (the show's own move) until the visitor takes over
  private glideVel: Orbit = STILL // speed of that move [per s]
  private lag: Orbit = STILL // how far the glide still had to go when the visitor took over: made up slowly, not in a jump

  // "Fall in": where the fall is. The visitor's own camera (orbit, gravity target) is never touched.
  private fall: number | null = null // show time [s]; null = not falling
  private fallFrom: Orbit | null = null // the camera when the fall was first drawn; null = still getting ready
  private turn: Turn = AHEAD // the visitor looking around, eased towards turnTarget
  private turnTarget: Turn = AHEAD
  private home: { show: number; from: Orbit; t: number } | null = null // after a fall: fading back to the usual scene
  private fallPhase: FallInfo['phase'] | null = null
  private fallTold = 0 // when the listener last heard the distance
  private fallListener: FallListener | null = null

  // quality governor
  private scale: number
  private maxScale: number
  private readonly steps: number
  private frameBudget: number // ms per frame we aim for (16.7 at 60 fps, 33.3 at the 30 fps cap)
  private frameTimes: number[] = []
  private firstAdapt = true
  private sustained = readSpeed() // render pixels per frame the device kept up with (0 = unknown)
  private sized = false // the first resize picks its scale from `sustained`
  private fps = 0
  private readonly dpr: number // native pixel ratio (render pixels per CSS pixel for a pixel-perfect picture)
  private rw = 1 // size the scene was last drawn at (the canvas itself is native size while post-processing)
  private rh = 1

  // picture quality
  private quality: Quality = 'auto'
  private cinema = 0
  private lastMoveAt = 0 // last time anything on screen changed (camera, sliders, size); high quality waits REST_MS after it
  private accumOn = false // high quality is refining a resting picture
  private refineSlow = 0 // consecutive refinement frames that took too long
  private refineOff = false // this device cannot refine in real time: stay at the normal picture (until quality is set again)
  private accumN = 0 // frames blended into the running picture since it last changed

  /** Returns null when WebGL2 is unavailable or the shader fails, so the caller can show the static fallback. */
  static create(canvas: HTMLCanvasElement, opts: Options): BlackHoleRenderer | null {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    })
    if (!gl) return null
    try {
      return new BlackHoleRenderer(canvas, gl, opts)
    } catch (e) {
      console.warn('[black hole] shader failed, using fallback', e)
      return null
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: Options) {
    this.canvas = canvas
    this.opts = opts
    this.gl = gl
    // Ray marching is per-pixel expensive, but the ceiling is native resolution (pixel ratio up to 1.5, phones 2) so a
    // fast device is razor sharp; the governor below backs off on one that can't keep up.
    const dpr = nativeDpr(devicePixelRatio, opts.coarsePointer)
    this.dpr = dpr
    this.maxScale = scaleCeiling(dpr)
    this.scale = Math.min(this.maxScale, 1.1) // until the first size is known (see resize)
    this.steps = opts.coarsePointer ? 180 : 300 // (also for saved pictures: a phone GPU must finish the frame quickly)
    this.frameBudget = opts.coarsePointer ? 1000 / 30 : 1000 / 60
    this.initGL()
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestored)
  }

  // ---------- GL setup (also re-run after a context restore) ----------

  private initGL() {
    const gl = this.gl
    this.ready = false
    this.post = null // after a lost context its GL objects are dead: just drop them
    this.starPending = null
    this.starProg = null
    this.gas = null
    this.fallPending = null
    this.fallProg = null
    this.home = null
    this.sky = null
    if (this.show !== null && this.tde) this.buildStar(this.tde) // a run carries on after a context restore
    if (this.fall !== null) this.compileFall()
    cancelAnimationFrame(this.initRaf)

    const prog = this.link(VERT, fragSrc)
    this.prog = prog
    this.buf = gl.createBuffer()
    this.diskTex = null
    this.diskPending = startProgram(gl, 'disk detail', VERT, diskSrc)
    this.skyLoad = this.buildSky()

    // Browsers that offer KHR_parallel_shader_compile compile in the background; asking for the result right away
    // would stall the page for the whole compile (hundreds of ms on a phone). So poll for completion instead.
    const parallel = gl.getExtension('KHR_parallel_shader_compile')
    const start = () => {
      this.buildPost()
      this.ready = true
      if (this.starListener) this.compileStar() // the sandbox: ready before the button is pressed (its result is read then)
      cancelAnimationFrame(this.raf) // play() may already have started a loop while the compile was running
      if (this.running && !this.lost) this.raf = requestAnimationFrame(this.tick)
      else this.requestDraw()
    }
    const poll = () => {
      if (this.prog !== prog || gl.isContextLost()) return // disposed, or rebuilt once the lost context is back
      if (
        parallel &&
        !(gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR) && programsDone(gl, [this.diskPending]))
      ) {
        this.initRaf = requestAnimationFrame(poll)
        return
      }
      try {
        this.finishInit(prog)
      } catch (e) {
        console.warn('[black hole] shader failed, using fallback', e)
        this.opts.onFail?.()
        return
      }
      start()
    }
    if (parallel) this.initRaf = requestAnimationFrame(poll)
    else {
      this.finishInit(prog) // no extension: compile status is read now (and a failure throws to create())
      start()
    }
  }

  /** Paints the disk's fine structure into a texture. Throws if it cannot: without it there is no disk to show. */
  private paintDisk() {
    const { gl, diskPending } = this
    this.diskPending = null
    const prog = diskPending && finishProgram(gl, diskPending, 'BlackHoleRenderer')
    if (!prog) throw new Error('disk detail shader failed')
    const w = this.opts.coarsePointer ? 1024 : 2048
    const h = w / 2
    const tex = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(w) + 1, gl.RGBA8, w, h)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic') // the disk is seen at a slant
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    const fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.viewport(0, 0, w, h)
    gl.useProgram(prog)
    gl.uniform2f(gl.getUniformLocation(prog, 'uSize'), w, h)
    const loc = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fbo)
    gl.deleteProgram(prog)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.activeTexture(gl.TEXTURE0)
    this.diskTex = tex
  }

  private async buildSky() {
    const { gl } = this
    const buf = this.buf
    try {
      const large = !this.opts.coarsePointer && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096
      const { photo, stars } = await loadSky(large) // phones get the small photo: it takes a quarter of the memory
      if (this.buf !== buf || !this.prog || this.lost) return photo.close() // disposed or rebuilt meanwhile
      const texture = (filter: number) => {
        const tex = gl.createTexture()!
        gl.activeTexture(gl.TEXTURE2)
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        return tex
      }
      const photoTex = texture(gl.LINEAR_MIPMAP_LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, photo)
      gl.generateMipmap(gl.TEXTURE_2D)
      const sharp = gl.getExtension('EXT_texture_filter_anisotropic') // lensing stretches the photo a lot
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4)
      photo.close()
      const starTex = texture(gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, STARS_W, STARS_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, stars)
      gl.activeTexture(gl.TEXTURE0)
      this.sky = { photo: photoTex, stars: starTex, since: performance.now() }
      this.touch()
      this.requestDraw()
    } catch (e) {
      console.warn('[black hole] sky photo unavailable', e)
    }
  }

  /** 0..1: the sky fades in while the scene is live; still pictures have it at once. */
  private skyOn(): number {
    if (!this.sky) return 0
    return this.running && !this.opts.reducedMotion
      ? Math.min(1, (performance.now() - this.sky.since) / SKY_FADE_MS)
      : 1
  }

  /** Reads the compile/link result and sets up what needs a linked program: uniforms, the triangle, the attribute. */
  private finishInit(prog: WebGLProgram) {
    const gl = this.gl
    const shaders = this.shaders
    this.shaders = []
    const ok =
      shaders.every((s) => gl.getShaderParameter(s, gl.COMPILE_STATUS)) && gl.getProgramParameter(prog, gl.LINK_STATUS)
    const log = ok
      ? ''
      : (shaders.map((s) => gl.getShaderInfoLog(s)).find(Boolean) ?? gl.getProgramInfoLog(prog) ?? 'shader failed')
    for (const s of shaders) gl.deleteShader(s) // the linked program keeps what it needs
    if (!ok) {
      gl.deleteProgram(prog)
      this.prog = null
      throw new Error(log)
    }
    gl.useProgram(prog)
    for (const n of UNIFORMS) this.u[n] = gl.getUniformLocation(prog, n)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW) // one big triangle
    this.paintDisk()
    const loc = gl.getAttribLocation(prog, 'aPos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  }

  /** Builds the post-processing passes (small shaders). If that fails the picture is simply drawn straight to the canvas. */
  private buildPost() {
    try {
      this.post = new PostFX(this.gl)
    } catch (e) {
      console.warn('[black hole] post-processing unavailable', e)
      this.post = null
    }
    if (this.view) this.resize() // the canvas size depends on whether post-processing is on
  }

  /**
   * Post-processing is on for the live scene (except reduced motion, whose still pictures stay exactly as they were
   * unless Cinema is raised) and for saved pictures too, so a photo has the same bloom as the screen (the 4-pass
   * supersampling is separately gated on high quality in `draw`).
   */
  private usePost(): boolean {
    if (!this.post) return false
    if (this.opts.exact) return this.cinema > 0 || this.quality === 'high'
    return !(this.opts.reducedMotion && this.cinema === 0)
  }

  /** Starts compiling and linking; the result is read later in finishInit. */
  private link(vs: string, fs: string) {
    const gl = this.gl
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      this.shaders.push(s)
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs))
    gl.linkProgram(p)
    return p
  }

  /** Phones drop GL contexts when backgrounded. preventDefault() tells the browser we will restore it. */
  private onLost = (e: Event) => {
    e.preventDefault()
    this.lost = true
    cancelAnimationFrame(this.raf)
  }

  private onRestored = () => {
    this.lost = false // draw() still waits for `ready`, which initGL sets (now, or after the background compile)
    try {
      this.initGL()
    } catch (e) {
      // Stay "lost" so nothing draws with dead GL handles, and let the page swap in the fallback.
      console.warn('[black hole] could not restore context', e)
      this.lost = true
      this.opts.onFail?.()
    }
  }

  // ---------- public API ----------

  /**
   * 'auto' (default), 'high': native resolution plus 2x2 supersampling once the camera has rested a moment, or 'low':
   * the battery saver.
   */
  setQuality(q: Quality) {
    if (q !== this.quality) {
      this.refineOff = false // choosing again is a fresh try
      this.refineSlow = 0
      const low = q === 'low'
      this.maxScale = low ? saverCeiling(this.dpr) : scaleCeiling(this.dpr)
      this.scale = Math.min(this.scale, this.maxScale) // leaving the saver, the governor climbs back up
      this.frameBudget = low || this.opts.coarsePointer ? 1000 / 30 : 1000 / 60
      this.frameTimes = []
    }
    this.quality = q
    this.touch()
    if (this.view) this.resize()
    this.requestDraw()
  }

  /** Film look 0..1: strength of the bloom glow and (in the shader, when it supports it) the cinematic disk. */
  setCinema(v: number) {
    this.cinema = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))
    this.touch()
    if (this.view) this.resize()
    this.requestDraw()
  }

  /** Something on screen changed: restart the resting timer and the supersampling. */
  private touch() {
    this.lastMoveAt = performance.now()
    this.accumN = 0
  }

  /** New framing after a resize. */
  setView(view: View, cssW: number, cssH: number) {
    this.touch()
    this.view = view
    this.cssW = Math.max(1, cssW)
    this.cssH = Math.max(1, cssH)
    this.resize()
    this.requestDraw()
  }

  /** Where the camera should go. `immediate` skips the easing (e.g. on first mount). */
  setOrbit(o: Orbit, immediate = false) {
    this.target = { ...o }
    this.touch()
    if (immediate) this.orbit = { ...o }
    this.requestDraw()
  }

  /** 0 = light travels straight, 1 = real bending. Glides to the new value unless `immediate`. */
  setGravity(g: number, immediate = false) {
    this.gravityTarget = Math.min(1, Math.max(0, g))
    this.touch()
    if (immediate) this.gravity = this.gravityTarget
    this.requestDraw()
  }

  /** 0 = no Doppler beaming (the disk looks even all round), 1 = real. Glides unless `immediate`. */
  setDoppler(d: number, immediate = false) {
    this.dopplerTarget = Math.min(1, Math.max(0, d))
    this.touch()
    if (immediate) this.doppler = this.dopplerTarget
    this.requestDraw()
  }

  /** Called with the phase while the star show runs, and with null and how it ended when it is over. */
  setStarListener(cb: StarListener | null) {
    this.starListener = cb
  }

  /** The camera's next moves are the show's own slow glide (true) or answer the visitor directly (false). */
  setGlide(on: boolean) {
    if (on === this.gliding) return
    this.gliding = on
    this.glideVel = STILL
    const { orbit: o, target: t } = this
    this.lag = on ? STILL : { az: wrapAngle(o.az - t.az), el: o.el - t.el, dist: o.dist - t.dist }
  }

  /** Starts compiling the star copy of the scene shader in the background (glCompile.ts). It takes seconds. */
  private compileStar() {
    if (this.lost || this.starProg || this.starPending) return
    this.starPending = this.startCopy('STAR')
  }

  /** Starts compiling the scene shader with `#define name` in it. */
  private startCopy(name: string) {
    return startProgram(this.gl, name.toLowerCase(), VERT, fragSrc.replace('\n', `\n#define ${name}\n`), (p) =>
      this.gl.bindAttribLocation(p, 0, 'aPos'),
    )
  }

  /** Gets everything the star show draws with ready: its shader and the gas map. */
  private buildStar(data: TdeData) {
    if (this.lost) return
    this.compileStar()
    this.gas ??= new GasMap(this.gl, data, this.opts.coarsePointer)
  }

  /** True once the star can be drawn. Ends the run if this device turns out not to manage it. */
  private starReady(): boolean {
    const { gl, starPending } = this
    if (starPending && programsDone(gl, [starPending])) {
      this.starPending = null
      this.starProg = finishProgram(gl, starPending, 'BlackHoleRenderer')
      if (this.starProg)
        for (const n of [...UNIFORMS, ...STAR_UNIFORMS]) this.su[n] = gl.getUniformLocation(this.starProg, n)
    }
    const gasReady = !!this.gas?.poll()
    return gasReady && !!this.starProg
  }

  /**
   * Start the "Feed it a star" show (or, under reduced motion, step to the next still picture; after the last one the
   * effect clears). Starting again while it runs restarts it. The recording is downloaded on the first run.
   */
  feedStar() {
    this.endFall('stopped')
    this.home = null
    if (this.opts.reducedMotion && ++this.stillIdx >= STAR_STILLS.length) return this.endStar('finished')
    const show = this.opts.reducedMotion ? STAR_STILLS[this.stillIdx] : 0
    const id = ++this.runId
    this.tail = null
    this.setStarPhase(phaseAt(show)) // at once, so the button and caption react before the download is done
    this.compileStar()
    loadTde().then(
      (data) => {
        if (id !== this.runId) return
        this.tde = data
        this.buildStar(data)
        this.show = show
        this.showLast = 0
        this.touch()
        this.requestDraw()
      },
      (e: unknown) => {
        if (id !== this.runId) return
        console.warn('[black hole] star recording unavailable', e)
        this.endStar('failed')
      },
    )
  }

  stopStar() {
    this.endStar('stopped')
  }

  private endStar(end: StarEnd) {
    this.runId++
    if (this.show !== null && this.tde && this.running) {
      const s = stateAt(this.tde.header, this.show)
      this.tail = { on: s.disk, gain: s.gain }
    }
    this.show = null
    this.stillIdx = -1
    this.touch()
    if (this.starPhase !== null) {
      this.starPhase = null
      this.starListener?.(null, end)
    }
    this.requestDraw()
  }

  private starFailed(): boolean {
    return (!this.starProg && !this.starPending) || !this.gas?.ok
  }

  private setStarPhase(p: StarPhase) {
    if (p === this.starPhase) return
    this.starPhase = p
    this.starListener?.(p)
  }

  /** Called when the fall's phase changes and with the distance about 10 times a second; null when it is over. */
  setFallListener(cb: FallListener | null) {
    this.fallListener = cb
  }

  private compileFall() {
    if (!this.lost && !this.fallProg) this.fallPending ??= this.startCopy('FALL')
  }

  /** True once the fall can be drawn. */
  private fallReady(): boolean {
    const { gl, fallPending } = this
    if (fallPending && programsDone(gl, [fallPending])) {
      this.fallPending = null
      this.fallProg = finishProgram(gl, fallPending, 'BlackHoleRenderer')
      if (this.fallProg)
        for (const n of [...UNIFORMS, ...FALL_UNIFORMS]) this.fu[n] = gl.getUniformLocation(this.fallProg, n)
    }
    return !!this.fallProg
  }

  /**
   * Start "Fall in" (or, under reduced motion, step to the next still picture; after the last one it is over). Starting
   * again while it runs restarts it.
   */
  startFall() {
    if (this.starPhase !== null) this.endStar('stopped')
    if (this.opts.reducedMotion && ++this.stillIdx >= FALL_STILLS.length) return this.endFall('finished')
    this.fall = this.opts.reducedMotion ? FALL_STILLS[this.stillIdx] : 0
    if (!this.opts.reducedMotion) this.fallFrom = null
    this.home = null
    this.showLast = 0
    this.fallPhase = null
    this.tellFall() // at once, so the button and caption react before the shader is ready
    this.compileFall()
    this.touch()
    this.requestDraw()
  }

  stopFall() {
    this.endFall('stopped')
  }

  private endFall(end: StarEnd) {
    if (this.fall === null) return
    if (this.running && this.fallFrom && this.fallProg)
      this.home = { show: this.fall, from: this.fallFrom, t: end === 'finished' ? DIM : 0 }
    this.fall = null
    this.fallFrom = null
    this.fallPhase = null
    this.stillIdx = -1
    this.touch()
    this.fallListener?.(null, end)
    this.requestDraw()
  }

  /** Look around while falling [rad]: right and up are positive. Added to where the show looks by itself. */
  turnLook(dYaw: number, dPitch: number) {
    if (!this.fallFrom) return
    const pitch = Math.min(EL_LIMIT, Math.max(-EL_LIMIT, this.turnTarget.pitch + dPitch))
    this.turnTarget = { yaw: this.turnTarget.yaw + dYaw, pitch }
    this.requestDraw()
  }

  /** Look where the show looks again. */
  resetLook() {
    this.turn = { ...this.turn, yaw: wrapAngle(this.turn.yaw) } // the short way back
    this.turnTarget = AHEAD
    this.requestDraw()
  }

  private fallAt(show: number, from: Orbit, turn?: Turn): FallView {
    return fallView(show, from, this.view?.tanHalf ?? 1, this.cssW / this.cssH, turn)
  }

  private tellFall(now = performance.now()) {
    if (this.fall === null) return
    const phase = fallPhaseAt(this.fall)
    if (phase === this.fallPhase && now - this.fallTold < 100) return
    this.fallPhase = phase
    this.fallTold = now
    this.fallListener?.({ phase, r: this.fallAt(this.fall, this.fallFrom ?? this.orbit).orbit.dist })
  }

  /** What the falling camera sees now, or null for the usual scene: no fall, or not ready yet. */
  private fallInputs(): FallView | null {
    if (this.home && this.fallProg) {
      const { show, from, t } = this.home
      const v = t < DIM ? this.fallAt(show, from, this.turn) : this.fallAt(0, this.orbit)
      return { ...v, fade: v.fade * (t < DIM ? 1 - t / DIM : (t - DIM) / BRIGHTEN) }
    }
    if (this.fall === null) return null
    if (!this.fallReady()) {
      if (!this.fallPending) this.endFall('failed')
      else this.requestDraw() // still compiling: a still scene redraws when it is ready
      return null
    }
    if (!this.fallFrom) {
      // The fall has real gravity and the everyday disk: let the usual scene get there first, so nothing jumps.
      if (this.gravity !== 1 || this.tail) return null
      this.fallFrom = { ...this.orbit }
      this.turn = this.turnTarget = AHEAD
    }
    const v = this.fallAt(this.fall, this.fallFrom, this.turn)
    return this.opts.exact ? { ...v, fade: 1 } : v // a saved picture is never caught fading to black
  }

  /** The strength of gravity to ease to: always real for the fall, else the visitor's. */
  private gravityGoal = () => (this.fall !== null || this.home ? 1 : this.gravityTarget)

  play() {
    if (this.opts.reducedMotion || this.running) return
    this.running = true
    this.showLast = 0 // a paused run resumes without a jump (the first frame back has dt = 0)
    this.lastDraw = 0
    if (!this.lost) this.raf = requestAnimationFrame(this.tick)
  }

  pause() {
    this.tail = null
    this.home = null
    // A run is paused with the loop, not cut short: its clock only advances in tick(), and play() restarts the dt.
    this.running = false
    cancelAnimationFrame(this.raf)
    this.accumOn = false // single still frames from here on, until the loop runs again
    this.accumN = 0
    if (this.sustained) {
      try {
        localStorage.setItem(SPEED_KEY, String(Math.round(this.sustained)))
      } catch {
        /* storage blocked: the governor just starts from the default next time */
      }
    }
  }

  /**
   * Saves what the camera, gravity and Doppler sliders show right now as a PNG of exactly width x height pixels.
   * It uses a second renderer on a throw-away canvas (so the live scene, its quality governor and its size are
   * untouched), draws one frame at full quality, and releases that GL context straight away. Returns null if WebGL or
   * the shader is unavailable. The disk is shown in its still pose (as with reduced motion), so the picture is repeatable.
   */
  async snapshot(width: number, height: number): Promise<Blob | null> {
    const cv = document.createElement('canvas')
    const { orbit, show, tde, turn, home } = this // what is on screen now: the show runs on while the shaders below compile
    const fading = home && home.t < DIM ? home : null // a fall that was just stopped is still in view
    const fall = fading?.show ?? this.fall
    const fallFrom = fading?.from ?? this.fallFrom
    let failed = false
    const r = BlackHoleRenderer.create(cv, {
      reducedMotion: true,
      coarsePointer: this.opts.coarsePointer,
      exact: true,
      onFail: () => (failed = true),
    })
    if (!r) return null
    try {
      r.setQuality(this.quality) // a saved picture takes the high-quality path (supersampled) when that mode is on
      r.setCinema(this.cinema)
      r.setOrbit(orbit, true)
      r.setGravity(this.gravityTarget, true)
      r.setDoppler(this.dopplerTarget, true)
      r.setView(computeView(width, height, 'sandbox'), width, height)
      // The shader may still be compiling in the background: wait for it (up to about 8 s).
      // (polled by time, not by animation frames: frames stop in a hidden tab)
      let deadline = performance.now() + 8000
      while (!r.ready && !failed && performance.now() < deadline) await new Promise((res) => setTimeout(res, 50))
      if (!r.ready || failed || r.lost) return null
      await Promise.race([r.skyLoad, new Promise((res) => setTimeout(res, 4000))]) // better without the sky than no picture
      deadline = performance.now() + 8000
      r.orbit = { ...r.target }
      r.gravity = r.gravityTarget
      r.doppler = r.dopplerTarget
      if (show !== null && tde) {
        r.tde = tde
        r.buildStar(tde)
        while (!r.starReady() && !r.starFailed() && performance.now() < deadline)
          await new Promise((res) => setTimeout(res, 50))
        if (!r.starReady()) return null // better no picture than one without the star
        r.show = show
      }
      if (fall !== null && fallFrom) {
        r.compileFall()
        while (!r.fallReady() && r.fallPending && performance.now() < deadline)
          await new Promise((res) => setTimeout(res, 50))
        if (!r.fallProg) return null
        Object.assign(r, { fall, fallFrom, turn })
      }
      r.draw(14)
      if (r.gl.isContextLost() || r.lost) return null // the GPU gave up on the big frame: say so rather than save a blank picture
      // toBlob copies the canvas as it is at the moment of the call, so it must follow draw() in the same task.
      return await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'))
    } finally {
      r.dispose()
      r.gl.getExtension('WEBGL_lose_context')?.loseContext() // a fresh canvas, so it is safe to free the context now
    }
  }

  dispose() {
    this.pause()
    this.post?.dispose()
    this.post = null
    this.runId++ // a download still under way has nowhere to go
    for (const p of [this.starPending, this.fallPending, this.diskPending]) {
      for (const sh of p?.shaders ?? []) this.gl.deleteShader(sh)
      if (p) this.gl.deleteProgram(p.program)
    }
    this.starPending = this.fallPending = this.diskPending = null
    this.gl.deleteTexture(this.diskTex)
    this.diskTex = null
    this.gl.deleteProgram(this.starProg)
    this.gl.deleteProgram(this.fallProg)
    this.starProg = this.fallProg = null
    this.fall = null
    this.gas?.dispose()
    this.gas = null
    cancelAnimationFrame(this.pendingDraw)
    cancelAnimationFrame(this.initRaf)
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
    // Don't force-lose the context: React StrictMode/HMR re-mount on the same <canvas>, and getContext()
    // would hand back the lost context, so the second mount would show the fallback.
    for (const s of this.shaders) this.gl.deleteShader(s)
    if (this.sky) for (const t of [this.sky.photo, this.sky.stars]) this.gl.deleteTexture(t)
    this.sky = null
    this.gl.deleteBuffer(this.buf)
    this.gl.deleteProgram(this.prog)
    this.prog = null // also stops a pending compile poll
  }

  // ---------- drawing ----------

  /**
   * When the loop isn't running (paused, or reduced motion), draw one frame on the next animation frame.
   * Reduced-motion users still get a working camera and slider; the disk just doesn't swirl.
   */
  private requestDraw() {
    if (this.running || this.lost) return
    cancelAnimationFrame(this.pendingDraw)
    this.pendingDraw = requestAnimationFrame(() => {
      this.orbit = { ...this.target } // no easing between still frames
      this.gravity = this.gravityGoal()
      this.turn = this.turnTarget
      this.doppler = this.dopplerTarget
      this.draw(this.opts.reducedMotion ? 14 : (performance.now() - this.start) / 1000)
    })
  }

  private resize() {
    if (!this.sized) {
      // First size: start where this device ended up last time, or at a safe middle on a first visit.
      this.sized = true
      if (this.sustained) {
        this.scale = Math.min(this.maxScale, Math.max(MIN_SCALE, Math.sqrt(this.sustained / (this.cssW * this.cssH))))
      }
    }
    // With post-processing the canvas is always native size (the final pass upscales and sharpens into it) and the scene
    // is drawn at the render scale inside a texture; without it the canvas itself is the render size, as it always was.
    const s = this.usePost() ? (this.opts.exact ? 1 : this.dpr) : this.opts.exact ? 1 : this.scale
    const w = Math.max(1, Math.round(this.cssW * s))
    const h = Math.max(1, Math.round(this.cssH * s))
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
  }

  private draw(t: number) {
    const v = this.view
    if (!v || this.lost || !this.ready) return
    const gl = this.gl
    const post = this.usePost() ? this.post : null
    const high = this.quality === 'high'
    // Render size: the canvas itself, or (post-processing) the render scale inside a native-size texture. A resting
    // high-quality picture is drawn at native resolution.
    let { width: w, height: h } = this.canvas
    let rs = this.opts.exact ? 1 : this.scale
    if (post) {
      post.resize(w, h)
      if (this.accumOn) rs = this.opts.exact ? 1 : this.dpr
      w = Math.min(w, Math.max(1, Math.round(this.cssW * rs)))
      h = Math.min(h, Math.max(1, Math.round(this.cssH * rs)))
    }
    this.rw = w
    this.rh = h
    // Saved pictures are supersampled with 4 samples in one go; the live scene refines one sample per frame.
    const passes = post && this.opts.exact && high ? 4 : 1
    const fall = this.fallInputs()
    const star = fall ? null : this.starInputs()
    for (let i = 0; i < passes; i++) {
      const accum = passes > 1 || (!!post && this.accumOn)
      const n = passes > 1 ? i : this.accumN
      const [jx, jy] = accum ? jitter(n) : [0, 0] // sub-pixel shift of the picture (render pixels)
      if (post) post.beginScene(w, h, accum ? accumWeight(n) : 1)
      else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, w, h)
      }
      this.drawScene(t, w, h, jx, jy, star, fall)
      if (passes > 1) gl.finish() // keep each heavy pass a separate GPU job
    }
    if (post) {
      const bp = bloomParams(this.cinema)
      const upscaled = !this.opts.exact && !this.accumOn && !isNativeScale(rs, this.dpr)
      post.present({
        renderW: w,
        renderH: h,
        outW: this.canvas.width,
        outH: this.canvas.height,
        bloom: bp.strength,
        threshold: bp.threshold,
        sharpen: upscaled ? SHARPEN : 0, // already native (or supersampled): nothing to sharpen
      })
      if (this.accumOn) this.accumN++
    }
  }

  /**
   * What the star copy of the shader should show now (and the gas map painted for it), or null to use the plain shader:
   * no show, or its shaders are still compiling.
   */
  private starInputs() {
    if (this.show === null) {
      if (!this.tail || !this.starProg) return null
      return {
        body: 0,
        gas: 0,
        disk: this.tail.on,
        gain: this.tail.gain,
        r: 0,
        a: 0,
        dir: 0,
        long: 1,
        wide: 1,
        high: 1,
        skew: 0,
      }
    }
    if (!this.tde) return null
    if (!this.starReady()) {
      if (this.starFailed()) this.endStar('failed')
      else this.requestDraw() // still compiling: a paused or still scene redraws when it is ready
      return null
    }
    const s = stateAt(this.tde.header, this.show)
    this.gas!.paint(simTimeAt(this.show))
    // the map has its own vertex array; the scene's triangle lives in the default one
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buf)
    return s
  }

  /** One pass of the scene shader into whatever framebuffer is bound (size w x h; the picture shifted by jx, jy pixels). */
  private drawScene(
    t: number,
    w: number,
    h: number,
    jx: number,
    jy: number,
    star: ShowState | null,
    fall: FallView | null,
  ) {
    const v = this.view!
    const { orbit, tanHalf } = fall ?? { orbit: this.orbit, tanHalf: v.tanHalf }
    const gl = this.gl
    const k = w / this.cssW
    const u = fall ? this.fu : star ? this.su : this.u
    gl.useProgram(fall ? this.fallProg : star ? this.starProg : this.prog)
    gl.uniform2f(u.uResolution!, w, h)
    gl.uniform2f(u.uCenter!, v.cx * k + jx, (this.cssH - v.cy) * k + jy)
    gl.uniform1f(u.uTanHalf!, tanHalf)
    gl.uniform1f(u.uTime!, t)
    gl.uniform1f(u.uDist!, orbit.dist)
    gl.uniform1f(u.uElev!, orbit.el)
    gl.uniform1f(u.uAzim!, orbit.az)
    gl.uniform1f(u.uGravity!, fall ? 1 : this.gravity)
    gl.uniform1f(u.uDoppler!, this.doppler)
    gl.uniform1i(u.uSteps!, this.steps)
    if (u.uCinema) gl.uniform1f(u.uCinema, this.cinema) // absent until the shader declares it
    gl.uniform1f(u.uPixelAngle!, (2 * tanHalf) / h) // radians per render pixel: stars sized in pixels
    gl.uniform1f(u.uGrain!, this.opts.reducedMotion ? 0.03 : 0.05)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.sky?.photo ?? null)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.sky?.stars ?? null)
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, this.diskTex)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(u.uDisk!, 4)
    gl.uniform1i(u.uSky!, 2)
    gl.uniform1i(u.uStars!, 3)
    gl.uniform1f(u.uSkyOn!, this.skyOn())
    if (fall) {
      const { fu } = this
      gl.uniformMatrix3fv(fu.uLook!, false, fall.look)
      gl.uniform1f(fu.uFallB!, fall.speed)
      gl.uniform1f(fu.uFallFade!, fall.fade)
    }
    if (star) {
      const { su } = this
      const at = sceneAngle(star.a)
      const dir = sceneAngle(star.dir)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.gas?.texture ?? null)
      gl.uniform1i(su.uGas!, 0)
      gl.uniform1f(su.uGasSpan!, GAS_SPAN)
      gl.uniform1f(su.uGasOn!, star.gas)
      gl.uniform1f(su.uDiskOn!, star.disk)
      gl.uniform1f(su.uDiskGain!, star.gain)
      gl.uniform3f(su.uStarPos!, star.r * Math.cos(at), 0, star.r * Math.sin(at))
      gl.uniform2f(su.uStarDir!, Math.cos(dir), Math.sin(dir))
      gl.uniform4f(su.uStarSize!, star.long, star.wide, star.high, Math.min(0.7, Math.max(0, star.skew)))
      gl.uniform1f(su.uStarOn!, star.body)
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (star) gl.bindTexture(gl.TEXTURE_2D, null)
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    // 30 fps cap on touch devices and in the battery saver: skip frames that arrive too early (small slack for timer jitter).
    if (this.lastDraw && now - this.lastDraw < this.frameBudget - 4) return
    const dtMs = this.lastDraw ? now - this.lastDraw : 0
    this.lastDraw = now
    // Is anything still changing? High quality only refines a picture that has rested for REST_MS.
    const moving =
      !orbitsClose(this.orbit, this.target) ||
      this.gravity !== this.gravityGoal() ||
      this.doppler !== this.dopplerTarget ||
      this.tail !== null ||
      (this.sky !== null && this.skyOn() < 1) ||
      this.fall !== null ||
      this.home !== null ||
      this.show !== null // a run changes every frame, and its gas must not be averaged into a refined picture
    if (moving) this.touch()
    const wasAccum = this.accumOn
    // A native-resolution frame on a weak GPU can take seconds and freeze the whole page. If two refinement frames in a
    // row are slower than REFINE_SLOW_MS, give up refining here (the normal picture stays) rather than lock the page.
    if (wasAccum && dtMs > REFINE_SLOW_MS) {
      if (++this.refineSlow >= 2) this.refineOff = true
    } else if (wasAccum) this.refineSlow = 0
    this.accumOn =
      this.quality === 'high' &&
      !this.refineOff &&
      !this.opts.reducedMotion &&
      !this.opts.exact &&
      this.usePost() &&
      now - this.lastMoveAt >= REST_MS
    if (!this.accumOn) this.accumN = 0
    else if (!wasAccum) this.accumN = 0 // start a fresh average
    // Refinement frames are heavier by design: don't let them make the governor shrink the render scale.
    if (this.accumOn) this.frameTimes = []
    else if (dtMs && !wasAccum) this.adapt(dtMs)
    if (!orbitsClose(this.orbit, this.target)) {
      const dt = dtMs / 1000
      if (this.gliding) {
        const next = glideTowards(this.orbit, this.target, this.glideVel, dt, GLIDE)
        this.orbit = next.orbit
        this.glideVel = next.vel
      } else {
        // anything the visitor does is answered at once
        this.lag = stepTowards(this.lag, STILL, dt, CATCH_UP)
        const { target: t, lag } = this
        this.orbit = stepTowards(
          this.orbit,
          { az: t.az + lag.az, el: t.el + lag.el, dist: t.dist + lag.dist },
          dt,
          EASE,
        )
      }
    }
    // Same frame-rate independent easing as the camera for the two strength sliders; snap when close.
    const f = 1 - Math.exp(-8 * Math.min(dtMs / 1000, 0.1))
    this.gravity = easeScalar(this.gravity, this.gravityGoal(), f)
    this.doppler = easeScalar(this.doppler, this.dopplerTarget, f)
    if (this.tail) {
      const f = Math.exp(-dtMs / (this.fall === null ? 700 : 150)) // a waiting fall needs the everyday disk soon
      this.tail = { on: 1 - (1 - this.tail.on) * f, gain: 1 + (this.tail.gain - 1) * f }
      if (Math.abs(this.tail.gain - 1) + Math.abs(1 - this.tail.on) < 0.004) this.tail = null
    }
    if (this.show !== null && this.starReady()) {
      // Real seconds since the previous frame (0 on the first, capped so a stalled tab does not jump the show).
      this.show += this.showLast ? Math.min(0.1, (now - this.showLast) / 1000) : 0
      this.showLast = now
      if (this.show >= SHOW_SECONDS) this.endStar('finished')
      else this.setStarPhase(phaseAt(this.show))
    }
    if (this.home && (this.home.t += Math.min(0.1, dtMs / 1000)) >= DIM + BRIGHTEN) this.home = null
    if (!this.fallFrom) this.tellFall(now) // still waiting to start: the camera may be on its way back from the star show
    if (this.fall !== null && this.fallFrom && this.fallReady()) {
      const dt = this.showLast ? Math.min(0.1, (now - this.showLast) / 1000) : 0
      this.showLast = now
      this.fall += dt
      const k = 1 - Math.exp(-dt * (this.turnTarget === AHEAD ? LOOK_BACK : EASE))
      const { turn, turnTarget: to } = this
      this.turn = { yaw: turn.yaw + (to.yaw - turn.yaw) * k, pitch: turn.pitch + (to.pitch - turn.pitch) * k }
      if (this.fall >= FALL_SECONDS) this.endFall('finished')
      else this.tellFall(now)
    }
    this.draw((now - this.start) / 1000)
  }

  /**
   * Quality governor. Compares the average frame time with the budget:
   *  slower than 1.45× budget → shrink the render scale (fewer pixels to trace)
   *  within 1.11× budget      → grow it back (we're keeping up with the display)
   * The first decision comes after 8 frames so a slow phone gets sharp-enough settings quickly.
   */
  private adapt(dtMs: number) {
    this.frameTimes.push(dtMs)
    if (this.frameTimes.length < (this.firstAdapt ? 8 : 24)) return
    this.firstAdapt = false
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
    this.frameTimes = []
    this.fps = 1000 / avg
    const before = this.scale
    const px = this.rw * this.rh // pixels the scene was actually traced at
    if (avg > this.frameBudget * 1.45) {
      this.scale = Math.min(this.maxScale, Math.max(MIN_SCALE, this.scale * 0.82)) // never above the ceiling
      if (this.quality !== 'low') this.sustained = px * 0.82 // what the saver draws says nothing about this device's speed
    } else if (avg < this.frameBudget * 1.11) {
      this.scale = Math.min(this.maxScale, this.scale * 1.1)
      if (this.quality !== 'low') this.sustained = Math.max(this.sustained, px)
    }
    if (this.scale !== before) this.resize()
    showHud(
      `${this.rw}x${this.rh} px (canvas ${this.canvas.width}x${this.canvas.height})  q ${this.quality}  scale ${this.scale.toFixed(2)}/${this.maxScale.toFixed(2)}
` +
        `css ${Math.round(this.cssW)}x${Math.round(this.cssH)}  dpr ${devicePixelRatio}  steps ${this.steps}
` +
        `${this.fps.toFixed(0)} fps (target ${(1000 / this.frameBudget).toFixed(0)})`,
    )
  }
}

/** Move `cur` a fraction `f` of the way to `target`, landing exactly once it is close. */
function easeScalar(cur: number, target: number, f: number): number {
  if (cur === target) return cur
  const next = cur + (target - cur) * f
  return Math.abs(target - next) < 1e-3 ? target : next
}
