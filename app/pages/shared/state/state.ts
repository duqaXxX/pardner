/**
 * A thread's status (`state` in the protocol, thread state design 4) as the app reads and writes it: the value shown, from this device's outbox
 * while a picked value is not read back, else the fold's; whether one may be written; the menu; the message a pick sends; and the refused
 * picks of a thread.
 * No DOM here.
 */
import { readField, WORK_STATES, type WorkState } from "../../../../src/protocol/fields.ts";
import { KIND_EDIT } from "../../../../src/protocol/kinds.ts";
import type { ArgOf, MenuItem, OutboxItem } from "../../../host-interface.ts";
import { type Hex, refKey, refOfKey } from "../reading/ids.ts";
import type { Thread } from "../reading/thread.ts";

export const STATE_WORDS: Readonly<Record<WorkState, string>> = {
  active: "Active",
  verify: "To verify",
  publish: "To publish",
  done: "Done",
};

/** The status that is said of a thread in `state`: none for `active`. The tag's and the tab's. */
export const saidStatus = (state: WorkState): Exclude<WorkState, "active"> | undefined =>
  state === "active" ? undefined : state;

/** What the screens show of a thread's status. */
export interface StateView {
  /** The value shown: `active` for a thread with no state and for one whose state is not known. */
  readonly state: WorkState;
  /** The newest state did not read on this device: `Status` is off, so that none is written over it. */
  readonly locked: boolean;
}

/** The state of an outbox item of the thread `key`, `undefined` for any other item: the app's other kind 11 in a thread is its note. */
function stateOf(item: OutboxItem, key: string): WorkState | undefined {
  if (item.kind !== KIND_EDIT || item.thread === undefined || refKey(item.thread) !== key)
    return undefined;
  const read = readField("state", item.content);
  return read.ok && read.value.slot === "state" ? read.value.state : undefined;
}

/** The picks of the thread `key` on their way: the states of `outbox` (this device's) that the relay has not refused, oldest first. */
export function pendingPicks(
  outbox: readonly OutboxItem[] | undefined,
  key: string,
): { readonly name: string; readonly state: WorkState }[] {
  return (outbox ?? []).flatMap((item) => {
    const state = item.state === "refused" ? undefined : stateOf(item, key);
    return state === undefined ? [] : [{ name: item.name, state }];
  });
}

/** The state of `thread` as the screens show it: the newest pick on its way, else the thread's own. */
export function stateView(thread: Thread, outbox: readonly OutboxItem[] | undefined): StateView {
  const pending = pendingPicks(outbox, thread.key).at(-1)?.state;
  const locked = thread.state === "unknown";
  const held = thread.state === "unknown" ? undefined : thread.state;
  return { state: pending ?? held ?? "active", locked };
}

/** The `Status` menu: the four values, `current` checked. */
export const stateItems = (current: WorkState): MenuItem[] =>
  WORK_STATES.map((state) => ({
    is: "item",
    id: state,
    label: STATE_WORDS[state],
    checked: state === current,
  }));

/** What a pick of `state` sends in the thread `key`: the state of its root. */
export function stateMessage(
  channel: Hex,
  key: string,
  state: WorkState,
): ArgOf<"channels:send">["message"] | undefined {
  const thread = refOfKey(key);
  return thread && { is: "state", channel, thread, state };
}

/** The names of the refused items of `undelivered` that are states of the thread `key`: its tag acknowledges them. */
export const refusedStates = (
  undelivered: readonly OutboxItem[] | undefined,
  key: string,
): string[] =>
  (undelivered ?? []).filter((item) => stateOf(item, key) !== undefined).map((item) => item.name);
