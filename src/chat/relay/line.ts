/**
 * A turn's line as the thread carries it (turn work design 2.2, 2.5): the core's `TaskUpdate` without
 * the fields the app never reads, kept within the room a message body has.
 */

import { cutLines } from "../../text.ts";
import type { TaskUpdate } from "../seam.ts";

/** What a request's body may hold: the frame (1 MiB, PD 6.7) less room for the header, the signature and the seal. */
export const REQUEST_ROOM = 1_048_576 - 4096;

/** The line as written: `startedAt` in wall-clock milliseconds, no id or tool name, and `fold` carried. */
export type Line = Omit<TaskUpdate, "id" | "name" | "startedAt"> & {
  readonly startedAt: number | null;
};

/** A field of a line that may be cut: how it is read, set and, for a failure's output, cut from the middle. */
type Cut = readonly [
  get: (l: Line) => string | null,
  set: (l: Line, v: string) => Line,
  keepEnd?: (l: Line) => boolean,
];

/** The fields that may be cut, in the order that breaks a tie (the preview's body first). */
const CUTS: readonly Cut[] = [
  [
    (l) => l.preview?.body ?? null,
    (l, v) => ({ ...l, preview: l.preview && { ...l.preview, body: v } }),
  ],
  [(l) => l.details, (l, v) => ({ ...l, details: v })],
  [(l) => l.output, (l, v) => ({ ...l, output: v })],
  [
    (l) => l.detail?.output ?? null,
    (l, v) => ({ ...l, detail: { ...l.detail, output: v } }),
    (l) => l.status === "error",
  ],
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
 * The serialized body of `line` (`frame` holds the fields before the line) within `room` bytes of UTF-8,
 * or undefined when cutting the fields of `CUTS` is not enough. The longest of them is cut to the room
 * the rest leaves (whole lines and `… +N lines`, `cutLines`; a failed call's output keeps its end), and
 * when cutting it to its shortest form is not enough the next longest is cut too.
 */
export function fitLine(frame: object, line: Line, room: number): string | undefined {
  // The path is no field to cut (a cut one opens another file): when it is over `PATH_ROOM`, or the line does
  // not fit with it, the line goes without it.
  const { path, ...rest } = line;
  if (path !== undefined && escaped(path) <= PATH_ROOM) {
    const fitted = fitFields(frame, line, room);
    if (fitted !== undefined) return fitted;
  }
  return fitFields(frame, rest, room);
}

function fitFields(frame: object, line: Line, room: number): string | undefined {
  const body = (l: Line) => JSON.stringify({ ...frame, task: l });
  let current = line;
  const open = CUTS.filter(([get]) => (get(line) ?? "") !== "").sort(
    (x, y) => (y[0](line)?.length ?? 0) - (x[0](line)?.length ?? 0),
  );
  for (const [get, set, keepEnd] of open) {
    if (Buffer.byteLength(body(current)) <= room) break;
    const rest = Buffer.byteLength(body(set(current, "")));
    const spare = room - rest; // `rest` holds the field's quotes
    const cut = cutLines(get(current) as string, spare, {
      size: escaped,
      keepEnd: keepEnd?.(current) ?? false,
    });
    current = set(current, cut);
  }
  const json = body(current);
  return Buffer.byteLength(json) <= room ? json : undefined;
}
