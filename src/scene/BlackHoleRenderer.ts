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
 *  - the optional "Feed it a star" effect (feedStar): runs a TdeController (the particle simulation) and draws its gas
 *    as glow sprites (tde/ParticleLayer) plus the star's own disc (StarLayer) while the star is still whole
 *  - the picture-quality pipeline (see postfx.ts and quality.ts): render scale up to native, high-quality supersampling
 *    when the camera rests, a bloom glow driven by setCinema, and a contrast-adaptive sharpen at native resolution
 */

import fragSrc from './blackhole.frag.glsl?raw'
import { DEFAULT_ORBIT, orbitsClose, stepTowards, type Orbit } from './camera'
import { showHud } from './hud'
import { PostFX } from './postfx'
import { StarLayer } from './StarLayer'
import { holeHalo, projectStar, STAR_RADIUS } from './starPlacement'
import { REST_MS, accumWeight, bloomParams, isNativeScale, jitter, nativeDpr, scaleCeiling } from './quality'
import { STAR_STILLS, diskGainFromFlare, stepFlare, stillDiskGain, type StarPhase } from './starFeed'
import { bentProject } from './tde/bendTable'
import { ParticleLayer, buildInstances, shadowRadiusPx, type BuildOptions } from './tde/ParticleLayer'
import { TdeController, type TdeFrame } from './tde/tdeController'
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
  'uBlobN', // the shader's old blob star: always 0 now (the star is drawn as particles, see ParticleLayer)
  'uDiskGain',
  'uCinema', // film look 0..1; the shader may not have it (yet), so the location can be null
] as const

type Options = {
  reducedMotion: boolean
  coarsePointer: boolean
  /** Called if a lost GL context can't be rebuilt, so the page can show the static fallback. */
  onFail?: () => void
  /** Render at exactly the requested pixel size (no quality scaling) with the full step count: used for saved pictures. */
  exact?: boolean
}

