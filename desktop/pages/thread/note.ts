/**
 * The thread's note (thread fields design 7) as the head reads and writes it: the note shown, from this device's outbox while a note it saved is
 * not placed, else the fold's; whether one may be written; the message a Save sends; and where a saved note stands until the relay places or
 * refuses it. No DOM here.
 */
import type { ArgOf, OutboxItem, Sent } from "../../host-interface.ts";
import { readFieldContent } from "../shared/reading/field-content.ts";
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
 * The editor's popover: the note shown (`view`), its field (`edit`, `failed` after a send that did not go), or a note on its way (`saving`) until the
 * relay places it (the popover closes) or refuses it (`edit` again). `base` is the note the field opened on; `since` the place of the thread's note
 * when Save was pressed; `name` the outbox item's, once the call answered; `listed` once the outbox named it.
 */
export type NoteOpen =
  | { readonly is: "view" }
  | { readonly is: "edit"; readonly base: string; readonly text: string; readonly failed?: true }
  | {
      readonly is: "saving";
      readonly base: string;
      readonly text: string;
      readonly since: number;
      readonly name?: string;
      readonly listed: boolean;
    };

/** The note of an outbox item of the thread `key`, `undefined` for any other item: the app writes no kind 11 in a thread but its note. */
function noteOf(item: OutboxItem, key: string): string | undefined {
  if (item.kind !== 11 || item.thread === undefined || refKey(item.thread) !== key)
    return undefined;
  const value = readFieldContent("note", item.content);
  return value?.slot === "note" ? value.note : undefined;
}

/** The note of `thread` as the head shows it: the newest of `outbox` (this device's) that the relay has not refused, else the thread's own. */
export function noteView(thread: Thread, outbox: readonly OutboxItem[] | undefined): NoteView {
  let pending: string | undefined;
  for (const item of outbox ?? [])
    if (item.state !== "refused") pending = noteOf(item, thread.key) ?? pending;
  return { text: pending ?? thread.note?.text ?? "", locked: thread.noteUnreadable === true };
}

/** What a Save of `text` sends in the thread `key`: the note of its root, which an empty text removes. */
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
  return { is: "edit", base: open.base, text: open.text, failed: true };
}

/** What the head reads after a change of the link or of the thread. */
export interface NoteWorld {
  readonly outbox: readonly OutboxItem[] | undefined;
  readonly undelivered: readonly OutboxItem[] | undefined;
  readonly note: ThreadNote | undefined;
}

/**
 * The editor after a change of the outbox or of the thread: a note on its way is refused (`edit` with the failure), listed, or placed
 * (`undefined`: the popover closes). Placed is read back: the outbox listed it and lists it no more, or the thread's note is newer than at the
 * Save and has its text, since the outbox may drop an item before this page heard it listed.
 */
export function noteMoved(open: NoteOpen, world: NoteWorld): NoteOpen | undefined {
  if (open.is !== "saving" || open.name === undefined) return open;
  const { name } = open;
  if (world.undelivered?.some((item) => item.name === name))
    return { is: "edit", base: open.base, text: open.text, failed: true };
  const inOutbox = world.outbox?.some((item) => item.name === name) === true;
  const { note } = world;
  if (
    (open.listed && !inOutbox) ||
    (note !== undefined && note.position > open.since && note.text === open.text)
  )
    return undefined;
  return inOutbox && !open.listed ? { ...open, listed: true } : open;
}
