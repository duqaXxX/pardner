/**
 * What the owner is told of between two readings (menu bar item design 4.3): a request that reaches the
 * app live, the end of the work a prompt started, the end of the checks of a thread's own pull request (`checks.ts`), and a request that no
 * longer waits. Pure over two readings. Which messages are news and
 * which are the start set or a page of older history is the caller's `seen`, one position for each thread, and its `heads`, one for each
 * channel, for a thread not judged yet (whole-threads design 4); the ends that wait for a report between two readings are its `held`, and
 * what it has seen of checks is its `checks`.
 */
import { endsNoWork } from "../../../composer-rules.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import { type Hex, isRecord, parseObject, refKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  answersOf,
  isSession,
  isTurnEnd,
  type Thread,
  turnState,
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
  /** The work the prompt started has ended: the prompt, answered. */
  | { readonly is: "done"; readonly place: Place; readonly prompt: Message }
  /** The checks of a pull request of the thread's own have ended. */
  | ({ readonly is: "checks"; readonly place: Place } & EndedChecks)
  /** A request raised before that no longer waits (answered, withdrawn, rewritten, or gone with its thread), by its key. */
  | { readonly is: "gone"; readonly request: string };

/** The prompts whose work has not ended yet, by channel and thread: a task outlived the turn of each, and the task's report is still to come. */
export type Held = ReadonlyMap<string, Message>;

const holdKey = ({ channel, thread }: Place) => `${channel}/${thread}`;

export const threadAt = (reading: ReadingState, place: Place): Thread | undefined =>
  reading.channels.get(place.channel)?.threads.get(place.thread);

/**
 * The prompts whose shell command the owner declined, by key: nothing ran. A request names the thread's latest message as of its writing,
 * not always the command, so the command is found by its text: the newest `!` prompt before the request that reads as it.
 */
function declined(thread: Thread): ReadonlySet<string> {
  const found = new Set<string>();
  const answers = answersOf(thread);
  const shells = new Map<string, string>();
  for (const item of [thread.root, ...thread.items]) {
    if (item?.item !== "message") continue;
    const { body } = item;
    if (body.is === "prompt") {
      const text = body.text.trim();
      if (text.startsWith("!") && item.files.length === 0)
        shells.set(text.slice(1).trim(), item.key);
      continue;
    }
    const reply = body.is === "request" && body.type === "shell" && answers.get(item.key);
    if (!reply || body.is !== "request") continue;
    // Read as the cards read them: a request or an answer that does not read is none (a bot writes the first and may start it with a byte order mark).
    const answer = parseObject(reply)?.answer;
    const request = parseObject(body.json)?.request;
    if (!isRecord(answer) || answer.run !== false || !isRecord(request)) continue;
    const prompt = typeof request.command === "string" ? shells.get(request.command) : undefined;
    if (prompt !== undefined) found.add(prompt);
  }
  return found;
}

/**
 * The thread's prompts whose end is no news, by key, the opening one included: words of the bot, the agent's upkeep commands and declined
 * shell commands. Neither their status nor their lines count.
 */
function words(thread: Thread): ReadonlySet<string> {
  const found = new Set(declined(thread));
  for (const item of [thread.root, ...thread.items])
    if (
      item?.item === "message" &&
      item.body.is === "prompt" &&
      endsNoWork(item.body.text, item.files.length > 0)
    )
      found.add(item.key);
  return found;
}

/** `turnState` with those prompts left out: one the bot took and has not answered yet is no work that runs. */
const workState = (thread: Thread, skip = words(thread)) =>
  turnState(thread, (key) => !skip.has(key));

/**
 * The newest prompt of the thread the bot started (any status but `sent`), when it was answered: an interrupted or unread one ends no work,
 * and one of `skip` (`/model sonnet`) is passed over.
 */
function answeredPrompt(thread: Thread, skip: ReadonlySet<string>): Message | undefined {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i];
    if (item?.item !== "message" || skip.has(item.key)) continue;
    const status = thread.prompts.get(item.key);
    if (status && status !== "sent") return status === "answered" ? item : undefined;
  }
  const { root } = thread;
  return root && !skip.has(root.key) && thread.prompts.get(root.key) === "answered"
    ? root
    : undefined;
}

/** Whether `message` stops the thread's work: the owner's `/stop` to its bot, in the thread or at the top of the channel, typed or sent by `Stop`. The word is read as the bot reads it. */
function stops(thread: Thread, message: Message, own: ReadonlySet<Hex>): boolean {
  const { body } = message;
  if (body.is !== "prompt" || message.to !== thread.bot) return false;
  if (message.thread !== undefined && message.thread !== thread.key) return false;
  if (!thread.owners.has(message.sender) && !own.has(message.sender)) return false;
  return body.text.trim().toLowerCase() === "/stop";
}

/**
 * What the channel holds after `prompt`'s start, or after the prompt itself when the start is not held: the first end of work the thread's
 * bot wrote there, with whether it is live, and whether the thread was stopped. From the start, so that the end of earlier work placed after
 * the prompt is not taken for the prompt's.
 */
function since(
  channel: Channel,
  thread: Thread,
  prompt: Message,
  floor: number,
  own: ReadonlySet<Hex>,
) {
  let ended: { live: boolean } | undefined;
  let stopped = false;
  for (let i = channel.messages.length - 1; i >= 0; i--) {
    const message = channel.messages[i];
    if (!message || message.position <= prompt.position) break;
    if (message.body.is === "start" && message.re && refKey(message.re) === prompt.key) break;
    if (stops(thread, message, own)) stopped = true;
    if (channel.threadOf.get(message.key) === thread.key && isTurnEnd(thread, message))
      ended = { live: message.position > floor };
  }
  return { ended, stopped };
}

