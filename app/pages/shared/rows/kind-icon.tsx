/**
 * The icon of each kind of step (#608), in the stroke of whoever holds it: a call's head and a fold's summary line. A step with no
 * kind (a tool the bot knows nothing of, or an older bot's line) draws the wrench.
 */
import type { LineKind } from "../reading/message.ts";

const WRENCH =
  "M10 2.5a3.5 3.5 0 0 0-3.2 4.9L2.5 11.7a1.3 1.3 0 0 0 1.8 1.8l4.3-4.3A3.5 3.5 0 0 0 13.4 5l-2 2-2.4-.4L8.6 4.2l2-1.6z";

const PATHS: Record<LineKind, string> = {
  // A terminal window and its prompt.
  shell: "M2.5 3h11v10h-11zM5 6l2 2-2 2M8.5 10.5H11",
  // A page of lines.
  read: "M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 8.5h4M6 11h4",
  // A pencil.
  write: "M11 2.5 13.5 5 6 12.5l-3.2.7.7-3.2zM9.5 4 12 6.5",
  // An open book.
  skill:
    "M8 4.5C6.5 3 4.5 3 2.5 3.5v9c2-.5 4-.5 5.5 1 1.5-1.5 3.5-1.5 5.5-1v-9C11.5 3 9.5 3 8 4.5v9",
  // A robot's head.
  agent: "M3 6h10v7.5H3zM8 6V3.5M6.5 3h3M6 9v1.5M10 9v1.5",
  // A speech bubble.
  message: "M2.5 3h11v8H8l-3.5 2.5V11h-2z",
};

export const KindIcon = ({ kind }: { kind?: LineKind | undefined }) => (
  <svg className="pd-call-mark" viewBox="0 0 16 16" aria-hidden="true" data-kind={kind ?? "tool"}>
    <path d={kind ? PATHS[kind] : WRENCH} />
  </svg>
);
