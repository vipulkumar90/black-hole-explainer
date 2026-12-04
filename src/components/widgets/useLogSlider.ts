/**
 * State for a slider that covers many orders of magnitude on a log scale (see logSlider.ts). Returns the current
 * real value and the position props to spread onto <Slider>: `<Slider {...m.props} id label valueText />`.
 * `steps` is the slider's resolution; the starting value is rounded to the nearest step.
 */

import { useState } from 'react'
import { fromSlider, toSlider } from './logSlider'

export function useLogSlider(min: number, max: number, initial: number, steps = 1000) {
  const [pos, setPos] = useState(() => Math.round(toSlider(initial, min, max) * steps))
  return {
    value: fromSlider(pos / steps, min, max),
    props: { value: pos, min: 0, max: steps, onChange: setPos },
  }
}
