import type { ReactNode } from "react";
import "./pill.css";

export type Tone = "good" | "bad" | "waiting" | "neutral";

/** A pill of a state (GithubPillView): the colour says whether it is good, bad, waiting or neither; `spoken` is what a screen reader says in place of the text. */
export function Pill({
  tone,
  spoken,
  children,
}: {
  tone: Tone;
  spoken?: string;
  children: ReactNode;
}) {
  const name = spoken === undefined ? {} : { role: "img", "aria-label": spoken };
  return (
    <span className={`pd-pill pd-pill-${tone}`} {...name}>
      {children}
    </span>
  );
}

/** The count of sessions waiting for the person (WaitingBadge), in the agent's amber. */
export function Badge({ count }: { count: number }) {
  return (
    <span className="pd-badge" role="img" aria-label={`${count} waiting for you`}>
      {count}
    </span>
  );
}
