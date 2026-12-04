/**
 * One "label → value" line of a widget's results. Put several inside a <dl className="readouts">.
 * Numbers use tabular figures so they don't jiggle as a slider moves.
 */

import type { ReactNode } from "react";
import "./widgets.css";

export function Readout({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="readout">
      <dt>{label}</dt>
      <dd className="tabular">{children}</dd>
    </div>
  );
}
