/**
 * Pure helpers for the sharpness / film-look pipeline (no GL, so they can be unit tested):
 * the render-scale ceiling, the sub-pixel jitter used for supersampling, and the bloom settings and blur kernel.
 */

/** How long the camera must rest before high-quality mode starts refining the picture (ms). */
export const REST_MS = 300

/**
 * "Native" device pixel ratio the picture may use: the browser's ratio, capped (desktops 1.5, phones 2) because
 * ray marching cost grows with the pixel count.
 */
export function nativeDpr(devicePixelRatio: number, coarsePointer: boolean): number {
  return Math.min(devicePixelRatio || 1, coarsePointer ? 2 : 1.5)
}

/**
 * Highest render scale (render pixels per CSS pixel) the quality governor may reach: exactly native, so a fast device
 * is pixel-perfect. Slow devices never get there because the governor backs off first.
 */
export function scaleCeiling(dpr: number): number {
  return dpr
}

/** The battery saver's ceiling: 60 % of native in each direction, so about a third of the pixels. */
export function saverCeiling(dpr: number): number {
  return Math.max(0.5, 0.6 * dpr)
}

/** True when the render scale already gives one render pixel per screen pixel (or more): nothing to upscale or sharpen. */
export function isNativeScale(scale: number, dpr: number): boolean {
  return scale >= dpr - 0.01
}

/**
 * Sub-pixel offsets (in render pixels) of the 2x2 supersampling grid, in an order where consecutive samples are far
 * apart, so every partial average is already well spread over the pixel.
 */
export const JITTER_2X2: ReadonlyArray<readonly [number, number]> = [
  [-0.25, -0.25],
  [0.25, 0.25],
  [-0.25, 0.25],
  [0.25, -0.25],
]

/** Offset for the n-th accumulated frame (cycles through the 4 samples). */
export function jitter(n: number): readonly [number, number] {
  return JITTER_2X2[((n % 4) + 4) % 4]
}

/**
 * Blend weight of the n-th new frame (n = 0 for the first after a reset) into the running picture:
 * 1, 1/2, 1/3, 1/4 makes an exact average of the four samples; after that a steady 1/4 keeps it a moving average,
 * so the disk can keep swirling while the still edges stay supersampled.
 */
export function accumWeight(n: number): number {
  return Math.max(1 / (n + 1), 0.25)
}

export type BloomParams = {
  /** How much blurred glow is added back (0 = none). */
  strength: number
  /** Brightness (0..1) above which a pixel starts to glow. */
  threshold: number
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Bloom settings for the Cinema slider: a hint of glow at 0, clearly filmic at 1. */
export function bloomParams(cinema: number): BloomParams {
  const c = Math.min(1, Math.max(0, Number.isFinite(cinema) ? cinema : 0))
  return { strength: lerp(0.07, 0.62, c), threshold: lerp(0.78, 0.5, c) }
}

/** One row of Pascal's triangle (n = 8): a 9-tap binomial, which is a close match for a Gaussian. */
const BINOMIAL = [70, 56, 28, 8, 1] // centre first; the other side is a mirror image; the sum of all 9 taps is 256

/**
 * Blur taps using the GPU's bilinear filtering: two neighbouring texels are fetched with one sample placed between
 * them. Returns the centre tap plus the taps on one side (the shader mirrors them), as texel offset and weight.
 * All weights (centre once, others twice) sum to exactly 1.
 */
export function bloomKernel(): { offsets: number[]; weights: number[] } {
  const total = BINOMIAL[0] + 2 * BINOMIAL.slice(1).reduce((a, b) => a + b, 0)
  const offsets = [0]
  const weights = [BINOMIAL[0] / total]
  for (let i = 1; i < BINOMIAL.length; i += 2) {
    const w1 = BINOMIAL[i]
    const w2 = BINOMIAL[i + 1] ?? 0
    offsets.push((i * w1 + (i + 1) * w2) / (w1 + w2))
    weights.push((w1 + w2) / total)
  }
  return { offsets, weights }
}
