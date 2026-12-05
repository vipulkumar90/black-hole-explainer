/**
 * Where the sandbox's scale-model star sits in the world and on the screen. Pure functions, unit-tested in
 * starPlacement.test.ts.
 *
 * The star is a flat 2D layer (StarLayer) drawn over the ray-marched picture, so we only need its screen disc. The
 * projection uses exactly the camera convention of blackhole.frag.glsl (rayDirAt): the camera sits on a sphere of radius
 * `dist` looking at the origin, `right = fwd x worldUp`, `up = right x fwd`, and a pixel at offset (u, v) from the hole
 * centre, in units of half the picture height, looks along fwd + (u right + v up) * tanHalf.
 *
 * Simplification (documented on purpose): the star's light is NOT bent by the hole. It is a scale-model object (the real
 * Sun next to a Sgr A*-size hole would be a speck), drawn as a plain disc that the hole and disk can hide when the star
 * is behind them. Real lensing of a star would need a second ray-march pass.
 */

import type { Orbit } from './camera'
import type { View } from './view'

/** Star radius as a multiple of the shadow radius (the critical impact parameter at full gravity, ~2.6 r_s). */
export const STAR_RADIUS_IN_SHADOWS = 1.5
/** Critical impact parameter of the shadow edge at full gravity, 3*sqrt(3)/2 r_s (the shader's 2.598). */
export const SHADOW_B = 2.598
/** The star's radius in r_s: 1.5 x the shadow, about 3.9 r_s. */
export const STAR_RADIUS = STAR_RADIUS_IN_SHADOWS * SHADOW_B
/**
 * World position of the star in r_s (x right, y up = disk normal, z toward the default camera). About 15 r_s from the
 * hole, slightly above the disk plane, behind and to the left of the hole, so at the default camera (az 0, el 0.13,
 * dist 26) it sits at the upper left and touches neither the shadow nor the disk. Tune these three numbers to move it.
 */
export const STAR_POS: Readonly<[number, number, number]> = [-10.5, 8, -4]
/** Disk outer radius (r_s), same as DISK_OUT in the shader. */
export const DISK_OUT = 13
/** The hole hides the star over a disc this many times the shadow radius (the lensed disk arches over and under the shadow). */
export const MASK_HALO = 2

/** The shader's shadowB(): shadow edge radius for a gravity strength g (0..1). */
export function shadowImpact(g: number): number {
  return g >= 0.6667 ? SHADOW_B * g : 1 / Math.sqrt(Math.max(1 - g, 1e-3))
}

/** Camera basis for an orbit: position, forward, right, up (the same maths as camPos() and rayDirAt() in the shader). */
export function cameraBasis(o: Orbit) {
  const pos: [number, number, number] = [
    o.dist * Math.cos(o.el) * Math.sin(o.az),
    o.dist * Math.sin(o.el),
    o.dist * Math.cos(o.el) * Math.cos(o.az),
  ]
  const fwd: [number, number, number] = [-pos[0] / o.dist, -pos[1] / o.dist, -pos[2] / o.dist]
  // worldUp = (0,1,0), or (1,0,0) over a pole (as in the shader)
  const w: [number, number, number] = Math.abs(fwd[1]) > 0.9999 ? [1, 0, 0] : [0, 1, 0]
  let right = cross(fwd, w)
  const rl = Math.hypot(...right) || 1
  right = [right[0] / rl, right[1] / rl, right[2] / rl]
  const up = cross(right, fwd)
  return { pos, fwd, right, up }
}

function cross(a: readonly number[], b: readonly number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The star's disc on screen. cx, cy and radiusPx are CSS px, origin bottom-left (y up); depth is along the view axis. */
export type StarDisc = { cx: number; cy: number; radiusPx: number; depth: number }

/**
 * Projects a world-space sphere (centre `p`, radius `radius`, r_s units) to a screen disc. `view` is the hole framing
 * (cx, cy in CSS px from the top-left), `cssH` the canvas height in CSS px (the shader's half-height unit is cssH / 2).
 * Returns null when the centre is at or behind the camera plane (or too close to project sensibly).
 * The radius is the small-angle value radius / depth * (cssH / 2) / tanHalf, so it scales as 1 / distance.
 */
export function projectStar(
  orbit: Orbit,
  view: View,
  p: readonly [number, number, number],
  radius: number,
  cssH: number,
): StarDisc | null {
  const { pos, fwd, right, up } = cameraBasis(orbit)
  const v = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]]
  const depth = dot(v, fwd)
  if (!(depth > 0.5)) return null
  const half = 0.5 * cssH
  const k = half / (depth * view.tanHalf) // CSS px per r_s at this depth
  return {
    cx: view.cx + dot(v, right) * k,
    cy: cssH - view.cy + dot(v, up) * k,
    radiusPx: radius * k,
    depth,
  }
}

/** Where the hole and disk hide a star behind them, in CSS px around the hole centre. */
export type HoleMask = {
  /** radius of the circle around the shadow and the lensed disk image */
  halo: number
  /** half axes of the ellipse of the disk itself (ax horizontal, ay vertical) */
  ax: number
  ay: number
}

/**
 * The region where the hole and disk hide a star that lies behind them: the union of a circle (the shadow plus the
 * lensed disk image that arches over and under it) and a thin ellipse for the disk (outer edge 13 r_s, foreshortened by
 * sin(elevation), with a little thickness for its glow). Close to the hole, where the camera is inside the disk's outer
 * radius, the ellipse grows large: the star is then simply hidden while it is behind you.
 */
export function holeMask(orbit: Orbit, view: View, cssH: number, gravity: number): HoleMask {
  const unit = (0.5 * cssH) / view.tanHalf // CSS px per unit of tan(angle)
  const tanOf = (b: number) => b / Math.sqrt(Math.max(orbit.dist * orbit.dist - b * b, 16)) // angle of a size b at the hole
  const halo = tanOf(MASK_HALO * shadowImpact(gravity)) * unit
  const diskA = tanOf(DISK_OUT) * unit
  return { halo, ax: diskA, ay: diskA * (Math.abs(Math.sin(orbit.el)) + 0.04) }
}

/** True when the star disc (centre dx, dy from the hole centre, radius r) can touch the mask (conservative bounding test). */
export function overlapsMask(dx: number, dy: number, r: number, m: HoleMask): boolean {
  return Math.hypot(dx, dy) < m.halo + r || (Math.abs(dx) < m.ax + r && Math.abs(dy) < m.ay + r)
}
