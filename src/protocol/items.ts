/**
 * What the table (`table.ts`) gives for an item: its header's numbers, the writer, the reader with its checks and the
 * text a search reads (messages design, sections 7 and 11). One piece of code applies every row; each function takes
 * the rows it applies, the table's own by default.
 */
import { bytesEqual, isRecord, jsonObject } from "./bytes.ts";
import { BAD, list, type Shape, text } from "./shape.ts";
import { type Content, type Row, type RowName, type Rows, TABLE, TYPE } from "./table.ts";

/** The three fields of the clear header that say what an item is (messages design 3). */
export interface ItemHead {
  /** 1 message, 2 approval, 3 info; a number the table does not hold is read all the same. */
  type: number;
  /** Which of its type, 0 for none. */
  topic: number;
  /** Whether it ends the item its `re` names. */
  closes: boolean;
}

/** The header of an item of the row `name`; `closes` decides for a row that may close. */
export function head(name: RowName, closes = false, rows: Rows = TABLE): ItemHead {
  const row = rows[name];
  return { type: row.type, topic: row.topic, closes: row.closes === "may" ? closes : row.closes };
}

/** The row of a header, `to` saying whether it is addressed; `undefined` for a type or a topic the table does not hold. */
export function rowOf(h: ItemHead & { to?: unknown }, rows: Rows = TABLE): RowName | undefined {
  if (h.topic !== 0)
    return (Object.keys(rows) as RowName[]).find(
      (name) => rows[name].topic === h.topic && rows[name].type === h.type,
    );
  if (h.type === TYPE.message) return h.closes ? "closing" : h.to ? "prompt" : "text";
  return h.type === TYPE.approval ? "request" : undefined;
}

/** What a device that keeps a copy does with an item of this header: its row's mark, and `copy` for a row this version does not know. */
export function markOf(h: ItemHead & { to?: unknown }): Row["mark"] {
  const name = rowOf(h);
  return name === undefined ? "copy" : TABLE[name].mark;
}

/** Whether an item of this header is of no thread: what lives in the channel or in the person's space, as a name or a bot's state. */
export const ofNoThread = (h: ItemHead & { to?: unknown }): boolean => markOf(h) === "newest";

/** Whether an item of this header starts a turn that no prompt opened: a background report, a scheduled run. */
export const unprompted = (h: ItemHead & { to?: unknown; re?: unknown }): boolean =>
  rowOf(h) === "started" && !h.re;

/** Whether a header is a message item's, of a known topic or not. */
export const isMessage = (h: Pick<ItemHead, "type">): boolean => h.type === TYPE.message;

/** Whether a header is an information item's, of a known topic or not. */
export const isInfo = (h: Pick<ItemHead, "type">): boolean => h.type === TYPE.info;

/** Whether an item of this header is a prompt that begins a thread. */
export const beginsThread = (h: ItemHead & { to?: unknown; thread?: unknown }): boolean =>
  rowOf(h) === "prompt" && !h.thread;

/** The session's bot of the thread `root` opens: the one its opening prompt mentions, from which alone the thread takes a title. */
export const threadBot = <Id>(root: ItemHead & { to?: Id | undefined }): Id | undefined =>
  rowOf(root) === "prompt" ? root.to : undefined;

/** Why the table refuses a header: who wrote it, the class of its channel, `to`, `closes`, `thread` or `re` (messages design 8). */
export type RowRule = "writer" | "class" | "to" | "closes" | "thread" | "re";

/** What the table reads of a header. */
export interface RowHead extends ItemHead {
  sender: Uint8Array;
  to?: Uint8Array | undefined;
  re?: { device: Uint8Array } | undefined;
  thread?: object | undefined;
}

