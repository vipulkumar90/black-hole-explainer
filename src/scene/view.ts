/**
 * Camera framing shared by the shader and the HTML callouts, so labels point at the right pixels.
 * Units: Schwarzschild radius r_s = 1. Image-plane offset b (at the hole) ↔ screen offset b / unitsPerPx.
 */
export type SceneVariant = 'story' | 'sandbox'

export type View = {
  /** hole centre, CSS px from the top-left of the canvas */
  cx: number
  cy: number
  /** r_s units per CSS px in the image plane through the hole */
  unitsPerPx: number
  /** tan(half vertical FOV). Fixed per layout; zooming moves the camera instead of changing the lens. */
  tanHalf: number
}

import { DEFAULT_ORBIT } from './camera'

export const PLATE_BREAKPOINT = 900 // ≥ this width: "plate and page" split

/**
 * `inset` (phones, while reading a chapter): the scene is only a short strip under the top bar, and `inset` is how many
 * px of its top the bar covers. The hole is centred in what remains, at the same scale as the hero.
 * `wide` says whether the CSS "plate and page" layout is active. The story passes the media query result, because the
 * element's own width excludes a visible scrollbar and could disagree with the CSS breakpoint by ~15px.
 */
export function computeView(
  width: number,
  height: number,
  variant: SceneVariant,
  wide = width >= PLATE_BREAKPOINT,
  inset?: number,
): View {
  const w = Math.max(1, width) // a 0px element (e.g. hidden) must not produce NaN / Infinity
  const h = Math.max(1, height)
  let cx: number, cy: number, plateW: number
  if (variant === 'sandbox') {
    cx = w / 2
    cy = h / 2
    plateW = w
  } else if (inset !== undefined) {
    const visible = Math.max(1, h - inset)
    plateW = w
    cx = w / 2
    cy = inset + visible / 2
    const unitsPerPx = Math.max(26 / (w * 0.94), 14 / (visible * 0.92))
    return { cx, cy, unitsPerPx, tanHalf: (unitsPerPx * (h / 2)) / DEFAULT_ORBIT.dist }
  } else if (wide) {
    plateW = w * 0.6 // page column takes the right ~40%
    cx = plateW / 2 + w * 0.02
    cy = h * 0.5
  } else {
    plateW = w
    cx = w / 2
    cy = h * 0.34
  }
  // Fit the disk (≈ 26 r_s across) into the plate width, and the lensed halo (≈ 14 r_s tall) into the height.
  const unitsPerPx = Math.max(26 / (plateW * 0.94), 14 / (h * (wide ? 0.62 : 0.5)))
  // Framed for the default camera distance (the story view, and the sandbox before you zoom).
  const tanHalf = (unitsPerPx * (h / 2)) / DEFAULT_ORBIT.dist
  return { cx, cy, unitsPerPx, tanHalf }
}

/** Screen position (CSS px) of an image-plane point b = (bx, by) in r_s units, y up. Valid for DEFAULT_ORBIT. */
export function project(v: View, bx: number, by: number) {
  return { x: v.cx + bx / v.unitsPerPx, y: v.cy - by / v.unitsPerPx }
}
