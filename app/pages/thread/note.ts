/**
 * The thread's note (thread fields design 7) as the head reads and writes it: the note shown, from this device's outbox while a note it saved is
 * not placed, else the fold's; whether one may be written; what leaving its field does; the message a save sends; and where a saved note stands
 * until the relay places or refuses it. A note is Markdown, written by the composer's field: what a save sends is chosen here from the
 * field's model. No DOM here.
 */

import { MAX_NOTE, readField } from "../../../src/protocol/fields.ts";
import { KIND_EDIT } from "../../../src/protocol/kinds.ts";
import type { ArgOf, OutboxItem, Sent } from "../../host-interface.ts";
import { type Block, block, type Doc, doc, lengthOf, run } from "../composer/field/model.ts";
import { parse } from "../composer/field/parse.ts";
import { serialize } from "../composer/field/serialize.ts";
import { type Hex, refKey, refOfKey } from "../shared/reading/ids.ts";
import type { Thread, ThreadNote } from "../shared/reading/thread.ts";

/** What the head shows of the note. */
export interface NoteView {
  /** The note; empty for none. */
  readonly text: string;
  /** The newest note did not read on this device: none is shown or offered, so that none is written over it. */
  readonly locked: boolean;
}

/**
 * The note's popover while it is not closed: its field (`edit`, `failed` after a send that did not go), or a note on its way (`saving`, hidden)
 * until the relay places it or refuses it (`edit` again). `shown` is whether the popover is up: a hidden `edit` keeps its text, and one that
 * `waits` is shown again as soon as the head is not `inert` (under a card over the window). `base` is the note the field opened on; `since` the place of the
 * thread's note when it was sent; `name` the outbox item's, once the call answered; `listed` once the outbox named it. `doc` is the field's
 * model of `text`, none until the field was edited.
 */
export type NoteOpen =
  | {
      readonly is: "edit";
      readonly base: string;
      readonly text: string;
      readonly doc?: Doc;
      readonly shown: boolean;
      readonly waits?: true;
      readonly failed?: true;
    }
  | {
      readonly is: "saving";
      readonly base: string;
      readonly text: string;
      readonly since: number;
      readonly name?: string;
      readonly listed: boolean;
      readonly shown: false;
    };

/** Whether `text` is over what a note holds, counted as code points. */
export const tooLong = (text: string): boolean => [...text].length > MAX_NOTE;

const readsBack = (text: string): boolean => serialize(parse(text)) === text;

/** `b` without the blanks at its end; a code block's are its own. */
function trimmed(b: Block): Block {
  if (b.type === "code") return b;
  const runs = [...b.runs];
  for (let last = runs.at(-1); last !== undefined; last = runs.at(-1)) {
    const text = last.text.trimEnd();
    if (text !== "") {
      runs[runs.length - 1] = run(text, last.marks);
      break;
    }
    runs.pop();
  }
  return block(b.type, runs);
}

/**
 * The text a save of the field `open` sends. The field's own Markdown does not always read back (an empty line between two blocks, an empty
 * list item or quote line, a Return at the end, a blank after a mark) and would reopen as raw signs, so a formatted one is written again
 * without its empty blocks and trailing blanks, if that reads back. An empty line inside a code block is its own and stays. The choice is
 * made from the field's model: a text with no formatting goes as typed, whatever it would read as.
 */
export function sentText(open: { readonly text: string; readonly doc?: Doc }): string {
  const { text, doc: model } = open;
  if (model === undefined || readsBack(text)) return text;
  if (
    model.blocks.every((b) => b.type === "p" && b.runs.every((r) => !Object.keys(r.marks).length))
  )
    return text;
  const blocks = model.blocks.map(trimmed);
  while (blocks.length > 0 && lengthOf(blocks.at(-1) as Block) === 0) blocks.pop();
  const kept = blocks.filter((b) => b.type === "code" || lengthOf(b) > 0);
  const canonical = serialize(doc(kept));
  return readsBack(canonical) ? canonical : text;
}