// What a row asks of the fields a header holds, whoever writes it.
function shapeRule(row: Row, h: Omit<RowHead, "sender">): RowRule | undefined {
  if (row.to !== (h.to !== undefined)) return "to";
  if (row.closes !== "may" && row.closes !== h.closes) return "closes";
  if (row.thread !== "may" && (row.thread === "must") !== (h.thread !== undefined)) return "thread";
  const asked = row.re === "own" || row.re === "to" || row.re === "named";
  return (asked && !h.re) || (row.re === "none" && h.re) ? "re" : undefined;
}

/** A device as it writes into a channel: its id, its kind, and whether the channel is a person's space. */
export interface Author {
  sender: Uint8Array;
  by: "app" | "bot";
  space: boolean;
}

/**
 * Whether `author` may queue an item of this header: a row of the table holds its numbers and the header breaks none of its rules
 * (`rowRule`), so that no item waits in an outbox that every reader would skip.
 */
export function mayQueue(h: Omit<RowHead, "sender">, author: Author, rows: Rows = TABLE): boolean {
  const { sender, by, space } = author;
  return rowOf(h, rows) !== undefined && !rowRule({ ...h, sender }, by, space, rows);
}

/**
 * The rule of its row that an item signed by a device of kind `by` breaks, in a channel that is (`space`) a person's
 * space, or nothing. An item of no row breaks none: it is taken, and no reader acts on it (messages design 11).
 */
export function rowRule(
  h: RowHead,
  by: "app" | "bot",
  space: boolean,
  rows: Rows = TABLE,
): RowRule | undefined {
  const name = rowOf(h, rows);
  if (name === undefined) return undefined;
  const row: Row = rows[name];
  if (row.by !== "any" && row.by !== by) return "writer";
  if ((row.place === "space") !== space) return "class";
  const shape = shapeRule(row, h);
  if (shape || !h.re) return shape;
  const { device } = h.re;
  const names = (id: Uint8Array | undefined) => id !== undefined && bytesEqual(device, id);
  const wrong =
    (row.re === "own" && !names(h.sender)) ||
    (row.re === "to" && !names(h.to)) ||
    // A bot's text in a turn names its start; an app's text answers none.
    (row.re === "turn" && !(by === "bot" && names(h.sender)));
  return wrong ? "re" : undefined;
}

/** Calls `visit` for each field `value` holds, at any depth, with its shape and its path. */
function walk(
  shape: Shape<unknown>,
  value: unknown,
  path: string,
  visit: (field: Shape<unknown>, value: unknown, path: string) => void,
): void {
  if (value === undefined || value === null) return;
  const branch = shape.branches?.find((each) => each.is(value));
  if (branch) walk(branch, value, path, visit);
  else if (shape.fields && isRecord(value))
    for (const [key, field] of Object.entries(shape.fields)) {
      const held = value[key];
      if (held === undefined) continue;
      const at = path === "" ? key : `${path}.${key}`;
      visit(field, held, at);
      walk(field, held, at, visit);
    }
  else if (shape.item && typeof value === "object")
    for (const each of Object.values(value)) walk(shape.item, each, path, visit);
}

/** Whether `value`, or a first entry of it, holds the field of `path`. */
function holds(value: unknown, path: readonly string[]): boolean {
  const [key, ...rest] = path;
  if (key === undefined) return true;
  if (Array.isArray(value)) return holds(value[0], path);
  return isRecord(value) && Object.hasOwn(value, key) && holds(value[key], rest);
}

/**
 * Whether `shape` has the field of `path`, a list of keys. A codec's shape names its fields in its sample: below a list
 * the sample leaves empty (`git.repositories`) a path reads as unknown.
 */
function knows(shape: Shape<unknown>, path: readonly string[]): boolean {
  const [key, ...rest] = path;
  if (key === undefined) return true;
  if (shape.fields) {
    const field = Object.hasOwn(shape.fields, key) ? shape.fields[key] : undefined;
    return field !== undefined && knows(field, rest);
  }
  if (shape.item) return knows(shape.item, path);
  if (shape.branches) return shape.branches.some((each) => knows(each, path));
  return holds(shape.sample?.(), path);
}

