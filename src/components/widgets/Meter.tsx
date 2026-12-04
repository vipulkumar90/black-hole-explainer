/**
 * A horizontal bar showing a 0–1 fraction, with a label at the far end ("speed of light").
 * Decorative: the numbers are always in the readouts next to it, so it is hidden from screen readers.
 * The fill animates its width (tokens make that instant under reduced motion) and never vanishes completely.
 */

import type { CSSProperties } from "react";
import "./widgets.css";

export function Meter({
  fraction,
  endLabel,
}: {
  fraction: number;
  endLabel: string;
}) {
  const f = Math.min(1, Math.max(0, fraction));
  return (
    <div className="meter" aria-hidden="true">
      <div className="meter__track">
        <div
          className={`meter__fill ${f >= 0.9999 ? "is-full" : ""}`}
          style={{ "--f": f } as CSSProperties}
        />
      </div>
      <span className="meter__end">{endLabel}</span>
    </div>
  );
}
