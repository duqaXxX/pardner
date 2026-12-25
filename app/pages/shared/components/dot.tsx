import "./dot.css";

/**
 * The one dot of the app: it marks a reply not read, in the brand colour, or with `waiting` a request that waits for the owner, in the waiting red.
 * Given a `label` it is an image a screen reader names; without one it is decoration of a control that is already named.
 */
export const Dot = ({ waiting, label }: { waiting?: boolean; label?: string }) => (
  <span
    className="pd-dot"
    data-waiting={waiting ? "" : undefined}
    {...(label !== undefined && { role: "img", "aria-label": label })}
  />
);