/**
 * The content of an item of the row `name`: its known fields in the table's order, and `needed`, the fields it holds
 * that no reader may skip. What the row's writer leaves out, and a `skipped` field that does not read, are left out;
 * anything else a reader would not take, and what the row's writer refuses, throws.
 */
export function writeItem<N extends RowName>(
  name: N,
  value: Content<N>,
  rows: Rows = TABLE,
): string {
  const row = rows[name];
  const met = { word: false };
  const read = row.content.read(row.kept?.(value) ?? value, met);
  if (read === BAD || met.word) throw new RangeError(`a ${name} its reader would not take`);
  const marked: string[] = [];
  walk(row.content, read, "", (field, _value, path) => {
    if (field.needed && !marked.includes(path)) marked.push(path);
  });
  const content = JSON.stringify(
    marked.length > 0 ? { ...(read as object), needed: marked } : read,
  );
  if (row.holds && !row.holds(read, read as Record<string, unknown>, content))
    throw new RangeError(`a ${name} its reader would not take`);
  return row.pad ? content.padEnd(row.pad) : content;
}

/** A content as it reads: its value; unknown to this version, which needs a newer one; or unreadable. */
export type ItemReading<T> = { is: "read"; value: T } | { is: "unknown" } | { is: "unreadable" };

const NEEDED = list(text(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);

/**
 * What the content of an item of the row `name` says to a reader of the kind `by`: a key and, for an app, a word it
 * does not know are skipped, and so is a `skipped` field that does not read. It is unknown when `needed` names a
 * field the row lacks, and, to a bot, when an item addressed to it holds a word it does not know.
 */
export function readItem<N extends RowName>(
  name: N,
  content: string,
  by: "app" | "bot",
  rows: Rows = TABLE,
): ItemReading<Content<N>> {
  const row = rows[name];
  const json = jsonObject(content);
  if (!json) return { is: "unreadable" };
  if (json.needed !== undefined) {
    if (!NEEDED.is(json.needed)) return { is: "unreadable" };
    if (!json.needed.every((path) => knows(row.content, path.split(".")))) return { is: "unknown" };
  }
  const met = { word: false, needed: json.needed as readonly string[] | undefined };
  const value = row.content.read(json, met);
  if (value === BAD) return { is: "unreadable" };
  if (met.word && row.to && by === "bot") return { is: "unknown" };
  if (row.holds && !row.holds(value, json, content)) return { is: "unreadable" };
  return { is: "read", value: value as Content<N> };
}

// Whether a search reads `field`, or one under it.
const isSearched = (field: Shape<unknown>): boolean => !!field.searchable || holdsSearchable(field);

// Whether a field of `shape`, or one under it, is one a search reads.
const holdsSearchable = (shape: Shape<unknown>): boolean =>
  !!shape.branches?.some(holdsSearchable) || Object.values(shape.fields ?? {}).some(isSearched);

/** Whether a search opens the messages of row `name` (messages design 7): a field of its content is searchable, and the table does not leave the row out. */
export function searched(name: RowName, rows: Rows = TABLE): boolean {
  const row: Row = rows[name];
  return !row.unsearched && holdsSearchable(row.content);
}

/** The fields of a content of row `name` that a search reads, or reads under. */
export const searchedFields = (name: RowName, rows: Rows = TABLE): string[] =>
  Object.entries((rows[name] as Row).content.fields ?? {})
    .filter(([, field]) => isSearched(field))
    .map(([key]) => key);

/** The text a search reads in a content: its searchable fields, one to a line; `undefined` for none. */
export function searchText<N extends RowName>(
  name: N,
  value: Content<N>,
  rows: Rows = TABLE,
): string | undefined {
  const found: string[] = [];
  walk(rows[name].content, value, "", (field, held) => {
    if (!field.searchable) return;
    for (const each of Array.isArray(held) ? held : [held])
      if (typeof each === "string" && each !== "") found.push(each);
  });
  return found.length > 0 ? found.join("\n") : undefined;
}
