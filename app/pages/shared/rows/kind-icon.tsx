/**
 * The icon of each kind of step (#608), in the stroke of whoever holds it: a call's head and a fold's summary line. A step with no
 * kind (a tool the bot knows nothing of, or an older bot's line) draws the wrench.
 */
import { KindMark } from "../icons.tsx";
import type { LineKind } from "../reading/message.ts";

const SHAPES: Record<LineKind, Parameters<typeof KindMark>[0]["shape"]> = {
  shell: "terminal",
  read: "page",
  write: "pencil",
  skill: "book",
  agent: "robot",
  message: "bubble",
};

export const KindIcon = ({ kind }: { kind?: LineKind | undefined }) => (
  <KindMark
    className="pd-call-mark"
    data-kind={kind ?? "tool"}
    shape={kind ? SHAPES[kind] : "wrench"}
  />
);
