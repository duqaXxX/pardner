import type { TabStatus } from "../../../host-interface.ts";
import { ArrowUp, Eye, TickCard } from "../icons.tsx";
import { STATE_WORDS } from "./state.ts";
import "./control.css";

const GLYPHS = { verify: Eye, publish: ArrowUp, done: TickCard };

/** A thread's status as an icon in the status colour, named by its word: where there is no room for the tag (a thread window's tab). */
export function StateGlyph({ status }: { status: TabStatus }) {
  const Glyph = GLYPHS[status];
  return (
    <Glyph
      className="pd-state-glyph"
      data-state={status}
      size={13}
      stroke={2}
      label={STATE_WORDS[status]}
    />
  );
}
