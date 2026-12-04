/**
 * The gravity stage thresholds must match where the shader draws the photon ring (g ≥ 2/3).
 */

import { describe, expect, it } from 'vitest'
import { gravityStage } from './gravityStage'

describe('gravityStage', () => {
  it.each([
    [0, 'off'],
    [0.01, 'weak'],
    [0.5, 'weak'],
    [0.66, 'weak'],
    [2 / 3, 'ring'],
    [0.8, 'ring'],
    [0.99, 'ring'],
    [1, 'real'],
  ] as const)('g = %f → %s', (g, stage) => expect(gravityStage(g)).toBe(stage))
  it('treats out-of-range input sensibly', () => {
    expect(gravityStage(-1)).toBe('off')
    expect(gravityStage(5)).toBe('real')
  })
})
