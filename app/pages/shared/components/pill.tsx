import type { CSSProperties, ReactNode } from "react";
import "./pill.css";

/** `running` is a session that runs and `wait` one that waits for the owner; `pending` is the amber of anything else that is not settled. */
export type Tone = "good" | "bad" | "pending" | "neutral" | "merged" | "running" | "wait";

/**
 * A pill of a state: the colour says which state, by `tone`; `spoken` is what a screen reader says in place of the text.
 * `color`, six hex digits the caller has checked, is a label's own colour and takes the tone's place.
 */
export function Pill({
  tone,
  spoken,
  color,
  children,
}: {
  tone: Tone;
  spoken?: string;
  color?: string;
  children: ReactNode;
}) {
  const name = spoken === undefined ? {} : { role: "img", "aria-label": spoken };
  const tint =
    color === undefined
      ? { className: `pd-pill pd-pill-${tone}` }
      : {
          className: "pd-pill pd-pill-label",
          style: { "--pd-label-color": `#${color}` } as CSSProperties,
        };
  return (
    <span {...tint} {...name}>
      {children}
    </span>
  );
}

/** The count of sessions waiting for the person, in the waiting red. */
export function Badge({ count }: { count: number }) {
  return (
    <span className="pd-badge" role="img" aria-label={`${count} waiting for you`}>
      {count}
    </span>
  );
}
