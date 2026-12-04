/**
 * Log-scale sliders. One slider has to cover a pebble to a supermassive black hole, so it moves through
 * orders of magnitude evenly instead of linearly. t is the slider position 0–1; v is the real value.
 */

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Slider position (0–1) → value between min and max, evenly spaced in log. */
export function fromSlider(t: number, min: number, max: number): number {
  return min * Math.pow(max / min, clamp01(t));
}

/** Value → slider position (0–1). The inverse of fromSlider; clamps values outside the range. */
export function toSlider(v: number, min: number, max: number): number {
  if (!(v > 0)) return 0;
  return clamp01(Math.log(v / min) / Math.log(max / min));
}
