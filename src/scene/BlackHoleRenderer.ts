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
import { holeHalo, projectStar, STAR_POS, STAR_RADIUS } from './starPlacement'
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
  private starTried = false // the star shader is compiled on the first star draw, never for pages that do not show one
  // While High quality refines a resting picture, the star must not be averaged into it: the clean pixels under the star
  // are saved here before it is drawn and put back after the frame is presented.
  private keep: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number } | null = null
  private keepBox: { x: number; y: number; w: number; h: number; src: WebGLFramebuffer } | null = null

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
    this.starTried = false // build the star again (lazily) after a context restore
    this.keep = null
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
    this.keepBox = null
    this.freeKeep()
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
      if (this.starOn && i === passes - 1) {
        // Once per picture, over the finished scene. A resting refined picture keeps the star out of its average
        // (see `keep`) and draws it fresh each frame without the sub-pixel jitter, so it stays crisp.
        const live = !!post && this.accumOn && !this.opts.exact
        this.drawStar(t, w, h, live ? 0 : jx, live ? 0 : jy, live)
      }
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
      this.restoreUnderStar()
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
   * than the hole, a soft circular mask (1.5x the shadow radius, so it also covers the lensed disk image) fades it out
   * where the hole is, so the hole stays in front. Simplification: the star's light is not bent by the hole (it is a
   * scale model, not a lensed star), and the thin disk does not hide it. `saveUnder`: see saveUnderStar.
   */
  private drawStar(t: number, w: number, h: number, jx: number, jy: number, saveUnder: boolean) {
    const v = this.view
    if (!v) return
    const gl = this.gl
    if (!this.starLayer && !this.starTried) {
      this.starTried = true // compile once, on first use (a failed shader just means no star)
      try {
        const layer = new StarLayer(gl)
        this.starLayer = layer.ok ? layer : null
      } catch (e) {
        console.warn('[black hole] star layer unavailable', e)
      }
    }
    const layer = this.starLayer
    if (!layer) return
    const d = projectStar(this.orbit, v, STAR_POS, STAR_RADIUS, this.cssH)
    if (!d) return // behind the camera
    const k = w / this.cssW // render px per CSS px
    const cx = d.cx * k + jx
    const cy = d.cy * k + jy
    const radiusPx = d.radiusPx * k
    if (cx < -3 * radiusPx || cx > w + 3 * radiusPx || cy < -3 * radiusPx || cy > h + 3 * radiusPx) return // fully off screen (the glow reaches ~3 radii)
    if (saveUnder) this.saveUnderStar(cx, cy, 3.3 * radiusPx, w, h)
    // Behind the hole: fade the star out inside a soft circle around the hole (StarLayer's mask input, anti-aliased).
    let mask: { cx: number; cy: number; r: number; soft: number } | undefined
    if (d.depth > this.orbit.dist) {
      const halo = holeHalo(this.orbit, v, this.cssH, this.gravity) * k
      mask = { cx: v.cx * k + jx, cy: (this.cssH - v.cy) * k + jy, r: halo, soft: Math.max(2, 0.5 * halo) }
    }
    layer.draw({ time: t, cx, cy, radiusPx, width: w, height: h, intensity: STAR_INTENSITY, mask })
  }

  /** Copies the part of the bound scene texture the star will cover (centre cx, cy, reach r px) into `keep`. */
  private saveUnderStar(cx: number, cy: number, r: number, w: number, h: number) {
    const gl = this.gl
    const src = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
    if (!src) return
    const x0 = Math.max(0, Math.floor(cx - r))
    const y0 = Math.max(0, Math.floor(cy - r))
    const x1 = Math.min(w, Math.ceil(cx + r))
    const y1 = Math.min(h, Math.ceil(cy + r))
    if (x1 <= x0 || y1 <= y0) return
    const cw = this.canvas.width // the scene texture is allocated at the canvas size
    const ch = this.canvas.height
    if (!this.keep || this.keep.w !== cw || this.keep.h !== ch) {
      if (this.keep) {
        gl.deleteTexture(this.keep.tex)
        gl.deleteFramebuffer(this.keep.fbo)
      }
      const tex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cw, ch, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      const fbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      this.keep = { tex, fbo, w: cw, h: ch }
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.keep.fbo)
    gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, src) // back to drawing into the scene
    this.keepBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, src }
  }

  /** After the frame is presented: put the clean pixels back under the star so the next refinement blends into them. */
  private restoreUnderStar() {
    const b = this.keepBox
    this.keepBox = null
    if (!b || !this.keep) return
    const gl = this.gl
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.keep.fbo)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b.src)
    gl.blitFramebuffer(b.x, b.y, b.x + b.w, b.y + b.h, b.x, b.y, b.x + b.w, b.y + b.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Frees the saved-under-star copy. */
  private freeKeep() {
    const gl = this.gl
    if (this.keep) {
      gl.deleteTexture(this.keep.tex)
      gl.deleteFramebuffer(this.keep.fbo)
      this.keep = null
    }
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
      this.blobN > 0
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
