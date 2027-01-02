/**
 * Where a thread's list draws the message of a search's result (first design 2.5): the row that holds it, found among the rows drawn. A message the list draws no row for stands at the nearest
 * drawn row before it, the thread's opening message counting as one: it has no `data-row`, so the list goes to its top. No DOM here.
 */
import { TOP } from "../column/reveal.ts";
import { fold, matches } from "../match.ts";
import type { Channel } from "../reading/channel.ts";
import { messageAt } from "../reading/derived.ts";
import { type Ref, refKey } from "../reading/ids.ts";
import type { Thread } from "../reading/thread.ts";
import { rowId, type ThreadRow } from "./thread-rows.ts";

/** A row of the thread's list, and whether it holds the message asked for: only then it is marked. */
export interface ThreadPlace {
  /** The row's `data-row`, or `TOP`. */
  readonly row: string;
  readonly exact: boolean;
  /** The `data-row` of the call the hit is, when a fold of the list hides it: the list opens that fold, and the call's own row is what it reveals. */
  readonly unfold?: string;
}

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

/** The segments of the reply of the turn `ref` starts, in order. */
const segmentsOf = (thread: Thread, ref: Ref) =>
  (thread.segments.get(refKey(ref)) ?? []).flatMap((i) => {
    const item = thread.items[i];
    return item?.item === "answer" ? [item] : [];
  });

/**
 * The segment a closing message's words stand in, among those of its own turn alone (U4 cr5): the one that holds the match, or the reply's
 * first when a step cut the match in two.
 */
function segmentOf(thread: Thread, channel: Channel, position: number, words: string) {
  const message = messageAt(channel, position);
  if (message?.row !== "closing" || !message.re) return undefined;
  const own = segmentsOf(thread, message.re);
  const needle = fold(words);
  return own.find((segment) => matches(fold(segment.markdown), needle)) ?? own[0];
}

/**
 * Where the thread's list, drawn as `rows`, has the message at `position`, in which `words` were searched; none when it draws no row at all.
 * It is asked of what is drawn at the moment: the whole thread in place of the copy's drawing gives an answer's segment another row and folds
 * the steps (local copy design 7).
 */
export function threadPlace(
  channel: Channel,
  thread: Thread,
  rows: readonly ThreadRow[],
  position: number,
  words = "",
): ThreadPlace | undefined {
  // A closing message's hit is in one of the turn's segments, wherever that stands.
  const segment = segmentOf(thread, channel, position, words);
  const holder =
    segment && rows.find((row) => row.content.is === "segment" && row.content.answer === segment);
  if (holder) return { row: holder.id, exact: true };
  // The row that holds the hit: its own, or the fold a call of it stands in.
  const own = rows.find(
    (row) =>
      positionOf(row) === position ||
      (row.content.is === "fold" &&
        row.content.fold.lines.some((line) => line.position === position)),
  );
  if (own) {
    const call =
      own.content.is === "fold"
        ? own.content.fold.lines.find((line) => line.position === position)
        : undefined;
    return { row: own.id, exact: true, ...(call && { unfold: rowId(call) }) };
  }
  // No row draws it: the nearest row before it, the opening message counting as one (the top of the list), else the first after it.
  const drawn = [
    ...(thread.root ? [{ position: thread.root.position, row: TOP }] : []),
    ...rows.flatMap((row) => {
      const position = positionOf(row);
      return position === undefined ? [] : [{ position, row: row.id }];
    }),
  ];
  const before = drawn.filter((d) => d.position <= position);
  const pool = before.length > 0 ? before : drawn;
  const near = pool.reduce<(typeof drawn)[number] | undefined>(
    (a, b) =>
      a === undefined || (before.length > 0 ? b.position > a.position : b.position < a.position)
        ? b
        : a,
    undefined,
  );
  return near && { row: near.row, exact: false };
}
