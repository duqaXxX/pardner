/**
 * What the owner is told of between two readings (menu bar item design 4.3): a request that reaches the
 * app live, the end of a work, which the bot says (`ThreadChat.workEnded`), the end of the checks of a thread's own pull request
 * (`checks.ts`), and a request that no longer waits. Pure over two readings. Which messages are news and which are the start set or a page
 * of older history is the caller's `seen`, one position for each thread, and its `heads`, one for each channel, for a thread not judged yet
 * (whole-threads design 4); what it has seen of checks is its `checks`.
 */
import type { Channel } from "../../shared/reading/channel.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import { type Hex, placeKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  isSession,
  isTurnEnd,
  type Thread,
  turnState,
  workDone,
} from "../../shared/reading/thread.ts";
import { type ChecksSeen, copySeen, type EndedChecks, endedChecks, forgetGone } from "./checks.ts";

/** A thread of a channel, by the channel's id and the thread's key. */
export interface Place {
  readonly channel: Hex;
  readonly thread: string;
}

export type Change =
  /** A request that waits for the owner and is to be raised. */
  | { readonly is: "waiting"; readonly place: Place; readonly request: Message }
  /** A work of the session has ended: the bot's mark of it. */
  | { readonly is: "done"; readonly place: Place; readonly mark: Message }
  /** The checks of a pull request of the thread's own have ended. */
  | ({ readonly is: "checks"; readonly place: Place } & EndedChecks)
  /** A request raised before that no longer waits (answered, withdrawn, rewritten, or gone with its thread), by its key. */
  | { readonly is: "gone"; readonly request: string };

/** The newest mark of a work's end the thread's bot wrote above `floor`. */
function endedWork(
  { messages, threadOf }: Channel,
  thread: Thread,
  floor: number,
): Message | undefined {
  // The messages are in position order.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.position <= floor) break;
    if (threadOf.get(message.key) !== thread.key || !isTurnEnd(thread, message)) continue;
    if (workDone(message)) return message;
  }
  return undefined;
}

/**
 * Whether the thread waited on the owner and he has since answered all it waited on: a reply of his, or the bot's word that it was
 * answered. A request that only ended (withdrawn or rewritten, its process gone) was not answered.
 */
function answeredElsewhere(before: Thread | undefined, now: Thread): boolean {
  const waited = [...(before?.requests ?? [])].filter(([, status]) => status.is === "open");
  return (
    waited.length > 0 &&
    waited.every(([key]) => now.replied.has(key) || now.requests.get(key)?.is === "answered")
  );
}

/** Each thread's newest position in `channel`, by the thread's key. */
function latest({ messages, threadOf }: Channel): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  // The messages are in position order.
  for (const message of messages) {
    const thread = threadOf.get(message.key);
    if (thread !== undefined) found.set(thread, message.position);
  }
  return found;
}

const position = (change: Extract<Change, { is: "waiting" | "done" }>): number =>
  change.is === "waiting" ? change.request.position : change.mark.position;

/**
 * What changed between `old` and `now` that the owner is told of, or no longer. A message is news above its thread's position in `seen`,
 * or, for a thread with none, above its channel's in `heads`. `raised` are
 * the requests whose notification may be on screen; `again` are requests that waited before and wait again (a reading that lost the reply),
 * raised whatever their position. `checks` is what the call before returned: once `current`, the
 * heads seen in a thread that is not on screen are not returned again, and what was told is. A thread that cannot be judged tells nothing
 * and the others are still told; the first error caught is returned as `failed`, for the caller to throw once it applied the changes.
 */
export function changes(
  old: ReadingState,
  now: ReadingState,
  known: {
    /** The newest message judged of each thread, by channel and thread. */
    readonly seen: ReadonlyMap<string, number>;
    readonly heads: ReadonlyMap<Hex, number>;
    readonly raised: ReadonlySet<string>;
    readonly again: ReadonlySet<string>;
    readonly checks: ChecksSeen;
    /** Every open thread is on screen (`HistoryState.current`). */
    readonly current: boolean;
  },
): {
  readonly changes: Change[];
  readonly checks: ChecksSeen;
  readonly failed?: { readonly error: unknown };
} {
  const { seen, heads, raised, again } = known;
  const found: Change[] = [];
  const open = new Set<string>();
  const checks = copySeen(known.checks);
  const checked: Change[] = [];
  const there = new Set<string>();
  let failed: { readonly error: unknown } | undefined;
  for (const id of listedChannels(now)) {
    const channel = now.channels.get(id);
    if (!channel) continue;
    const inChannel: Extract<Change, { is: "waiting" | "done" }>[] = [];
    for (const thread of channel.threads.values()) {
      // A thread that cannot be judged tells nothing, and the others of the pass are still told: a bot writes what its threads hold.
      try {
        if (!thread.root) continue;
        const place = { channel: id, thread: thread.key };
        const key = placeKey(id, thread.key);
        // On screen, whether or not the rest of it can be judged.
        there.add(key);
        if (!isSession(thread)) continue;
        const floor = seen.get(key) ?? heads.get(id) ?? Number.NEGATIVE_INFINITY;
        // Told only once the thread's end is judged, so that a thread that fails halfway adds no half of its news.
        const waits: Extract<Change, { is: "waiting" }>[] = [];
        if (turnState(thread) === "waiting") {
          for (const item of thread.items) {
            if (item.item !== "message" || thread.requests.get(item.key)?.is !== "open") continue;
            open.add(item.key);
            if (!raised.has(item.key) && (item.position > floor || again.has(item.key)))
              waits.push({ is: "waiting", place, request: item });
          }
        }
        // The owner who has just answered elsewhere is there: the end that follows in the same batch is no news here.
        const before = old.channels.get(id)?.threads.get(thread.key);
        const mark = answeredElsewhere(before, thread)
          ? undefined
          : endedWork(channel, thread, floor);
        inChannel.push(...waits);
        if (mark) inChannel.push({ is: "done", place, mark });
        for (const each of endedChecks(thread, key, checks))
          checked.push({ is: "checks", place, ...each });
      } catch (error) {
        // Nothing of it counted. A request of it stays in `open` (so a notification already raised for it is not taken back) only when the
        // throw came after the waits loop: one that came inside it leaves the rest of the thread's requests out, and they are told `gone`.
        failed ??= { error };
      }
    }
    // Positions are each channel's own: the oldest first within a channel, and the channels in their listed order.
    found.push(...inChannel.sort((a, b) => position(a) - position(b)));
  }
  if (known.current) forgetGone(checks, there);
  const gone = [...raised].filter((request) => !open.has(request)).sort();
  return {
    changes: [...found, ...checked, ...gone.map((request) => ({ is: "gone" as const, request }))],
    checks,
    ...(failed && { failed }),
  };
}

/** What `seen` holds after a pass: `seen`, with each thread's newest position as `reading` has it. A position never goes down. */
export function newest(
  reading: ReadingState,
  seen: ReadonlyMap<string, number> = new Map(),
): Map<string, number> {
  const out = new Map(seen);
  for (const id of listedChannels(reading)) {
    const channel = reading.channels.get(id);
    if (!channel) continue;
    for (const [thread, position] of latest(channel)) {
      // A thread with no opening message is judged by no one, and stays unjudged.
      if (!channel.threads.get(thread)?.root) continue;
      const key = placeKey(id, thread);
      if (position > (out.get(key) ?? -1)) out.set(key, position);
    }
  }
  return out;
}
