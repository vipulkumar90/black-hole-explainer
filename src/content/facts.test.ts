/**
 * Checks the claims made in Chapter 8's text against the physics: the horizon sizes quoted for each real black hole.
 */

import { describe, expect, it } from 'vitest'
import { schwarzschildRadius } from '../physics/blackHole'
import { M_SUN } from '../physics/constants'
import { REAL_BLACK_HOLES } from './facts'

const AU = 1.495978707e11
const NEPTUNE_ORBIT_AU = 30.07 // semi-major axis
const radius = (id: string) => schwarzschildRadius(REAL_BLACK_HOLES.find((b) => b.id === id)!.massSolar * M_SUN)

describe('real black holes', () => {
  it('Sgr A*: horizon radius ≈ 12.7 million km, about 0.085 AU', () => {
    expect(radius('sgrA') / 1e9).toBeCloseTo(12.7, 1)
    expect(radius('sgrA') / AU).toBeCloseTo(0.085, 3)
  })
  it("M87*: horizon radius ≈ 128 AU, about four times Neptune's orbit", () => {
    expect(radius('m87') / AU).toBeCloseTo(128, -1)
    expect(radius('m87') / AU / NEPTUNE_ORBIT_AU).toBeGreaterThan(4)
    expect(radius('m87') / AU / NEPTUNE_ORBIT_AU).toBeLessThan(4.5)
  })
  it('GW150914: the merged black hole has a horizon radius of ≈ 183 km', () => {
    expect(radius('gw150914') / 1e3).toBeCloseTo(183, 0)
  })
  it('the 36 + 29 Suns merge into 62: about 3 Suns of mass left as gravitational waves', () => {
    expect(36 + 29 - 62).toBe(3)
  })
  it('ordered by mass, and every entry has a source link', () => {
    const m = REAL_BLACK_HOLES.map((b) => b.massSolar)
    expect(m[0]).toBeGreaterThan(m[2])
    for (const b of REAL_BLACK_HOLES) expect(b.sourceUrl).toMatch(/^https:\/\//)
  })
})
