/**
 * "Pick one of a few" control for widgets: native radio buttons styled as a row of chips.
 * Native radios give arrow-key navigation and screen-reader semantics for free; the chip is just the label.
 */

import "./widgets.css";

export type PickerOption = { id: string; label: string };

type Props = {
  /** Unique per picker on the page (groups the radios). */
  name: string;
  legend: string;
  options: readonly PickerOption[];
  value: string;
  onChange: (id: string) => void;
};

export function Picker({ name, legend, options, value, onChange }: Props) {
  return (
    <fieldset className="picker">
      <legend className="visually-hidden">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className="picker__opt">
          <input
            type="radio"
            name={name}
            value={o.id}
            checked={o.id === value}
            onChange={() => onChange(o.id)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
