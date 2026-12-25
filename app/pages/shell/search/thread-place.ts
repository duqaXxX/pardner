/**
 * Where a result of a thread opens (design 4.4, first design 2.5): a typed word's answer is drawn under its block in the conversation, so such a result opens there; any other thread opens
 * in the side column, at the row of its list that holds the hit. A hit the list draws no row for opens at the nearest drawn row before it, the thread's opening message counting as one: it
 * has no `data-row`, so the list goes to its top. A hit on the opening message itself carries no `thread` (a prompt that opens a thread is a message of the channel's timeline, which the
 * channel's opening takes), so the top is reached only as the nearest row before another hit. A hit on the session's title, which no row draws, opens the thread from its start. No DOM here.
 */
import { KIND_ANSWER, KIND_PART } from "../../../../src/protocol/kinds.ts";
import { TOP } from "../../shared/column/reveal.ts";
import { fold, matches } from "../../shared/match.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { messageAt } from "../../shared/reading/derived.ts";
import { type Ref, refKey } from "../../shared/reading/ids.ts";
import { isWord, type Thread } from "../../shared/reading/thread.ts";
import { buildRows, rowId, type ThreadRow } from "../../shared/rows/thread-rows.ts";
import type { Opening } from "./results.ts";

/** The row of the thread's list a result opens at, and whether it holds the hit itself: only then it is marked. */
export interface ThreadPlace {
  /** The row's `data-row`, or `TOP`. */
  readonly row: string;
  readonly exact: boolean;
  /** The `data-row` of the call the hit is, when a fold of the list hides it: the list opens that fold, and the call's own row is what the opening reveals and marks. */
  readonly unfold?: string;
  /** The words searched, where `exact`: the opening adds them (`opening.ts`). */
  readonly words?: string;
}

export type ThreadWay =
  /** The thread is a typed word's: its prompt's block of the conversation, at `position`, is where the result opens. */
  | { readonly is: "word"; readonly position: number }
  /** The thread opens in the side column; `place` is none when it draws no row at all. */
  | { readonly is: "session"; readonly place: ThreadPlace | undefined };

/** The position a row stands at in the relay's sequence; none for a preview's body row, which belongs to the call above it, and for the turn's length, which no hit is. */
function positionOf({ content }: ThreadRow): number | undefined {
  switch (content.is) {
    case "message":
      return content.message.position;
    case "unreadable":
      return content.first.position;
    case "segment":
      return content.answer.position;
    case "line":
      return content.line.position;
    case "fold":
      return content.fold.lines[0]?.position;
    case "body":
    case "worked":
      return undefined;
  }
}

/** The segments of the answer `ref` names, in order. */
const segmentsOf = (thread: Thread, ref: Ref) =>
  (thread.segments.get(refKey(ref)) ?? []).flatMap((i) => {
    const item = thread.items[i];
    return item?.item === "answer" ? [item] : [];
  });

/**
 * The row an answer's hit opens at, among the segments of its own answer alone (U4 cr5). A kind 5 hit takes the segment that holds the match, or the answer's first when a call
 * cut the match in two; a kind 4 part, the last segment of its answer that starts at or before it, which is its own when it joined the segment before.
 */
function segmentOf(thread: Thread, channel: Channel, { result, query }: Opening) {
  if (result.kind === KIND_ANSWER) {
    const own = segmentsOf(thread, { device: result.sender, name: result.name });
    const needle = fold(query);
    return own.find((segment) => matches(fold(segment.markdown), needle)) ?? own[0];
  }
  const part = result.kind === KIND_PART ? messageAt(channel, result.position)?.re : undefined;
  return (
    part && segmentsOf(thread, part).findLast((segment) => segment.position <= result.position)
  );
}

/** Where the thread opens the result and, for a session's thread, the row; none when the reading holds no such thread. */
export function threadWay(channel: Channel | undefined, opening: Opening): ThreadWay | undefined {
  const { result } = opening;
  const thread = result.thread === undefined ? undefined : channel?.threads.get(result.thread);
  if (!channel || !thread) return undefined;
  if (isWord(thread)) return thread.root && { is: "word", position: thread.root.position };
  // The title message comes after the thread's first turn: the nearest row before it would open the thread in the middle.
  if (result.title) return { is: "session", place: { row: TOP, exact: false } };
  const rows = buildRows(
    thread,
    () => false,
    () => false,
    true,
  );
  const at = (row: string, exact: boolean, unfold?: string): ThreadWay => ({
    is: "session",
    place: { row, exact, ...(unfold !== undefined && { unfold }) },
  });
  // The row that holds the hit: its own, or the fold a call of it stands in.
  const own = rows.find(
    (row) =>
      positionOf(row) === result.position ||
      (row.content.is === "fold" &&
        row.content.fold.lines.some((line) => line.position === result.position)),
  );
  if (own) {
    const call =
      own.content.is === "fold"
        ? own.content.fold.lines.find((line) => line.position === result.position)
        : undefined;
    return at(own.id, true, call && rowId(call));
  }
  const segment = segmentOf(thread, channel, opening);
  const holder =
    segment && rows.find((row) => row.content.is === "segment" && row.content.answer === segment);
  if (holder) return at(holder.id, true);
  // No row draws it: the nearest row before it, the opening message counting as one (the top of the list), else the first after it.
  const drawn = [
    ...(thread.root ? [{ position: thread.root.position, row: TOP }] : []),
    ...rows.flatMap((row) => {
      const position = positionOf(row);
      return position === undefined ? [] : [{ position, row: row.id }];
    }),
  ];
  const before = drawn.filter((d) => d.position <= result.position);
  const pool = before.length > 0 ? before : drawn;
  const near = pool.reduce<(typeof drawn)[number] | undefined>(
    (a, b) =>
      a === undefined || (before.length > 0 ? b.position > a.position : b.position < a.position)
        ? b
        : a,
    undefined,
  );
  return near ? at(near.row, false) : { is: "session", place: undefined };
}
