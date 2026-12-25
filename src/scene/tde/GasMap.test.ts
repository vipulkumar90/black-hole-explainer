import { describe, expect, it } from 'vitest'
import { drawnOut } from './GasMap'
import { ANGLE_STEPS, R_STEP, SIZE_MAX, type StarShape, type TdeData } from './tdeFile'

const shape: StarShape = { r: 1, a: 0, dir: 0, long: 1, wide: 1, high: 1, skew: 0 }

/** A recording of particles that do not move, at the given places [r_s]. */
function still(places: [number, number][]): TdeData {
  const n = places.length
  const polar = new Uint16Array(4 * n)
  const glow = new Uint8Array(4 * n)
  for (let k = 0; k < 2; k++)
    places.forEach(([x, y], i) => {
      const p = 2 * (k * n + i)
      const turn = (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1
      polar[p] = Math.round(Math.hypot(x, y) / R_STEP)
      polar[p + 1] = (Math.round(turn * ANGLE_STEPS) % ANGLE_STEPS) * (65536 / ANGLE_STEPS)
      glow[p] = Math.round((0.6 / SIZE_MAX) * 255)
    })
  return { header: { version: 1, n, keys: 2, gap: 8, stars: [shape, shape], eaten: [0, 0] }, polar, glow }
}

describe('the axis along which the gas is drawn out', () => {
  // a ribbon of 100 particles through (10, 0), at an angle to the outward direction (which is +x there)
  const ribbon = (angle: number) =>
    still(
      Array.from({ length: 101 }, (_, i) => [
        10 + (i - 50) * 0.06 * Math.cos(angle),
        (i - 50) * 0.06 * Math.sin(angle),
      ]),
    )

  it.each([0, 0.6, Math.PI / 2, 2.2])('lies along the ribbon (%f rad)', (angle) => {
    const out = drawnOut(ribbon(angle), 0, 101)
    const [c, s] = [out[100] / 127, out[101] / 127] // the particle in the middle; doubled angle
    expect(Math.hypot(c, s)).toBeGreaterThan(0.4)
    expect(Math.cos(Math.atan2(s, c) - 2 * angle)).toBeGreaterThan(0.99)
  })

  it('has no direction in a round cloud, and leaves swallowed gas alone', () => {
    const data = still(
      Array.from({ length: 400 }, (_, i) => {
        const r = 1.5 * Math.sqrt((i + 0.5) / 400)
        return [10 + r * Math.cos(i * 2.39996), r * Math.sin(i * 2.39996)]
      }),
    )
    data.glow[2] = 0
    const out = drawnOut(data, 0, 400)
    expect(Math.hypot(out[0], out[1]) / 127).toBeLessThan(0.1)
    expect([out[2], out[3]]).toEqual([0, 0])
  })
})
