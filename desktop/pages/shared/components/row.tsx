import type { ReactNode } from "react";
import { Badge } from "./pill.tsx";
import "./row.css";

export interface RowProps {
  id?: string;
  name: string;
  chosen?: boolean;
  /** The sessions waiting for the person, shown as a badge; none, or zero, shows nothing. */
  waiting?: number;
  /** A control that shows on the row while the pointer is over it or the keyboard is in it (the `…` menu). */
  action?: ReactNode;
  onChoose(): void;
}

/** A channel's row of the sidebar (ChannelRow): `#` and the name, the chosen one raised, the waiting count, and a trailing action on hover and on keyboard focus. */
export function Row({ id, name, chosen = false, waiting, action, onChoose }: RowProps) {
  const classes = [
    "pd-row",
    chosen && "pd-row-chosen",
    action !== undefined && "pd-row-with-action",
  ];
  return (
    <div id={id} className={classes.filter(Boolean).join(" ")}>
      <button
        type="button"
        className="pd-row-main"
        aria-current={chosen ? "true" : undefined}
        onClick={onChoose}
      >
        <span className="pd-row-hash" aria-hidden="true">
          #
        </span>
        <span className="pd-row-name">{name}</span>
        {waiting !== undefined && waiting > 0 && <Badge count={waiting} />}
      </button>
      {action !== undefined && <div className="pd-row-action">{action}</div>}
    </div>
  );
}
