/**
 * Which "stage" a light-bending strength is in, for the explanatory note under a gravity slider.
 * The thresholds come from the shader's physics: with bending scaled by g, light can only orbit
 * (the photon ring) once g ≥ 2/3, because the photon sphere sits at r = 1.5·g and the horizon at r = 1.
 */

export type GravityStage = 'off' | 'weak' | 'ring' | 'real'

export const RING_THRESHOLD = 2 / 3

export function gravityStage(g: number): GravityStage {
  if (g <= 0) return 'off'
  if (g < RING_THRESHOLD) return 'weak'
  if (g < 1) return 'ring'
  return 'real'
}
