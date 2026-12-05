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
 *  - the optional "Feed it a star" effect (feedStar): runs the starFeed choreography and uploads its glowing blobs
 *  - the picture-quality pipeline (see postfx.ts and quality.ts): render scale up to native, high-quality supersampling
 *    when the camera rests, a bloom glow driven by setCinema, and a contrast-adaptive sharpen at native resolution
 */

import fragSrc from './blackhole.frag.glsl?raw'
import { DEFAULT_ORBIT, orbitsClose, stepTowards, type Orbit } from './camera'
import { showHud } from './hud'
import { PostFX } from './postfx'
import { StarLayer } from './StarLayer'
import { holeMask, overlapsMask, projectStar, STAR_POS, STAR_RADIUS } from './starPlacement'
import { REST_MS, accumWeight, bloomParams, isNativeScale, jitter, nativeDpr, scaleCeiling } from './quality'
import { MAX_BLOBS, STAR_FEED_POSES, starFeedFrame, type StarFeedFrame, type StarPhase } from './starFeed'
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
  'uBlobN',
  'uBlobA',
  'uBlobB',
  'uBlobBound',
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

/** Brightness of the star layer (1 = the look StarLayer was tuned for). */
const STAR_INTENSITY = 1

/** Fills an ellipse into the stencil buffer only (no colour): the area where the hole and disk hide a star behind them. */
const MASK_VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`
const MASK_FRAG = `#version 300 es
precision highp float;
uniform vec2 uC;  // ellipse centre, framebuffer px (origin bottom-left)
uniform vec2 uA;  // half axes, px
out vec4 o;
void main() {
  vec2 d = (gl_FragCoord.xy - uC) / uA;
  if (dot(d, d) > 1.0) discard;
  o = vec4(0.0);
}`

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

  // the scale-model star (see setStar): a flat layer drawn after the scene and before the post-processing
  private starOn = false
  private starLayer: StarLayer | null = null // null until built, or if its shader failed
  private mask: {
    prog: WebGLProgram
    vao: WebGLVertexArrayObject
    buf: WebGLBuffer
    c: WebGLUniformLocation | null
    a: WebGLUniformLocation | null
  } | null = null // tiny stencil-writing program, built the first time a star needs hiding
  private maskFailed = false
  private stencilRb: WebGLRenderbuffer | null = null // stencil buffer we attach to the scene texture's framebuffer
  private stencilFbo: WebGLFramebuffer | null = null // the framebuffer it is attached to now
  private stencilW = 0
  private stencilH = 0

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

  // "Feed it a star": the blobs the shader draws, and where we are in the choreography
  private starStart = -1 // rAF time when the button was pressed; -1 = not running
  private starPose = -1 // reduced motion: which still pose is showing; -1 = none
  private blobN = 0
  private blobA = new Float32Array(MAX_BLOBS * 4) // xyz position, radius
  private blobB = new Float32Array(MAX_BLOBS * 3) // colour times brightness
  private blobBound = new Float32Array(4) // centre and radius of a sphere around all blobs
  private diskGain = 1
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
      stencil: true,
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
    this.mask = null
    this.stencilRb = null
    this.stencilFbo = null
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
    try {
      const layer = new StarLayer(this.gl)
      this.starLayer = layer.ok ? layer : null // a failed star shader just means no star
    } catch (e) {
      console.warn('[black hole] star layer unavailable', e)
      this.starLayer = null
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

  /**
   * Shows or hides the world-fixed scale-model star (off by default). It animates, so while it is on the picture counts
   * as moving and high quality does not refine (a refined average would smear it).
   */
  setStar(on: boolean) {
    if (on === this.starOn) return
    this.starOn = on
    this.touch()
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
   * ran to the end, false when it was cut short (Stop, or the scene going off screen).
   */
  setStarListener(cb: ((phase: StarPhase | null, finished: boolean) => void) | null) {
    this.starListener = cb
  }

  /**
   * Start the "Feed it a star" effect (or, under reduced motion, step to the next still picture: the stills are
   * STAR_FEED_POSES, and after the last one the effect clears). Starting again while it runs restarts it.
   */
  feedStar() {
    if (this.opts.reducedMotion) {
      this.starPose++
      if (this.starPose >= STAR_FEED_POSES.length) return this.stopStar(true)
      this.applyStar(starFeedFrame(STAR_FEED_POSES[this.starPose]))
      this.requestDraw()
      return
    }
    this.starStart = 0 // the clock starts at the next drawn frame (see tick), so a paused scene does not lose time
    this.applyStar(starFeedFrame(0))
    if (this.running) return
    this.requestDraw() // paused: at least show the first frame
  }

  /** Remove the star and its stream and put the disk back to normal brightness. `finished`: it ran to the end. */
  stopStar(finished = false) {
    this.starStart = -1
    this.starPose = -1
    this.blobN = 0
    this.diskGain = 1
    this.setStarPhase(null, finished)
    this.requestDraw()
  }

  private setStarPhase(p: StarPhase | null, finished = false) {
    if (p === this.starPhase) return
    this.starPhase = p
    this.starListener?.(p, finished)
  }

  /** Copy one choreography frame into the arrays that draw() uploads. */
  private applyStar(f: StarFeedFrame) {
    this.blobN = f.blobs.length
    const n = f.blobs.length
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < n; i++) {
      const b = f.blobs[i]
      this.blobA[i * 4] = b.x
      this.blobA[i * 4 + 1] = b.y
      this.blobA[i * 4 + 2] = b.z
      this.blobA[i * 4 + 3] = b.radius
      this.blobB[i * 3] = b.color[0]
      this.blobB[i * 3 + 1] = b.color[1]
      this.blobB[i * 3 + 2] = b.color[2]
      cx += b.x
      cy += b.y
      cz += b.z
    }
    // One sphere around everything, so rays that miss the effect skip the per-blob tests (see the shader).
    if (n) {
      cx /= n
      cy /= n
      cz /= n
      let reach = 0
      for (let i = 0; i < n; i++) {
        const b = f.blobs[i]
        reach = Math.max(reach, Math.hypot(b.x - cx, b.y - cy, b.z - cz) + 3 * b.radius)
      }
      this.blobBound[0] = cx
      this.blobBound[1] = cy
      this.blobBound[2] = cz
      this.blobBound[3] = reach
    }
    this.diskGain = f.diskGain
    this.setStarPhase(f.done ? null : f.phase)
  }

  play() {
    if (this.opts.reducedMotion || this.running) return
    this.running = true
    this.lastDraw = 0
    if (!this.lost) this.raf = requestAnimationFrame(this.tick)
  }

  pause() {
    if (this.starStart >= 0) this.stopStar() // cut short: nothing is drawn while paused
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
      r.setStar(this.starOn)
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
    this.freeMask()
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
      if (this.starOn && i === passes - 1) this.drawStar(t, w, h, jx, jy) // once per picture, over the finished scene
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
    gl.uniform1i(this.u.uBlobN!, this.blobN)
    gl.uniform1f(this.u.uDiskGain!, this.diskGain)
    if (this.u.uCinema) gl.uniform1f(this.u.uCinema, this.cinema) // absent until the shader declares it
    if (this.blobN > 0) {
      gl.uniform4fv(this.u.uBlobA!, this.blobA)
      gl.uniform3fv(this.u.uBlobB!, this.blobB)
      gl.uniform4fv(this.u.uBlobBound!, this.blobBound)
    }
    gl.uniform1f(this.u.uPixelAngle!, (2 * v.tanHalf) / h) // radians per render pixel: stars sized in pixels
    gl.uniform1f(this.u.uGrain!, this.opts.reducedMotion ? 0.03 : 0.05)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /**
   * Draws the star over the scene already in the bound framebuffer (size w x h, hole centre shifted by jx, jy like the
   * scene). Seen from the camera it is a flat disc at the projected place (see starPlacement.ts). If it is farther away
   * than the hole and overlaps the hole's area, that area is masked out with the stencil buffer so the hole and disk
   * stay in front. Simplification: the star's light is not bent by the hole (it is a scale model, not a lensed star).
   */
  private drawStar(t: number, w: number, h: number, jx: number, jy: number) {
    const layer = this.starLayer
    const v = this.view
    if (!layer || !v) return
    const gl = this.gl
    const d = projectStar(this.orbit, v, STAR_POS, STAR_RADIUS, this.cssH)
    if (!d) return // behind the camera
    const k = w / this.cssW // render px per CSS px
    const cx = d.cx * k + jx
    const cy = d.cy * k + jy
    const radiusPx = d.radiusPx * k
    if (cx < -3 * radiusPx || cx > w + 3 * radiusPx || cy < -3 * radiusPx || cy > h + 3 * radiusPx) return // fully off screen (the glow reaches ~3 radii)
    let masked = false
    if (d.depth > this.orbit.dist) {
      // Behind the hole: hide what the hole and disk cover. Glow reaches ~3 radii, so test with that.
      const m = holeMask(this.orbit, v, this.cssH, this.gravity)
      const hx = v.cx * k + jx
      const hy = (this.cssH - v.cy) * k + jy
      const px = { halo: m.halo * k, ax: m.ax * k, ay: m.ay * k } // the mask in render px
      if (overlapsMask(cx - hx, cy - hy, 3 * radiusPx, px)) masked = this.writeMask(hx, hy, px, w, h)
    }
    layer.draw({ time: t, cx, cy, radiusPx, width: w, height: h, intensity: STAR_INTENSITY })
    if (masked) gl.disable(gl.STENCIL_TEST)
  }

  /**
   * Marks the hole mask (a circle of radius `halo` plus the disk ellipse, both centred on hx, hy, in px) in the stencil
   * buffer of the bound framebuffer and turns the stencil test on so later draws skip it. The edge is hard (stencil has
   * no partial coverage); it only shows when the star passes behind the hole. Returns false (and changes nothing) if a stencil buffer is unavailable;
   * the star is then drawn unmasked.
   */
  private writeMask(
    hx: number,
    hy: number,
    m: { halo: number; ax: number; ay: number },
    w: number,
    h: number,
  ): boolean {
    const ax = Math.max(m.ax, m.halo) // bounding box of the union
    const ay = Math.max(m.ay, m.halo)
    const gl = this.gl
    if (this.maskFailed || !this.ensureStencil()) return false
    const mk = this.mask ?? this.buildMask()
    if (!mk) return false
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null
    gl.disable(gl.SCISSOR_TEST)
    gl.clearStencil(0)
    gl.stencilMask(0xff)
    gl.clear(gl.STENCIL_BUFFER_BIT)
    // Only the ellipse's bounding box needs fragments.
    gl.enable(gl.SCISSOR_TEST)
    const x0 = Math.max(0, Math.floor(hx - ax - 1))
    const y0 = Math.max(0, Math.floor(hy - ay - 1))
    gl.scissor(
      x0,
      y0,
      Math.max(1, Math.min(w, Math.ceil(hx + ax + 1)) - x0),
      Math.max(1, Math.min(h, Math.ceil(hy + ay + 1)) - y0),
    )
    gl.enable(gl.STENCIL_TEST)
    gl.stencilFunc(gl.ALWAYS, 1, 0xff)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
    gl.colorMask(false, false, false, false)
    gl.useProgram(mk.prog)
    gl.bindVertexArray(mk.vao)
    for (const [ex, ey] of [
      [m.halo, m.halo],
      [m.ax, m.ay],
    ]) {
      gl.uniform2f(mk.c, hx, hy)
      gl.uniform2f(mk.a, Math.max(ex, 1e-3), Math.max(ey, 1e-3))
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.colorMask(true, true, true, true)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindVertexArray(prevVao)
    gl.useProgram(prevProg)
    gl.stencilFunc(gl.NOTEQUAL, 1, 0xff) // the star only lands outside the mask
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
    return true
  }

  /** Makes sure the bound framebuffer has a stencil buffer (the canvas has one by context option; the scene texture gets ours). */
  private ensureStencil(): boolean {
    const gl = this.gl
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    if (!fb) return !!gl.getContextAttributes()?.stencil
    const tw = this.canvas.width // the scene texture is allocated at the canvas size (PostFX.resize)
    const th = this.canvas.height
    if (this.stencilFbo === fb && this.stencilW === tw && this.stencilH === th) return true
    if (!this.stencilRb) this.stencilRb = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.stencilRb)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.STENCIL_INDEX8, tw, th)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, this.stencilRb)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, null)
      this.maskFailed = true // this device cannot do it: draw the star unmasked from now on
      return false
    }
    this.stencilFbo = fb
    this.stencilW = tw
    this.stencilH = th
    return true
  }

  private buildMask() {
    const gl = this.gl
    const prog = gl.createProgram()!
    let ok = true
    for (const [type, src] of [
      [gl.VERTEX_SHADER, MASK_VERT],
      [gl.FRAGMENT_SHADER, MASK_FRAG],
    ] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      ok = ok && !!gl.getShaderParameter(s, gl.COMPILE_STATUS)
      gl.attachShader(prog, s)
      gl.deleteShader(s) // the program keeps it
    }
    gl.linkProgram(prog)
    if (!ok || !gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog)
      this.maskFailed = true
      return null
    }
    // Own vertex array, so the scene program's attribute setup on the default one is untouched.
    const vao = gl.createVertexArray()!
    const buf = gl.createBuffer()!
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(prevVao)
    this.mask = { prog, vao, buf, c: gl.getUniformLocation(prog, 'uC'), a: gl.getUniformLocation(prog, 'uA') }
    return this.mask
  }

  /** Frees the mask program and the stencil buffer. */
  private freeMask() {
    const gl = this.gl
    if (this.mask) {
      gl.deleteProgram(this.mask.prog)
      gl.deleteVertexArray(this.mask.vao)
      gl.deleteBuffer(this.mask.buf)
      this.mask = null
    }
    if (this.stencilRb) gl.deleteRenderbuffer(this.stencilRb)
    this.stencilRb = null
    this.stencilFbo = null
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
      this.starStart !== -1 ||
      this.blobN > 0 ||
      this.starOn // the star layer animates: never average frames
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
    if (this.starStart === 0) this.starStart = now // first frame since the button was pressed
    if (this.starStart > 0) {
      const f = starFeedFrame((now - this.starStart) / 1000)
      if (f.done) this.stopStar(true)
      else this.applyStar(f)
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

/** Move `cur` a fraction `f` of the way to `target`, landing exactly once it is close. */
function easeScalar(cur: number, target: number, f: number): number {
  if (cur === target) return cur
  const next = cur + (target - cur) * f
  return Math.abs(target - next) < 1e-3 ? target : next
}
