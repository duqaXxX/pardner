/**
 * What the screens compute from the model, memoised on the object each reads so that a part that renders them gets
 * the same value for the same object (plan 2.3): a function of one object is keyed on it, `channelNames` on the names it reads.
 */
import type { Channel } from "./channel.ts";
import { type Hex, type Ref, refKey } from "./ids.ts";
import type { Message } from "./message.ts";
import { type OwnerRequest, ownerRequestOf } from "./owner-request.ts";
import type { ReadingState } from "./reading.ts";
import { hasWindow, type SessionUsage } from "./session-text.ts";
import type { Thread } from "./thread.ts";
import * as raw from "./thread.ts";

/** `fn` remembered by its argument: the same object gives the same result, and one not seen before is computed once. */
export function memo<A extends object, R>(fn: (a: A) => R): (a: A) => R {
  const held = new WeakMap<A, { value: R }>();
  return (a) => {
    const kept = held.get(a) ?? { value: fn(a) };
    held.set(a, kept);
    return kept.value;
  };
}

/** The thread's entries (`thread.ts`), the same array for the same thread: read it, never write it. */
export const entries = memo(raw.entries);

/** The thread's open lines, oldest first, the same array for the same thread: read it, never write it. */
export const openLines = memo(raw.openLines);

/** The prompts of the thread that wait behind a running one, the same set for the same thread: read it, never write it. */
export const queued = memo(raw.queued);

/** The body of the owner's reply each request of the thread ended on, the same map for the same thread: read it, never write it. */
export const answersOf = memo(raw.answersOf);

/** The request a message makes of the owner, or none, the same value for the same message. */
export const ownerRequest = memo((message: Message): OwnerRequest | undefined =>
  ownerRequestOf(message),
);

/** The sessions of a channel, by their last reply, newest first; the key breaks a tie. */
export const sessions = memo((channel: Channel): readonly Thread[] => {
  const last = (t: Thread) => t.lastReply ?? t.root?.time ?? Number.NEGATIVE_INFINITY;
  return [...channel.threads.values()]
    .filter(raw.isSession)
    .sort((a, b) =>
      last(a) !== last(b) ? last(b) - last(a) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
    );
});

/** How many threads of the channel wait for the person: the count its row carries. */
export const waiting = memo(
  (channel: Channel): number =>
    [...channel.threads.values()].filter((t) => raw.threadState(t) === "waiting").length,
);

/** The thread a message of the channel belongs to, once read. */
export const threadOf = (channel: Channel, ref: Ref): Thread | undefined => {
  const key = channel.threadOf.get(refKey(ref));
  return key === undefined ? undefined : channel.threads.get(key);
};

/** The message at `position`, which the channel holds in position order. */
export function messageAt(channel: Channel, position: number): Message | undefined {
  let [low, high] = [0, channel.messages.length - 1];
  while (low <= high) {
    const mid = (low + high) >> 1;
    const m = channel.messages[mid] as Message;
    if (m.position === position) return m;
    if (m.position < position) low = mid + 1;
    else high = mid - 1;
  }
  return undefined;
}

/**
 * Whether every message read is a panel's request or an answer to one, or a name (kind 14), a channel with none being such too: what is not known
 * to be panel traffic counts as an ordinary message. `prompts` are requests the person's device deleted: a bot's late reply to one is panel traffic still.
 */
export function holdsOnlyPanelMessages(
  channel: Channel,
  lateRepliesTo: ReadonlySet<string> = new Set(),
): boolean {
  return channel.messages.every((m) => {
    if (m.kind === 14) return true;
    if (m.panel !== undefined && m.body.is === "prompt") return true;
    const re = m.re && refKey(m.re);
    return (
      re !== undefined &&
      m.kind >= 3 &&
      m.kind <= 7 &&
      (channel.panelPrompts.has(re) || lateRepliesTo.has(re))
    );
  });
}

const channelNamesOf = new WeakMap<
  ReadonlyMap<Hex, string>,
  { erased: ReadonlySet<Hex>; panels: Hex | undefined; value: ReadonlyMap<Hex, string> }
>();

/** The names of the person's channels, which a new or changed name is checked against: the names log keeps a deleted channel's name, and the hidden Panels channel is no channel of theirs. */
export function channelNames(state: ReadingState): ReadonlyMap<Hex, string> {
  const { erased, arrangement, names } = state;
  const kept = channelNamesOf.get(names.channels);
  if (kept && kept.erased === erased && kept.panels === arrangement.panels) return kept.value;
  const value = new Map(
    [...names.channels].filter(([id]) => !erased.has(id) && id !== arrangement.panels),
  );
  channelNamesOf.set(names.channels, { erased, panels: arrangement.panels, value });
  return value;
}

/** The channels the sidebar lists, by id: every one read but the hidden Panels one. */
export const listedChannels = (reading: ReadingState): readonly Hex[] =>
  [...reading.channels.keys()].filter((id) => id !== reading.arrangement.panels).sort();

/** The newest usage of each bot that carries a window. */
export const windows = memo(
  (usages: ReadonlyMap<Hex, SessionUsage>) => new Map([...usages].filter(([, u]) => hasWindow(u))),
);

/** The bots whose newest usage carries a cost: the bot writes one only for an account with no plan. */
export const apiBots = memo(
  (usages: ReadonlyMap<Hex, SessionUsage>) =>
    new Set([...usages].filter(([, u]) => u.cost !== undefined).map(([bot]) => bot)),
);
