import type { Work } from "../../../host-interface.ts";
import "./arc.css";

/** The one arc of a running session: on the board's row, a thread window's tab and head, and the iPhone's session list. */
export const Arc = ({ work, label }: { work: Work; label?: string | undefined }) => (
  <span
    className="pd-board-spin"
    data-still={work === "still" || undefined}
    {...(label !== undefined && { role: "img", "aria-label": label })}
  />
);
