/**
 * Records the "Feed it a star" gas simulation (src/physics/tdeSph.ts) into the file the page plays back.
 * Slow (about 15 to 20 minutes at 10,000 particles) and only needed when the simulation changes.
 * Usage: node scripts/bake-tde.mjs [particles] [output]     default: 10000 src/assets/tde.bin
 */
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { TdeSph } from '../src/physics/tdeSph.ts'
import { ANGLE_STEPS, HEAT_MAX, R_STEP, SIZE_MAX, encodeTde } from '../src/scene/tde/tdeFile.ts'

const N = Number(process.argv[2] ?? 10000)
const OUT = process.argv[3] ?? new URL('../src/assets/tde.bin', import.meta.url)
const GAP = 26 // simulation time between key frames
const END = 6604
const STAR = { massRatio: 0.1, radius: 13, periapsis: 19, apoapsis: 58, drain: 0.0006, drainFrom: 3400 }

const sim = new TdeSph({ n: N, ...STAR })
sim.relax(300)
const round0 = shapeOf(sim, 1, null) // spread of the round star: what "radius" means in units of the gas's spread
sim.launch()

// Shuffled, so that any first part of the list is a fair sample (phones draw fewer particles).
const order = [...Array(sim.n).keys()]
let seed = 7
for (let i = order.length - 1; i > 0; i--) {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
  const j = seed % (i + 1)
  ;[order[i], order[j]] = [order[j], order[i]]
}

const keys = Math.round(END / GAP) + 1
const n = sim.n
// coarser steps than a byte allows: nobody sees them, and the file shrinks
const coarse = (v, step) => Math.min(255, Math.round(v / step) * step)
const r = new Uint16Array(n * keys)
const angle = new Uint16Array(n * keys)
const size = new Uint8Array(n * keys)
const heat = new Uint8Array(n * keys)
const stars = []
const eaten = []
const t0 = Date.now()
const start = sim.totals()
for (let k = 0; k < keys; k++) {
  while (k * GAP - sim.time > 1e-9) sim.step(k * GAP - sim.time)
  order.forEach((q, i) => {
    const p = k * n + i
    if (sim.dead[q]) {
      // swallowed: rest at the hole, keeping the last angle so the file stays smooth
      angle[p] = k ? angle[p - n] : 0
      return
    }
    const [x, y, z] = sim.pos.subarray(3 * q, 3 * q + 3)
    r[p] = Math.min(32767, Math.round(Math.hypot(x, y, z) / R_STEP))
    angle[p] = Math.round(((Math.atan2(y, x) / (2 * Math.PI) + 1) % 1) * ANGLE_STEPS) % ANGLE_STEPS
    size[p] = Math.max(2, coarse((sim.h[q] * 255) / SIZE_MAX, 2))
    heat[p] = coarse((sim.heat[q] / HEAT_MAX) * 255, 8)
  })
  const last = stars[stars.length - 1]
  stars.push(last && last.long > 5 * STAR.radius ? last : shapeOf(sim, STAR.radius, round0)) // once it is a ribbon the shape is unused
  eaten.push(+sim.eaten().toFixed(4))
  if (k % 10 === 0)
    console.log(`t ${k * GAP} / ${END}, eaten ${sim.eaten().toFixed(3)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}
const end = sim.totals()
console.log(
  `${n} particles; angular momentum ${start.lz.toFixed(4)} -> ${end.lz.toFixed(4)}; hottest ${heat.reduce((a, b) => Math.max(a, b))}/255`,
)
const file = gzipSync(encodeTde({ version: 1, n, keys, gap: GAP, stars, eaten }, r, angle, size, heat), { level: 9 })
if (typeof OUT === 'string') fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true })
else fs.mkdirSync(new URL('.', OUT), { recursive: true })
fs.writeFileSync(OUT, file)
console.log(`${(file.length / 1e6).toFixed(2)} MB`)

/** Fits an ellipsoid (and its lopsidedness) to all the gas. `round`: the same fit of the undisturbed star, for scale. */
function shapeOf(s, radius, round) {
  const c = [0, 0, 0]
  const m = s.n - s.dead.reduce((a, b) => a + b, 0)
  const each = (f) => {
    for (let i = 0; i < s.n; i++) if (!s.dead[i]) f(s.pos[3 * i], s.pos[3 * i + 1], s.pos[3 * i + 2])
  }
  each((x, y, z) => ((c[0] += x / m), (c[1] += y / m), (c[2] += z / m)))
  let xx = 0
  let xy = 0
  let yy = 0
  let zz = 0
  each((x, y, z) => {
    xx += (x - c[0]) ** 2 / m
    xy += ((x - c[0]) * (y - c[1])) / m
    yy += (y - c[1]) ** 2 / m
    zz += (z - c[2]) ** 2 / m
  })
  let dir = 0.5 * Math.atan2(2 * xy, xx - yy)
  if (Math.cos(dir) * c[0] + Math.sin(dir) * c[1] > 0) dir += Math.PI // point at the hole
  const mid = 0.5 * (xx + yy)
  const dif = Math.hypot(0.5 * (xx - yy), xy)
  const long = Math.sqrt(mid + dif)
  let third = 0
  each((x, y) => (third += ((x - c[0]) * Math.cos(dir) + (y - c[1]) * Math.sin(dir)) ** 3 / m))
  const k = round ? radius / round.long : 1
  return {
    r: Math.hypot(c[0], c[1]),
    a: Math.atan2(c[1], c[0]),
    dir,
    long: long * k,
    wide: Math.sqrt(Math.max(mid - dif, 0)) * k,
    high: Math.sqrt(zz) * k,
    skew: third / long ** 3,
  }
}