/**
 * What leaving the field `open` does, the note being `now`: close it with nothing sent, keep it up with the line that says why it is not saved,
 * hide a failure the owner has not touched since (only `key`, which is Cmd+Enter or `Keep mine`, sends it again), or send it.
 */
export function commitOf(
  open: Extract<NoteOpen, { is: "edit" }>,
  now: NoteView,
  trigger: "leave" | "key",
): "none" | "stay" | "hide" | "send" {
  if (open.text === open.base || open.text === now.text) return "none";
  const sent = sentText(open);
  if (sent === open.base || sent === now.text) return "none";
  if (now.locked || tooLong(sent) || now.text !== open.base) return "stay";
  if (open.failed && trigger !== "key") return "hide";
  return "send";
}

/** The field of a note that did not go: with its failure, shown again once the head can show it. */
const failedOf = (open: { readonly base: string; readonly text: string }): NoteOpen => ({
  is: "edit",
  base: open.base,
  text: open.text,
  shown: false,
  waits: true,
  failed: true,
});

/** The note of an outbox item of the thread `key`, `undefined` for any other item: a note is one of the two kind 11 the app writes in a thread, and its content tells it from a state. */
function noteOf(item: OutboxItem, key: string): string | undefined {
  if (item.kind !== KIND_EDIT || item.thread === undefined || refKey(item.thread) !== key)
    return undefined;
  const read = readField("note", item.content);
  return read.ok && read.value.slot === "note" ? read.value.note : undefined;
}

/** The note of `thread` as the head shows it: the newest of `outbox` (this device's) that the relay has not refused, else the thread's own. */
export function noteView(thread: Thread, outbox: readonly OutboxItem[] | undefined): NoteView {
  let pending: string | undefined;
  for (const item of outbox ?? [])
    if (item.state !== "refused") pending = noteOf(item, thread.key) ?? pending;
  return { text: pending ?? thread.note?.text ?? "", locked: thread.noteUnreadable === true };
}

/** What a save of `text` sends in the thread `key`: the note of its root, which an empty text removes. */
export function noteMessage(
  channel: Hex,
  key: string,
  text: string,
): ArgOf<"channels:send">["message"] | undefined {
  const thread = refOfKey(key);
  return thread && { is: "note", channel, thread, text };
}

/** The names of the refused items of `undelivered` that are notes of the thread `key`: the head acknowledges them. */
export const refusedNotes = (
  undelivered: readonly OutboxItem[] | undefined,
  key: string,
): string[] =>
  (undelivered ?? []).filter((item) => noteOf(item, key) !== undefined).map((item) => item.name);

/** The editor once the send of a `saving` one answered: named by a queued answer, back to its field with the failure otherwise. */
export function sendEnded(open: NoteOpen, sent: Sent | undefined): NoteOpen {
  if (open.is !== "saving" || open.name !== undefined) return open;
  if (sent?.is === "queued") return { ...open, name: sent.name };
  return failedOf(open);
}

/** What the head reads after a change of the link or of the thread. */
export interface NoteWorld {
  readonly outbox: readonly OutboxItem[] | undefined;
  readonly undelivered: readonly OutboxItem[] | undefined;
  readonly note: ThreadNote | undefined;
}

/**
 * The editor after a change of the outbox or of the thread: a note on its way is refused (`edit` with the failure), listed, or placed
 * (`undefined`). Placed is read back: the outbox listed it and lists it no more, or the thread's note is newer than at the
 * send and has its text, since the outbox may drop an item before this page heard it listed.
 */
export function noteMoved(open: NoteOpen, world: NoteWorld): NoteOpen | undefined {
  if (open.is !== "saving" || open.name === undefined) return open;
  const { name } = open;
  if (world.undelivered?.some((item) => item.name === name)) return failedOf(open);
  const inOutbox = world.outbox?.some((item) => item.name === name) === true;
  const { note } = world;
  if (
    (open.listed && !inOutbox) ||
    (note !== undefined && note.position > open.since && note.text === open.text)
  )
    return undefined;
  return inOutbox && !open.listed ? { ...open, listed: true } : open;
}
