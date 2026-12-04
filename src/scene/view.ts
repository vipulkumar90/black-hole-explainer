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
  /** tan(half vertical FOV) */
  tanHalf: number
  dist: number
  elev: number
}

export const CAMERA_DIST = 26
export const CAMERA_ELEV = 0.13 // ~7.5° above the disk: the far side wraps clearly over the top
export const PLATE_BREAKPOINT = 900 // ≥ this width: "plate and page" split

export function computeView(w: number, h: number, variant: SceneVariant): View {
  let cx: number, cy: number, plateW: number
  if (variant === 'sandbox') {
    cx = w / 2
    cy = h / 2
    plateW = w
  } else if (w >= PLATE_BREAKPOINT) {
    plateW = w * 0.6 // page column takes the right ~40%
    cx = plateW / 2 + w * 0.02
    cy = h * 0.5
  } else {
    plateW = w
    cx = w / 2
    cy = h * 0.34
  }
  // Fit the disk (≈ 26 r_s across) into the plate width, and the lensed halo (≈ 14 r_s tall) into the height.
  const unitsPerPx = Math.max(26 / (plateW * 0.94), 14 / (h * (w >= PLATE_BREAKPOINT ? 0.62 : 0.5)))
  const tanHalf = (unitsPerPx * (h / 2)) / CAMERA_DIST
  return { cx, cy, unitsPerPx, tanHalf, dist: CAMERA_DIST, elev: CAMERA_ELEV }
}

/** Screen position (CSS px) of an image-plane point b = (bx, by) in r_s units, y up. */
export function project(v: View, bx: number, by: number) {
  return { x: v.cx + bx / v.unitsPerPx, y: v.cy - by / v.unitsPerPx }
}