/** Whether the bot's answer to `prompt` is above `floor`: a turn that came in one piece, with no running state read before it. */
function answeredAbove({ messages }: Channel, prompt: Message, floor: number): boolean {
  // The messages are in position order.
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message || message.position <= floor) break;
    if (message.body.is === "answer" && message.re && refKey(message.re) === prompt.key)
      return true;
  }
  return false;
}

/** The prompts of the thread placed after `position`, but for those of `skip`, by their status. */
const promptsAfter = (thread: Thread, position: number, skip: ReadonlySet<string>) =>
  thread.items.flatMap((item) => {
    const status =
      item.item === "message" &&
      item.position > position &&
      !skip.has(item.key) &&
      thread.prompts.get(item.key);
    return status ? [status] : [];
  });

/**
 * One thread's end of work at this reading: the prompt to announce, the hold that waits on, or neither. A thread with a hold is judged by
 * the hold; one with none, or whose hold a later prompt took over, by the step from running to idle, or by an answer that is news with no
 * running state read before it, unless the session was waiting: it was answered elsewhere. The report of a removed bot (`gone`) will not
 * come: its hold is dropped and none starts.
 */
function endOf(
  channel: Channel,
  thread: Thread,
  at: {
    readonly before: Thread | undefined;
    readonly hold: Message | undefined;
    readonly own: ReadonlySet<Hex>;
    readonly floor: number;
    readonly live: boolean;
    readonly gone: boolean;
  },
): { readonly done?: Message; readonly hold?: Message } {
  const { before, hold, floor, own } = at;
  // Without what the bot says it works on aside: that alone is no prompt's work.
  const skip = words(thread);
  const idle = workState(thread, skip) === "idle";
  if (hold) {
    if (promptsAfter(thread, hold.position, skip).every((status) => status === "sent")) {
      const { ended, stopped } = since(channel, thread, hold, floor, own);
      if (stopped || at.gone) return {};
      // Only the end of work the bot writes releases it: what it says it works on can be cleared before the report's last line.
      return idle && ended ? { done: hold } : { hold };
    }
  }
  // A message of the thread itself is live: the answer that ends a turn joins the parts already shown and adds no item, and a page
  // of older history that fills in the thread brings none above `floor`.
  if (!idle || !at.live) return {};
  const prompt = answeredPrompt(thread, skip);
  if (!prompt) return {};
  // A hold a later prompt took over is judged here too.
  const was = hold || !before ? undefined : workState(before);
  if (!hold && was !== "running" && (was === "waiting" || !answeredAbove(channel, prompt, floor)))
    return {};
  const { ended, stopped } = since(channel, thread, prompt, floor, own);
  if (stopped) return {};
  if (ended) return ended.live ? { done: prompt } : {};
  // Answered before this reading: what ended is a line that outlived the turn, and its report is to come.
  if (thread.aside || before?.prompts.get(prompt.key) === "answered")
    return at.gone ? {} : { hold: prompt };
  return { done: prompt };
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
  change.is === "waiting" ? change.request.position : change.prompt.position;

/**
 * What changed between `old` and `now` that the owner is told of, or no longer. A message is news above its thread's position in `seen`,
 * or, for a thread with none, above its channel's in `heads`. `raised` are
 * the requests whose notification may be on screen; `again` are requests that waited before and wait again (the bot refused a reply, an
 * answer from a notification was not sent), raised whatever their position. `held` is what the call before returned; a hold of a thread
 * that is gone, unlisted or a removed bot's is not returned again. `checks` is what the call before returned too: once `stated`, the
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
    readonly held: Held;
    readonly checks: ChecksSeen;
    /** Every open thread is on screen (`HistoryState.stated`). */
    readonly stated: boolean;
  },
): {
  readonly changes: Change[];
  readonly held: Held;
  readonly checks: ChecksSeen;
  readonly failed?: { readonly error: unknown };
} {
  const { seen, heads, raised, again } = known;
  const found: Change[] = [];
  const held = new Map<string, Message>();
  const open = new Set<string>();
  const checks = copySeen(known.checks);
  const checked: Change[] = [];
  const there = new Set<string>();
  let failed: { readonly error: unknown } | undefined;
  for (const id of listedChannels(now)) {
    const channel = now.channels.get(id);
    if (!channel) continue;
    const newestOf = latest(channel);
    const inChannel: Extract<Change, { is: "waiting" | "done" }>[] = [];
    for (const thread of channel.threads.values()) {
      // A thread that cannot be judged tells nothing, and the others of the pass are still told: a bot writes what its threads hold.
      try {
        if (!thread.root) continue;
        const place = { channel: id, thread: thread.key };
        const key = holdKey(place);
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
        const end = endOf(channel, thread, {
          before: old.channels.get(id)?.threads.get(thread.key),
          hold: known.held.get(key),
          own: now.ownApps,
          floor,
          live: (newestOf.get(thread.key) ?? floor) > floor,
          gone: thread.bot !== undefined && now.goneBots.has(thread.bot),
        });
        inChannel.push(...waits);
        if (end.hold) held.set(key, end.hold);
        if (end.done) inChannel.push({ is: "done", place, prompt: end.done });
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
  if (known.stated) forgetGone(checks, there);
  const gone = [...raised].filter((request) => !open.has(request)).sort();
  return {
    changes: [...found, ...checked, ...gone.map((request) => ({ is: "gone" as const, request }))],
    held,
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
      const key = holdKey({ channel: id, thread });
      if (position > (out.get(key) ?? -1)) out.set(key, position);
    }
  }
  return out;
}
