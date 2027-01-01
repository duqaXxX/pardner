/**
 * What a menu offers to delete (deletion design 3.4, D6, D8). Each function reads the
 * reading as it is when it is called: a menu that answers late calls it again with what is held then.
 */
import type { DevicesState } from "../../../host-interface.ts";
import type { Channel } from "../reading/channel.ts";
import { threadOf } from "../reading/derived.ts";
import { type Hex, type Ref, refKey } from "../reading/ids.ts";
import { type Message, refOf } from "../reading/message.ts";
import {
  type AnswerGroup,
  promptNamed,
  promptOf,
  type Thread,
  threadState,
} from "../reading/thread.ts";
import type { Ask } from "./ask.ts";

/** A deletion entry of a menu: its title, and the question it opens. */
export interface Offer {
  readonly title: "Delete…" | "Delete Thread…";
  readonly ask: Ask;
}

/**
 * The devices whose messages the person deletes: every one the person's log names, apps and bots, removed ones included. The reading's
 * `ownApps` holds the active apps alone, so this reads the device list.
 */
export const personDevices = (list: DevicesState): ReadonlySet<Hex> =>
  new Set(list.rows.map((row) => row.id));

/** `personDevices` of what the link says, none before it named the devices. */
export const linkDevices = (link: {
  readonly devices?: DevicesState | undefined;
}): ReadonlySet<Hex> => (link.devices ? personDevices(link.devices) : new Set());

const working = (thread: Thread): boolean => threadState(thread) !== "idle";

/** The root's deletion takes its thread (design 3.3): it lists the root alone. */
const threadAsk = (root: Message, thread: Thread): Ask => ({
  subject: "thread",
  channel: root.channel,
  targets: [refOf(root)],
  working: working(thread),
});

/** The exchange of a prompt of `thread`: what the prompt's own deletion lists. The opening prompt's is the thread. */
function exchangeAsk(root: Message, thread: Thread, prompt: Ref): Ask {
  const key = refKey(prompt);
  if (root.key === key) return threadAsk(root, thread);
  return {
    subject: "exchange",
    channel: root.channel,
    targets: [prompt],
    working: thread.prompts.get(key) === "running",
  };
}

/**
 * The deletion of the turn `turn` by its start, of a reply no prompt of the person's opened: it takes everything the bot wrote in it
 * (messages design 5), and its question says so.
 */
const replyOffer = (channel: Hex, turn: Ref, atWork: boolean): Offer => ({
  title: "Delete…",
  ask: { subject: "reply", channel, targets: [turn], working: atWork },
});

/**
 * The entry of any part of the bot's reply that `re` names, the prompt or the turn's start (a line, a fold, a request): it deletes the
 * exchange of the prompt (D8), and for a turn no prompt opened the whole turn, by its start (messages design 5). None where `re` names
 * neither, or what it would name is of none of the person's devices. A thread has parts of a bot only once its root is held, which names
 * the bot.
 */
export function offerForReply(
  thread: Thread,
  re: Ref | undefined,
  devices: ReadonlySet<Hex>,
): Offer | undefined {
  const { root } = thread;
  if (!root || !re) return undefined;
  const prompt = promptNamed(thread, re);
  if (prompt)
    return devices.has(prompt.device)
      ? { title: "Delete…", ask: exchangeAsk(root, thread, prompt) }
      : undefined;
  const turn = thread.turns.get(refKey(re));
  if (!turn || !devices.has(re.device)) return undefined;
  return replyOffer(root.channel, re, !turn.ended && working(thread));
}

/**
 * The entry of a message of `channel`. A message of its thread's bot that names a prompt of the person's devices is a piece of the exchange
 * (D8). Any other offers something only when one of the person's devices wrote it: the root of a thread that is a prompt or has replies
 * offers the thread, and a prompt alone says its answer goes with it (D6).
 */
export function offerFor(
  channel: Channel,
  message: Message,
  devices: ReadonlySet<Hex>,
): Offer | undefined {
  const ref = refOf(message);
  const member = threadOf(channel, ref);
  if (message.row !== "prompt" && member && message.sender === member.bot) {
    const exchange = offerForReply(member, message.re, devices);
    if (exchange) return exchange;
  }
  if (!devices.has(message.sender)) return undefined;
  const opened = channel.threads.get(message.key);
  if (opened?.root?.key === message.key && (message.row === "prompt" || opened.items.length > 0))
    return { title: "Delete Thread…", ask: threadAsk(message, opened) };
  const prompt = message.body.is === "prompt";
  return {
    title: "Delete…",
    ask: {
      subject: prompt ? "prompt" : "message",
      channel: channel.id,
      targets: [ref],
      working: prompt && member?.prompts.get(message.key) === "running",
    },
  };
}

/**
 * The entry of a bot's answer: the exchange it belongs to, or the answer alone where it is tied to no prompt of the person's devices and the
 * bot is the person's. The answer is named by its turn's start; one still being written, in a thread at work, is at work.
 */
export function offerForAnswer(
  thread: Thread,
  answer: AnswerGroup,
  devices: ReadonlySet<Hex>,
): Offer | undefined {
  const exchange = offerForReply(thread, promptOf(thread, answer), devices);
  if (exchange) return exchange;
  const channel = thread.root?.channel;
  if (channel === undefined || !devices.has(answer.ref.device)) return undefined;
  return replyOffer(channel, answer.ref, !answer.done && working(thread));
}

/** The `Delete Thread…` entry of the thread panel's menu, where one of the person's devices wrote the root. */
export function offerForThread(thread: Thread, devices: ReadonlySet<Hex>): Offer | undefined {
  const { root } = thread;
  if (!root || !devices.has(root.sender)) return undefined;
  return { title: "Delete Thread…", ask: threadAsk(root, thread) };
}

/** The question about a whole channel; a thread at work in it stops (D4). */
export const channelAsk = (channel: Channel): Ask => ({
  subject: "channel",
  channel: channel.id,
  targets: [],
  working: [...channel.threads.values()].some(working),
});
