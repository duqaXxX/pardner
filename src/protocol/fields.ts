/**
 * A thread's fields (thread fields design, 4; thread state design, 2; messages design, 4): its title, its settings, its
 * session's line and cost (with what the thread did on git), the guess at its next prompt, its note and its state, each
 * the content of an `info` item of its own topic whose `thread` is the root, read and written by the table's row of the
 * same name (`items.ts`). Each slot is written whole, so the newest message of a slot and sender is its value.
 */

import { head, rowOf, writeItem } from "./items.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import type { Draft } from "./outbox.ts";
import { fail, ok, type Result } from "./result.ts";
import { type Content, type RowName, TABLE, type ThreadRow } from "./table.ts";

/** A slot: a row of the table that is a field of its thread. */
export type FieldSlot = ThreadRow;

/** Whether `name` is a slot, as its row says (`counts`). */
export const isFieldSlot = (name: unknown): name is FieldSlot =>
  typeof name === "string" && TABLE[name as RowName]?.counts === "thread";

/**
 * The value of one slot: the content of its field message, by the table's row of the slot's name, and the slot. `work` holds
 * the session's line, the session's cost with the time it was noted (each absent when the turn-end has none) and what the
 * thread did on git and on a code host; a `note` is empty for none; `state` is written by an app device alone, and its value
 * holds a word this version knows, since one with a later word is no value.
 */
export type FieldValue = {
  [S in FieldSlot]: { slot: S } & (S extends "state" ? Required<Content<S>> : Content<S>);
}[FieldSlot];

/** The value of the `work` slot. */
export type WorkField = Extract<FieldValue, { slot: "work" }>;

/** The slot of a field message, read from its header alone (design 6), opened or not; `undefined` for any other message. */
export function fieldSlot(
  h: Pick<MessageHeader, "type" | "topic" | "closes" | "to" | "thread">,
): FieldSlot | undefined {
  const row = h.thread && rowOf(h);
  return isFieldSlot(row) ? row : undefined;
}

/**
 * The draft of the field message of `value`'s slot in the thread rooted at `root`, for the bot's outbox and the app's:
 * the slot's topic, with the root as its `thread`. `bad-input` for a value the row refuses.
 */
export function fieldDraft(root: Reference, value: FieldValue): Result<Draft> {
  const { slot, ...fields } = value;
  if (!isFieldSlot(slot)) return fail("bad-input");
  let content: string;
  try {
    content = writeItem(slot, fields);
  } catch {
    return fail("bad-input");
  }
  return ok({ ...head(slot), thread: root, content });
}
