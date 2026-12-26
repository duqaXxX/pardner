import type { Attention, TabStatus, Work } from "../../../host-interface.ts";
import { StateGlyph } from "../state/glyph.tsx";
import { Arc } from "./arc.tsx";
import { Dot } from "./dot.tsx";

/** What a screen reader hears of each sign; an arc with no words is silent, where the row beside it says the same. */
interface SignWords {
  readonly waiting: string;
  readonly unread: string;
  readonly running?: string;
  readonly still?: string;
}

const WORDS: SignWords = {
  waiting: "Needs your attention",
  unread: "Needs your attention",
  running: "Running",
  still: "Queued or offline",
};

/**
 * The one sign of a thread on its window's tab and head and in the iPhone's session list, the first that applies: a request waits, the thread works, a reply is not read,
 * its status. The head passes no status, which its tag says.
 */
export function ThreadSign({
  mark,
  work,
  status,
  words = WORDS,
}: {
  mark?: Attention | undefined;
  work?: Work | undefined;
  status?: TabStatus | undefined;
  words?: SignWords;
}) {
  if (mark === "waiting") return <Dot waiting label={words.waiting} />;
  if (work !== undefined) return <Arc work={work} label={words[work]} />;
  if (mark !== undefined) return <Dot label={words.unread} />;
  return status === undefined ? null : <StateGlyph status={status} />;
}
