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
 */

import fragSrc from './blackhole.frag.glsl?raw'
import { DEFAULT_ORBIT, orbitsClose, stepTowards, type Orbit } from './camera'
import { showHud } from './hud'
import { MAX_BLOBS, STAR_FEED_POSES, starFeedFrame, type StarFeedFrame, type StarPhase } from './starFeed'
import { computeView, type View } from './view'

/** localStorage key: how many pixels per frame this device kept up with last time (see adapt). */
const SPEED_KEY = 'bhx-render-px'
const MIN_SCALE = 0.5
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
] as const

type Options = {
  reducedMotion: boolean
  coarsePointer: boolean
  /** Called if a lost GL context can't be rebuilt, so the page can show the static fallback. */
  onFail?: () => void
  /** Render at exactly the requested pixel size (no quality scaling) with the full step count: used for saved pictures. */
  exact?: boolean
}

export class BlackHoleRenderer {
  private canvas: HTMLCanvasElement
  private opts: Options
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram | null = null
  private buf: WebGLBuffer | null = null
  private shaders: WebGLShader[] = [] // alive only between link() and finishInit()
  private ready = false // true once the program is linked and its uniforms are set up
  private initRaf = 0
  private u: Partial<Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>> = {}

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

  /** Returns null when WebGL2 is unavailable or the shader fails, so the caller can show the static fallback. */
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

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: Options) {
    this.canvas = canvas
    this.opts = opts
    this.gl = gl
    // Ray marching is per-pixel expensive, so render a little below native resolution. Phones get a higher ceiling than
    // before (pixel ratio up to 2): the pinned scene is a small strip there, so it can afford the pixels, and the
    // governor below backs off on a phone that can't.
    const dpr = Math.min(devicePixelRatio || 1, opts.coarsePointer ? 2 : 1.5)
    this.maxScale = dpr * (opts.coarsePointer ? 0.9 : 0.85)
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
    cancelAnimationFrame(this.initRaf)

    const prog = this.link(VERT, fragSrc)
    this.prog = prog
    this.buf = gl.createBuffer()

    // Browsers that offer KHR_parallel_shader_compile compile in the background; asking for the result right away
    // would stall the page for the whole compile (hundreds of ms on a phone). So poll for completion instead.
    const parallel = gl.getExtension('KHR_parallel_shader_compile')
    const start = () => {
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

  /** New framing after a resize. */
  setView(view: View, cssW: number, cssH: number) {
    this.view = view
    this.cssW = Math.max(1, cssW)
    this.cssH = Math.max(1, cssH)
    this.resize()
    this.requestDraw()
  }

  /** Where the camera should go. `immediate` skips the easing (e.g. on first mount). */
  setOrbit(o: Orbit, immediate = false) {
    this.target = { ...o }
    if (immediate) this.orbit = { ...o }
    this.requestDraw()
  }

  /** 0 = light travels straight, 1 = real bending. Glides to the new value unless `immediate`. */
  setGravity(g: number, immediate = false) {
    this.gravityTarget = Math.min(1, Math.max(0, g))
    if (immediate) this.gravity = this.gravityTarget
    this.requestDraw()
  }

  /** 0 = no Doppler beaming (the disk looks even all round), 1 = real. Glides unless `immediate`. */
  setDoppler(d: number, immediate = false) {
    this.dopplerTarget = Math.min(1, Math.max(0, d))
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
    const s = this.opts.exact ? 1 : this.scale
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
    const { width: w, height: h } = this.canvas
    gl.viewport(0, 0, w, h)
    const k = w / this.cssW
    gl.uniform2f(this.u.uResolution!, w, h)
    gl.uniform2f(this.u.uCenter!, v.cx * k, (this.cssH - v.cy) * k)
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
    if (this.blobN > 0) {
      gl.uniform4fv(this.u.uBlobA!, this.blobA)
      gl.uniform3fv(this.u.uBlobB!, this.blobB)
      gl.uniform4fv(this.u.uBlobBound!, this.blobBound)
    }
    gl.uniform1f(this.u.uPixelAngle!, (2 * v.tanHalf) / h) // radians per render pixel: stars sized in pixels
    gl.uniform1f(this.u.uGrain!, this.opts.reducedMotion ? 0.03 : 0.05)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick)
    // 30 fps cap on touch devices: skip frames that arrive too early (small slack for timer jitter).
    if (this.lastDraw && now - this.lastDraw < this.frameBudget - 4) return
    const dtMs = this.lastDraw ? now - this.lastDraw : 0
    this.lastDraw = now
    if (dtMs) this.adapt(dtMs)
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
    const px = this.canvas.width * this.canvas.height
    if (avg > this.frameBudget * 1.45) {
      this.scale = Math.max(MIN_SCALE, this.scale * 0.82)
      this.sustained = px * 0.82
    } else if (avg < this.frameBudget * 1.11) {
      this.scale = Math.min(this.maxScale, this.scale * 1.1)
      this.sustained = Math.max(this.sustained, px)
    }
    if (this.scale !== before) this.resize()
    showHud(
      `${this.canvas.width}x${this.canvas.height} px  scale ${this.scale.toFixed(2)}/${this.maxScale.toFixed(2)}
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
