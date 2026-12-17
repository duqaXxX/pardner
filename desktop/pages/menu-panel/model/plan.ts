/**
 * What the owner is told of between two readings (menu bar item design 4.3): a request that reaches the
 * app live, the end of the work a prompt started, and a request that no longer waits. Pure over two readings. Which messages are live and
 * which are the start set or a page of older history is the caller's `seen`, one position for each channel.
 */
import { listedChannels } from "../../requests/board/board.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isSession, type Thread, turnState } from "../../shared/reading/thread.ts";

/** A thread of a channel, by the channel's id and the thread's key. */
export interface Place {
  readonly channel: Hex;
  readonly thread: string;
}

export type Change =
  /** A request that waits for the owner and is to be raised. */
  | { readonly is: "waiting"; readonly place: Place; readonly request: Message }
  /** The work the prompt started has ended: the prompt, answered. */
  | { readonly is: "done"; readonly place: Place; readonly prompt: Message }
  /** A request raised before that no longer waits (answered, withdrawn, rewritten, or gone with its thread), by its key. */
  | { readonly is: "gone"; readonly request: string };

export const threadAt = (reading: ReadingState, place: Place): Thread | undefined =>
  reading.channels.get(place.channel)?.threads.get(place.thread);

/**
 * The newest prompt of the thread the bot started (any status but `sent`), when it was answered: an interrupted or unread one ends no work,
 * and a word typed during a turn (`/model sonnet`, a `!command`), which stays `sent` for good, is passed over.
 */
function answeredPrompt(thread: Thread): Message | undefined {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i];
    if (item?.item !== "message") continue;
    const status = thread.prompts.get(item.key);
    if (status && status !== "sent") return status === "answered" ? item : undefined;
  }
  const { root } = thread;
  return root && thread.prompts.get(root.key) === "answered" ? root : undefined;
}

/** The threads of `channel` that hold a message above `floor`. */
function liveThreads({ messages, threadOf }: Channel, floor: number): ReadonlySet<string> {
  const live = new Set<string>();
  // The messages are in position order.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.position <= floor) break;
    const thread = threadOf.get(message.key);
    if (thread !== undefined) live.add(thread);
  }
  return live;
}

const position = (change: Change): number =>
  change.is === "waiting"
    ? change.request.position
    : change.is === "done"
      ? change.prompt.position
      : 0;

/**
 * What changed between `old` and `now` that the owner is told of, or no longer. A message above its channel's `seen` is live. `raised` are
 * the requests whose notification may be on screen; `again` are requests that waited before and wait again (the bot refused a reply, an
 * answer from a notification was not sent), raised whatever their position.
 */
export function changes(
  old: ReadingState,
  now: ReadingState,
  known: {
    readonly seen: ReadonlyMap<Hex, number>;
    readonly raised: ReadonlySet<string>;
    readonly again: ReadonlySet<string>;
  },
): Change[] {
  const { seen, raised, again } = known;
  const found: Change[] = [];
  const open = new Set<string>();
  for (const id of listedChannels(now)) {
    const channel = now.channels.get(id);
    if (!channel) continue;
    const floor = seen.get(id) ?? Number.NEGATIVE_INFINITY;
    const live = liveThreads(channel, floor);
    const inChannel: Change[] = [];
    for (const thread of channel.threads.values()) {
      if (!thread.root || !isSession(thread)) continue;
      const place = { channel: id, thread: thread.key };
      // Without what the bot says it works on aside: that is no prompt's work, and its end comes with no answer.
      const state = turnState(thread);
      if (state === "waiting") {
        for (const item of thread.items) {
          if (item.item !== "message" || thread.requests.get(item.key)?.is !== "open") continue;
          open.add(item.key);
          if (!raised.has(item.key) && (item.position > floor || again.has(item.key)))
            inChannel.push({ is: "waiting", place, request: item });
        }
      } else if (state === "idle" && live.has(thread.key)) {
        // A message of the thread itself is live: the answer that ends a turn joins the parts already shown and adds no item, and a page
        // of older history that fills in the thread brings none above `floor`.
        const before = old.channels.get(id)?.threads.get(thread.key);
        const prompt =
          before && turnState(before) === "running" ? answeredPrompt(thread) : undefined;
        if (prompt) inChannel.push({ is: "done", place, prompt });
      }
    }
    // Positions are each channel's own: the oldest first within a channel, and the channels in their listed order.
    found.push(...inChannel.sort((a, b) => position(a) - position(b)));
  }
  const gone = [...raised].filter((request) => !open.has(request)).sort();
  return [...found, ...gone.map((request) => ({ is: "gone" as const, request }))];
}

/** Each listed channel's newest position: what `seen` holds after a pass. */
export function newest(reading: ReadingState): Map<Hex, number> {
  return new Map(
    listedChannels(reading).flatMap((id) => {
      const last = reading.channels.get(id)?.messages.at(-1);
      return last ? [[id, last.position] as const] : [];
    }),
  );
}
