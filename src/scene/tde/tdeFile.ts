/**
 * The recorded star-eating simulation as a compact file: written by scripts/bake-tde.mjs, read by the page.
 *
 * Every particle at every key frame is stored as its distance and angle about the hole (in the orbit plane), its size and
 * its shock heat. Gas near a hole moves in smooth curves, so each value is stored as the difference from a straight-line
 * guess based on the two key frames before it. Those differences are tiny, so gzip shrinks them well.
 *
 * Layout (before gzip): u32 length of the JSON header, the header, then for each key frame the planes
 * r-low, r-high, angle-low, angle-high, size, heat, each n bytes. Everything is little-endian.
 */

/** Distance step [r_s] and number of angle steps in a full turn. */
export const R_STEP = 0.04
export const ANGLE_STEPS = 8192
/** Largest particle size and heat that can be stored. */
export const SIZE_MAX = 11
export const HEAT_MAX = 0.05

/** The star's shape at one key frame, fitted to its gas. Lengths in r_s; angles in the orbit plane (anticlockwise). */
export type StarShape = {
  /** Centre: distance from the hole and angle. */
  r: number
  a: number
  /** Direction of the long axis (the end nearer the hole). */
  dir: number
  /** Half-lengths: along the long axis, across it in the orbit plane, and out of the plane. */
  long: number
  wide: number
  high: number
  /** Lopsidedness: above 0 the end nearer the hole is drawn out (a teardrop). */
  skew: number
}

export type TdeHeader = {
  version: 1
  n: number
  keys: number
  /** Simulation time between key frames [r_s/c]. */
  gap: number
  stars: StarShape[]
  /** Share of the gas swallowed at each key frame. */
  eaten: number[]
}

export type TdeData = {
  header: TdeHeader
  /** keys x n pairs (distance / R_STEP, angle in 1/65536 turns): ready for the GPU. */
  polar: Uint16Array
  /** keys x n pairs (size / SIZE_MAX, heat / HEAT_MAX as 0..255). Size 0 = swallowed. */
  glow: Uint8Array
}

const zigzag = (d: number) => (d >= 0 ? 2 * d : -2 * d - 1)
const unzigzag = (z: number) => (z & 1 ? -(z + 1) / 2 : z / 2)
/** Shortest signed difference of two angles given in steps. */
const wrap = (d: number) => ((((d + ANGLE_STEPS / 2) % ANGLE_STEPS) + ANGLE_STEPS) % ANGLE_STEPS) - ANGLE_STEPS / 2

/** `r` and `angle` hold whole steps (see R_STEP, ANGLE_STEPS); all four arrays are keys x n. */
export function encodeTde(
  header: TdeHeader,
  r: Uint16Array,
  angle: Uint16Array,
  size: Uint8Array,
  heat: Uint8Array,
): Uint8Array {
  const { n, keys } = header
  const json = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(4 + json.length + 6 * n * keys)
  new DataView(out.buffer).setUint32(0, json.length, true)
  out.set(json, 4)
  let o = 4 + json.length
  for (let k = 0; k < keys; k++, o += 6 * n)
    for (let i = 0; i < n; i++) {
      const p = k * n + i
      const zr = zigzag(r[p] - guess(r, p, n, k))
      const za = zigzag(wrap(angle[p] - guess(angle, p, n, k)))
      out[o + i] = zr
      out[o + n + i] = zr >> 8
      out[o + 2 * n + i] = za
      out[o + 3 * n + i] = za >> 8
      out[o + 4 * n + i] = size[p] - (k ? size[p - n] : 0)
      out[o + 5 * n + i] = heat[p] - (k ? heat[p - n] : 0)
    }
  return out
}

/** Straight-line guess from the two key frames before (kept in range so a difference always fits 16 bits). */
function guess(v: Uint16Array, p: number, n: number, k: number): number {
  if (k === 0) return 0
  if (k === 1) return v[p - n]
  return Math.min(32767, Math.max(0, 2 * v[p - n] - v[p - 2 * n]))
}

/** Reads an unpacked file. Throws when it is not one of ours or is cut short. */
export function decodeTde(bytes: Uint8Array): TdeData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const len = bytes.length > 4 ? view.getUint32(0, true) : 0
  if (!len || len > bytes.length - 4) throw new Error('star recording: bad header')
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + len))) as TdeHeader
  const { n, keys } = header
  let o = 4 + len
  if (header.version !== 1 || bytes.length !== o + 6 * n * keys) throw new Error('star recording: wrong size')
  const r = new Uint16Array(n * keys)
  const angle = new Uint16Array(n * keys)
  const polar = new Uint16Array(2 * n * keys)
  const glow = new Uint8Array(2 * n * keys)
  const turn = 65536 / ANGLE_STEPS
  for (let k = 0; k < keys; k++, o += 6 * n)
    for (let i = 0; i < n; i++) {
      const p = k * n + i
      r[p] = guess(r, p, n, k) + unzigzag(bytes[o + i] | (bytes[o + n + i] << 8))
      const a = guess(angle, p, n, k) + unzigzag(bytes[o + 2 * n + i] | (bytes[o + 3 * n + i] << 8))
      angle[p] = ((a % ANGLE_STEPS) + ANGLE_STEPS) % ANGLE_STEPS
      polar[2 * p] = r[p]
      polar[2 * p + 1] = angle[p] * turn
      glow[2 * p] = bytes[o + 4 * n + i] + (k ? glow[2 * (p - n)] : 0)
      glow[2 * p + 1] = bytes[o + 5 * n + i] + (k ? glow[2 * (p - n) + 1] : 0)
    }
  return { header, polar, glow }
}
