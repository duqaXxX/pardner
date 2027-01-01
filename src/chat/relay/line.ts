/**
 * A turn's line as the thread carries it (turn work design 2.2, 2.5): the core's `TaskUpdate` without
 * the fields the app never reads, kept within the room a message body has.
 */

import { type TurnEnding, turnEnd } from "../../protocol/bot-reader.ts";
import { type ItemHead, readItem, rowOf, writeItem } from "../../protocol/items.ts";
import type { Content } from "../../protocol/table.ts";
import { cutLines } from "../../text.ts";
import type { TaskUpdate } from "../seam.ts";

/** What a request's body may hold: the frame (1 MiB, PD 6.7) less room for the header, the signature and the seal. */
export const REQUEST_ROOM = 1_048_576 - 4096;

/** The line as written: `startedAt` in wall-clock milliseconds, no id or tool name, and `fold` carried. */
export type Line = Omit<TaskUpdate, "id" | "name" | "startedAt"> & {
  readonly startedAt: number | null;
};

/**
 * A `line`'s content, whole, or a `line-change`'s, with the fields that changed alone. `at`: the texts of its turn
 * before it. `of`: the line whose images it is. `scheduledAt`: when a scheduled task ran.
 */
export type LinePart = Partial<Line> & {
  readonly at?: number;
  readonly of?: string;
  readonly scheduledAt?: number;
};

/** A field of a line that may be cut: how it is read and set. */
type Cut = readonly [
  get: (l: LinePart) => string | null | undefined,
  set: (l: LinePart, v: string) => LinePart,
];

/** A step's output, which is cut from the middle when its call failed. */
const STEP_OUTPUT = (l: LinePart) => l.detail?.output;

/** The fields that may be cut, in the order that breaks a tie (the preview's body first). */
const CUTS: readonly Cut[] = [
  [
    (l) => l.preview?.body ?? null,
    (l, v) => ({ ...l, preview: l.preview && { ...l.preview, body: v } }),
  ],
  [(l) => l.details, (l, v) => ({ ...l, details: v })],
  [(l) => l.output, (l, v) => ({ ...l, output: v })],
  [STEP_OUTPUT, (l, v) => ({ ...l, detail: { ...l.detail, output: v } })],
  [(l) => l.detail?.input ?? null, (l, v) => ({ ...l, detail: { ...l.detail, input: v } })],
];

/**
 * The longest path a line keeps, in bytes of UTF-8 as escaped in JSON: a longer one is dropped,
 * never cut, since a cut path names another file. It is a room in the line, the same on every
 * system (Linux's `PATH_MAX`), so not this system's limit on a path (`core/work/trace-events.ts`).
 */
const PATH_ROOM = 4096;

/** The bytes `text` takes inside a JSON string, quotes left out. */
const escaped = (text: string) => Buffer.byteLength(JSON.stringify(text)) - 2;

/**
 * The content of a `line` or a `line-change` of `line` within `room` bytes of UTF-8, or undefined when cutting the
 * fields of `CUTS` is not enough. The longest of them is cut to the room the rest leaves (whole lines and
 * `… +N lines`, `cutLines`; the output of a `failed` call keeps its end), and when cutting it to its shortest form
 * is not enough the next longest is cut too.
 */
export function fitLine(
  row: "line" | "line-change",
  line: LinePart,
  room: number,
  failed = line.status === "error",
): string | undefined {
  // The path is no field to cut (a cut one opens another file): when it is over `PATH_ROOM`, or the line does
  // not fit with it, the line goes without it.
  const { path, ...rest } = line;
  if (path !== undefined && escaped(path) <= PATH_ROOM) {
    const fitted = fitFields(row, line, room, failed);
    if (fitted !== undefined) return fitted;
  }
  return fitFields(row, rest, room, failed);
}

/** Under this room left for one more text of a closing message, the text is left out and not cut. */
const TEXT_ROOM = 64;

/**
 * The content of the closing message that holds `closing` within `room` bytes of UTF-8 (messages design 5):
 * over it, the texts that fit whole, the next one cut (`cutLines`), the rest left out, and `cut` says so.
 */
export function fitClosing(closing: Content<"closing">, room: number): string {
  const whole = writeItem("closing", closing);
  if (Buffer.byteLength(whole) <= room) return whole;
  const texts: string[] = [];
  const body = (all: string[]) => writeItem("closing", { ...closing, texts: all, cut: true });
  for (const text of closing.texts) {
    const spare = room - Buffer.byteLength(body([...texts, ""]));
    if (escaped(text) <= spare) {
      texts.push(text);
      continue;
    }
    if (spare >= TEXT_ROOM || texts.length === 0)
      texts.push(cutLines(text, spare, { size: escaped }));
    break;
  }
  return body(texts);
}

/** `draft`, a closing message cut to the room of one message. */
export function fitEnd<T extends ItemHead & { content: string }>(draft: T): T {
  // One within the room is as it was written: nothing to read back.
  if (rowOf(draft) !== "closing" || Buffer.byteLength(draft.content) <= REQUEST_ROOM) return draft;
  const read = readItem("closing", draft.content, "bot");
  return read.is === "read" ? { ...draft, content: fitClosing(read.value, REQUEST_ROOM) } : draft;
}

/** The item that ends a turn of `texts` (`turnEnd`), within the room of one message. */
export const turnEndDraft = (texts: readonly string[], how?: TurnEnding) =>
  fitEnd(turnEnd(texts, how));

function fitFields(
  row: "line" | "line-change",
  line: LinePart,
  room: number,
  failed: boolean,
): string | undefined {
  // Measured before the table writes it: it leaves out a field it cannot read, an emptied one among them, and
  // never adds, so what is measured is never under what is written.
  const size = (l: LinePart) => Buffer.byteLength(JSON.stringify(l));
  let current = line;
  const open = CUTS.filter(([get]) => (get(line) ?? "") !== "").sort(
    (x, y) => (y[0](line)?.length ?? 0) - (x[0](line)?.length ?? 0),
  );
  for (const [get, set] of open) {
    if (size(current) <= room) break;
    const rest = size(set(current, ""));
    const spare = room - rest; // `rest` holds the field's quotes
    const cut = cutLines(get(current) as string, spare, {
      size: escaped,
      keepEnd: failed && get === STEP_OUTPUT,
    });
    current = set(current, cut);
  }
  return size(current) <= room ? writeItem(row, current as never) : undefined;
}