/** 'auto' adapts to the device; 'high' renders native resolution and supersamples edges while the camera rests. */
export type Quality = 'auto' | 'high'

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

  // "Feed it a star": the star's disc and the gas particles are flat layers drawn after the scene, before post-processing
  private starLayer: StarLayer | null = null // null until built, or if its shader failed
  private starTried = false // the star shader is compiled on the first star draw, never for pages that do not show one
  private particles: ParticleLayer | null = null // the same, for the gas sprites
  private particlesTried = false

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

  // "Feed it a star": the simulation and the frame being shown
  private tde: TdeController | null = null
  private tdeLive = false // animated run: tick() advances the simulation (false for reduced-motion stills and paused scenes)
  private tdeLast = 0 // rAF time of the previous advance (0 = none yet: the first frame starts the clock)
  private frame: TdeFrame | null = null // what is drawn; null = no star
  private stillIdx = -1 // reduced motion: which still is showing; -1 = none
  private flare = 0 // the disk-flare "excess" (see starFeed.stepFlare)
  private lastConsumed = 0
  private lastT = 0
  private diskGain = 1
  private gainTail = false // after a finished run: the disk brightness eases back to 1 instead of snapping
  private starPhase: StarPhase | null = null
  private starListener: ((phase: StarPhase | null, finished: boolean) => void) | null = null

  // quality governor
  private scale: number
  private readonly maxScale: number
  private readonly steps: number
  private readonly frameBudget: number // ms per frame we aim for (16.7 at 60 fps, 33.3 at the 30 fps cap)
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
    this.starLayer = null
    this.starTried = false // build the star and the gas again (lazily) after a context restore
    this.particles = null
    this.particlesTried = false
    cancelAnimationFrame(this.initRaf)

    const prog = this.link(VERT, fragSrc)
    this.prog = prog
    this.buf = gl.createBuffer()

    // Browsers that offer KHR_parallel_shader_compile compile in the background; asking for the result right away
    // would stall the page for the whole compile (hundreds of ms on a phone). So poll for completion instead.
    const parallel = gl.getExtension('KHR_parallel_shader_compile')
    const start = () => {
      this.buildPost()
      this.ready = true
      cancelAnimationFrame(this.raf) // play() may already have started a loop while the compile was running
      if (this.running && !this.lost) this.raf = requestAnimationFrame(this.tick)
      else this.requestDraw()
    }
    const poll = () => {
      if (this.prog !== prog) return // disposed or rebuilt meanwhile
      if (parallel && !gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR)) {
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

  /** 'auto' (default) or 'high': native resolution plus 2x2 supersampling once the camera has rested a moment. */
  setQuality(q: Quality) {
    if (q !== this.quality) {
      this.refineOff = false // choosing again is a fresh try
      this.refineSlow = 0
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

  /**
   * Called with the current phase while the star effect runs, and with null when it ends. `finished` is true when it
   * ran to the end, false when it was cut short (Stop). Going off screen or hiding the tab pauses the run instead; it resumes on return.
   */
  setStarListener(cb: ((phase: StarPhase | null, finished: boolean) => void) | null) {
    this.starListener = cb
  }

  /**
   * Starts compiling the gas shaders (once). They compile in the background (glCompile.ts), so this never blocks; the
   * layer draws once it is ready, and a failed shader just means no gas.
   */
  private ensureParticles() {
    if (this.particles || this.particlesTried) return
    this.particlesTried = true
    try {
      this.particles = new ParticleLayer(this.gl)
    } catch (e) {
      console.warn('[black hole] particle layer unavailable', e)
    }
  }

  /** The same for the star disc. */
  private ensureStar() {
    if (this.starLayer || this.starTried) return
    this.starTried = true
    try {
      this.starLayer = new StarLayer(this.gl)
    } catch (e) {
      console.warn('[black hole] star layer unavailable', e)
    }
  }

  /**
   * Start the "Feed it a star" effect (or, under reduced motion, step to the next still picture: the stills are
   * STAR_STILLS, and after the last one the effect clears). Starting again while it runs restarts it.
   */
  feedStar() {
    if (this.opts.reducedMotion) {
      this.stillIdx++
      if (this.stillIdx >= STAR_STILLS.length) return this.stopStar(true)
      this.ensureParticles() // start the shader compiles now so the still is not delayed by them
      this.ensureStar()
      const ctl = (this.tde ??= new TdeController())
      const idx = this.stillIdx
      this.setStarPhase('approach') // the button and caption react at once; the picture follows when the still is ready
      // computed off the main thread (a still can take up to a second on a phone); ignore it if the user moved on
      void ctl.stillAtAsync(STAR_STILLS[idx]).then((f) => {
        if (this.tde !== ctl || this.stillIdx !== idx) return
        this.showFrame(f, true)
        this.requestDraw()
      })
      return
    }
    this.ensureParticles() // compile the gas and star shaders now, in the background, while the simulation precomputes
    this.ensureStar()
    this.tde?.dispose() // a restart: the previous controller (and its worker) goes first
    this.frame = null // and its picture, at once
    this.tde = new TdeController()
    this.tde.start()
    this.tdeLive = true
    this.tdeLast = 0 // the clock starts at the next drawn frame (see tick), so a paused scene does not lose time
    this.flare = 0
    this.lastConsumed = 0
    this.lastT = 0
    this.diskGain = 1
    this.touch()
    this.setStarPhase('approach') // at once, so the button and caption react before the first frame arrives
    if (!this.running) this.requestDraw() // paused: nothing advances, but show something
  }

  /** Remove the star and its gas and put the disk back to normal brightness. `finished`: it ran to the end. */
  stopStar(finished = false) {
    this.tde?.stop()
    this.tde?.dispose()
    this.tde = null
    this.tdeLive = false
    this.frame = null
    this.stillIdx = -1
    // A run that finished hands over to the plain disk: the flare eases out over about a second (see tick); anything
    // else (Stop, restart) goes back to normal at once.
    this.gainTail = finished && this.running && this.diskGain > 1.01
    if (!this.gainTail) this.diskGain = 1
    this.flare = 0
    this.touch()
    this.setStarPhase(null, finished)
    this.requestDraw()
  }

  private setStarPhase(p: StarPhase | null, finished = false) {
    if (p === this.starPhase) return
    this.starPhase = p
    this.starListener?.(p, finished)
  }

  /**
   * Take a new simulation frame to draw: update the disk flare from the mass consumed since the previous frame (a still
   * has no history, so it uses stillDiskGain) and tell the listener when the phase changes. 'done' ends the effect.
   */
  private showFrame(f: TdeFrame, still = false) {
    if (f.phase === 'done') return this.stopStar(true)
    this.frame = f
    if (still) this.diskGain = stillDiskGain(f.consumed, f.phase)
    else {
      this.flare = stepFlare(this.flare, f.consumed - this.lastConsumed, f.t - this.lastT)
      this.diskGain = diskGainFromFlare(this.flare)
    }
    this.lastConsumed = f.consumed
    this.lastT = f.t
    this.setStarPhase(f.phase as StarPhase) // 'done' returned above
  }

  play() {
    if (this.opts.reducedMotion || this.running) return
    this.running = true
    this.tdeLast = 0 // a paused run resumes without a jump (the first frame back has dt = 0)
    this.lastDraw = 0
    if (!this.lost) this.raf = requestAnimationFrame(this.tick)
  }

  pause() {
    this.gainTail = false
    if (!this.tdeLive) this.diskGain = 1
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
      r.setOrbit(this.target, true)
      r.setGravity(this.gravityTarget, true)
      r.setDoppler(this.dopplerTarget, true)
      r.setView(computeView(width, height, 'sandbox'), width, height)
      // The shader may still be compiling in the background: wait for it (up to about 8 s).
      // (polled by time, not by animation frames: frames stop in a hidden tab)
      const deadline = performance.now() + 8000
      while (!r.ready && !failed && performance.now() < deadline) await new Promise((res) => setTimeout(res, 50))
      if (!r.ready || failed || r.lost) return null
      r.orbit = { ...r.target }
      r.gravity = r.gravityTarget
      r.doppler = r.dopplerTarget
      r.frame = this.frame // the picture shows the star as it is on screen right now
      r.diskGain = this.diskGain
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
    this.starLayer?.dispose()
    this.starLayer = null
    this.particles?.dispose()
    this.particles = null
    this.tde?.dispose()
    this.tde = null
    cancelAnimationFrame(this.pendingDraw)
    cancelAnimationFrame(this.initRaf)
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
    // Don't force-lose the context: React StrictMode/HMR re-mount on the same <canvas>, and getContext()
    // would hand back the lost context, so the second mount would show the fallback.
    for (const s of this.shaders) this.gl.deleteShader(s)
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
      this.gravity = this.gravityTarget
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
    gl.useProgram(this.prog)
    for (let i = 0; i < passes; i++) {
      const accum = passes > 1 || (!!post && this.accumOn)
      const n = passes > 1 ? i : this.accumN
      const [jx, jy] = accum ? jitter(n) : [0, 0] // sub-pixel shift of the picture (render pixels)
      if (post) post.beginScene(w, h, accum ? accumWeight(n) : 1)
      else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, w, h)
      }
      gl.useProgram(this.prog)
      this.drawScene(t, w, h, jx, jy)
      // Once per picture, over the finished scene and never averaged into it (a run counts as moving, so the High
      // refinement is paused while it lasts, see tick).
      if (this.frame && i === passes - 1) this.drawTde(t, w, h, jx, jy)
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

  /** One pass of the scene shader into whatever framebuffer is bound (size w x h; the picture shifted by jx, jy pixels). */
  private drawScene(t: number, w: number, h: number, jx: number, jy: number) {
    const v = this.view!
    const gl = this.gl
    const k = w / this.cssW
    gl.uniform2f(this.u.uResolution!, w, h)
    gl.uniform2f(this.u.uCenter!, v.cx * k + jx, (this.cssH - v.cy) * k + jy)
    gl.uniform1f(this.u.uTanHalf!, v.tanHalf)
    gl.uniform1f(this.u.uTime!, t)
    gl.uniform1f(this.u.uDist!, this.orbit.dist)
    gl.uniform1f(this.u.uElev!, this.orbit.el)
    gl.uniform1f(this.u.uAzim!, this.orbit.az)
    gl.uniform1f(this.u.uGravity!, this.gravity)
    gl.uniform1f(this.u.uDoppler!, this.doppler)
    gl.uniform1i(this.u.uSteps!, this.steps)
    gl.uniform1i(this.u.uBlobN!, 0)
    gl.uniform1f(this.u.uDiskGain!, this.diskGain)
    if (this.u.uCinema) gl.uniform1f(this.u.uCinema, this.cinema) // absent until the shader declares it
    gl.uniform1f(this.u.uPixelAngle!, (2 * v.tanHalf) / h) // radians per render pixel: stars sized in pixels
    gl.uniform1f(this.u.uGrain!, this.opts.reducedMotion ? 0.03 : 0.05)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /**
   * Draws the current simulation frame over the scene already in the bound framebuffer (size w x h, hole centre shifted
   * by jx, jy like the scene): first the gas particles (additive glow sprites, light-bent, hidden by the shadow when
   * behind the hole), then the star's own disc while it is still bound (cross-fading into the gas).
   */
  private drawTde(t: number, w: number, h: number, jx: number, jy: number) {
    const v = this.view
    const f = this.frame
    if (!v || !f) return
    const k = w / this.cssW // render px per CSS px
    const o: BuildOptions = {
      orbit: this.orbit,
      view: v,
      cssH: this.cssH,
      k,
      gravity: this.gravity,
      jx,
      jy,
      width: w,
      height: h,
    }
    const holeX = v.cx * k + jx
    const holeY = (this.cssH - v.cy) * k + jy
    this.ensureParticles()
    // The star's disc goes first, so the gas is drawn over it. It stays a sphere (a circle on screen) the whole time and
    // only shrinks: radius = R0 * (bound mass)^(1/3), the frame's own number when the simulation provides it. It dims
    // only when almost nothing is left of it.
    const x = f as TdeFrame & { starRadiusFraction?: number }
    const frac = Math.min(1, Math.max(0, x.starRadiusFraction ?? Math.cbrt(f.bound)))
    const body = smoothstep(0, 0.04, frac) // the radius itself shrinks to nothing; this only avoids a speck at the very end
    if (body > 0.01 && frac > 0.01) this.drawStarBody(t, w, h, jx, jy, f.centre, body, STAR_RADIUS * frac)
    if (this.particles?.poll()) {
      const count = buildInstances(f, o, this.particles.data)
      const rad = shadowRadiusPx(o)
      this.particles.draw(count, w, h, { cx: holeX, cy: holeY, r: rad, soft: Math.max(2, 0.35 * rad) }, 1, t)
    } else if (this.particles?.ok) this.requestDraw() // still compiling: a paused or still scene redraws when it is ready
  }

  /**
   * The star's disc (the Phase 10 look, radius STAR_RADIUS) at `centre`, as seen through the light-bending table so it
   * sits where its own gas does. `opacity` 0..1 is the cross-fade. If it is farther away than the hole, a soft circular
   * mask (1.5x the shadow radius, so it also covers the lensed disk image) fades it out where the hole is. The disc is
   * A fade is done through StarLayer's mask,
   * because StarLayer itself only scales brightness (not coverage).
   */
  private drawStarBody(
    t: number,
    w: number,
    h: number,
    jx: number,
    jy: number,
    centre: readonly number[],
    opacity: number,
    radiusRs: number,
  ) {
    const v = this.view
    if (!v) return
    this.ensureStar()
    const layer = this.starLayer
    if (!layer?.poll()) {
      if (layer?.ok) this.requestDraw() // still compiling in the background: a paused or still scene redraws when ready
      return
    }
    const d = projectStar(this.orbit, v, centre as [number, number, number], radiusRs, this.cssH)
    if (!d) return // behind the camera
    opacity *= smoothstep(10, 20, d.depth) // the ghost of the star swinging close to the camera fades away
    if (opacity < 0.01) return
    const bent = bentProject(this.orbit, v, this.cssH, centre, this.gravity)
    const k = w / this.cssW // render px per CSS px
    const cx = (bent ? bent.x : d.cx) * k + jx
    const cy = (bent ? bent.y : d.cy) * k + jy
    const radiusPx = d.radiusPx * k
    const reach = 3 * radiusPx
    if (cx < -reach || cx > w + reach || cy < -reach || cy > h + reach) return // fully off screen (the glow reaches ~3 radii)
    let mask: { cx: number; cy: number; r: number; soft: number } | undefined
    if (d.depth <= this.orbit.dist) {
      // In front of the hole and over its shadow: dim the disc a little so it does not blot the hole out.
      const sh = shadowRadiusPx({
        orbit: this.orbit,
        view: v,
        cssH: this.cssH,
        k,
        gravity: this.gravity,
      } as BuildOptions)
      const hx = v.cx * k + jx
      const hy = (this.cssH - v.cy) * k + jy
      if (Math.hypot(cx - hx, cy - hy) < radiusPx + sh) opacity *= 0.72
    }
    if (d.depth > this.orbit.dist) {
      // Behind the hole: the hole's mask (a partly faded star is simply drawn at full strength if it is over half there)
      const halo = holeHalo(this.orbit, v, this.cssH, this.gravity) * k
      mask = { cx: v.cx * k + jx, cy: (this.cssH - v.cy) * k + jy, r: halo, soft: Math.max(2, 0.5 * halo) }
      if (opacity < 0.5) return
    } else if (opacity < 0.999) {
      // A uniform fade through the mask: m = (distance - r) / soft + 0.5 with a huge soft is about 0.5 - r / soft, so
      // r = (0.5 - opacity) * soft gives m = opacity across the whole sprite (the distance term is under 0.1 % of soft).
      const soft = 1e6
      mask = { cx, cy, r: (0.5 - opacity) * soft, soft }
    }
    layer.draw({ time: t, cx, cy, radiusPx, width: w, height: h, intensity: 1, mask })
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    // 30 fps cap on touch devices: skip frames that arrive too early (small slack for timer jitter).
    if (this.lastDraw && now - this.lastDraw < this.frameBudget - 4) return
    const dtMs = this.lastDraw ? now - this.lastDraw : 0
    this.lastDraw = now
    // Is anything still changing? High quality only refines a picture that has rested for REST_MS.
    const moving =
      !orbitsClose(this.orbit, this.target) ||
      this.gravity !== this.gravityTarget ||
      this.doppler !== this.dopplerTarget ||
      this.gainTail ||
      this.frame !== null // a run changes every frame, and its gas must not be averaged into a refined picture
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
    if (!orbitsClose(this.orbit, this.target)) this.orbit = stepTowards(this.orbit, this.target, dtMs / 1000)
    // Same frame-rate independent easing as the camera for the two strength sliders; snap when close.
    const f = 1 - Math.exp(-8 * Math.min(dtMs / 1000, 0.1))
    this.gravity = easeScalar(this.gravity, this.gravityTarget, f)
    this.doppler = easeScalar(this.doppler, this.dopplerTarget, f)
    if (this.gainTail) {
      this.diskGain = 1 + (this.diskGain - 1) * Math.exp(-dtMs / 700)
      if (this.diskGain < 1.003) {
        this.diskGain = 1
        this.gainTail = false
      }
    }
    if (this.tdeLive && this.tde) {
      // Real seconds since the previous frame (0 on the first, capped so a stalled tab does not jump the simulation).
      const dt = this.tdeLast ? Math.min(0.1, (now - this.tdeLast) / 1000) : 0
      this.tdeLast = now
      const f = this.tde.advance(dt) // null: the simulation has nothing new yet, keep showing the last frame
      if (f) this.showFrame(f)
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
      this.sustained = px * 0.82
    } else if (avg < this.frameBudget * 1.11) {
      this.scale = Math.min(this.maxScale, this.scale * 1.1)
      this.sustained = Math.max(this.sustained, px)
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

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Move `cur` a fraction `f` of the way to `target`, landing exactly once it is close. */
function easeScalar(cur: number, target: number, f: number): number {
  if (cur === target) return cur
  const next = cur + (target - cur) * f
  return Math.abs(target - next) < 1e-3 ? target : next
}
