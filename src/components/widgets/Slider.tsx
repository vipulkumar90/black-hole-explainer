/**
 * Labelled range slider with a live value readout, used by the story widgets.
 * Styling comes from src/styles/controls.css (44px touch target, filled track, visible keyboard focus).
 * `valueText` is what is shown (and announced to screen readers); the numeric value drives the input.
 */

import type { CSSProperties } from "react";
import "../../styles/controls.css";

type Props = {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Text shown next to the label and read out by assistive tech, e.g. "12 M☉". */
  valueText: string;
  /** id of a paragraph that explains the control. */
  describedBy?: string;
};

export function Slider({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  valueText,
  describedBy,
}: Props) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="control">
      <div className="control__head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="tabular">
          {valueText}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ "--fill": `${fill}%` } as CSSProperties}
        aria-valuetext={valueText}
        aria-describedby={describedBy}
      />
    </div>
  );
}
