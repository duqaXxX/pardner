/**
 * Where a card stands, in the order of the plan: ended, sending, not sent, not delivered, refused by the bot, asking, or waiting with no
 * button. And what a press and the call's end do to its entry. All pure: the answer store holds the entries and calls `host.send`.
 */

import { KIND_PROMPT, KIND_REPLY } from "../../../../src/protocol/kinds.ts";
import type { ArgOf, ChannelsState, Device, DevicesState, Sent } from "../../../host-interface.ts";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { isActiveBot } from "../../shared/presence.ts";
import { boundFolder } from "../../shared/reading/channel.ts";
import { answersOf, ownerRequest } from "../../shared/reading/derived.ts";
import { type Hex, parseObject, refOfKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import { requestWords } from "../../shared/reading/naming.ts";
import type { OwnerRequest } from "../../shared/reading/owner-request.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { reasonOf, type Thread } from "../../shared/reading/thread.ts";
import { type Answer, type Controls, cardControls } from "./card.ts";
import type { AnswerEntry } from "./entry.ts";
import { notSentWords, SEND_FAILED } from "./not-sent.ts";
import { commandLine, shownLine, toolSubject } from "./text.ts";

/** What a card is drawn from: the reading, the request's message (kind 9), the two states of the link, and the card's entry. */
export interface CardWorld {
  readonly reading: ReadingState;
  readonly request: Message;
  readonly devices: DevicesState | undefined;
  readonly channels: ChannelsState | undefined;
  readonly entry: AnswerEntry;
}

export type CardState =
  | {
      readonly is: "ended";
      readonly words: string;
      /** A permission that ended on the owner's answer is one row: the tool, what it asked, and `words` as a pill. */
      readonly permission?: {
        readonly allowed: boolean;
        readonly tool: string;
        readonly subject?: string;
      };
    }
  /** The buttons stay, disabled. */
  | { readonly is: "sending"; readonly controls?: Controls; readonly line: string }
  | {
      readonly is: "open";
      readonly controls?: Controls;
      /** Written where the buttons would be, when there are none. */
      readonly line?: string;
      /** What went wrong with the last attempt, in red. */
      readonly notes: readonly string[];
    };

export type ReplyMessage = Extract<ArgOf<"channels:send">["message"], { is: "reply" }>;

/** The reply that carries `answer` to the card's request, as `channels:send` takes it. */
export function replyOf({ reading, request }: CardWorld, answer: Answer): ReplyMessage {
  const key = reading.channels.get(request.channel)?.threadOf.get(request.key);
  const thread = key === undefined ? undefined : refOfKey(key);
  return {
    is: "reply",
    channel: request.channel,
    request: { device: request.sender, name: request.name },
    ...(thread && { thread: { ...thread } }),
    answer,
  };
}

const thisDevice = (devices: DevicesState | undefined): Hex | undefined =>
  devices?.rows.find((row) => row.isThisMac)?.id;

/** The replies to `request` the outbox lists and those the relay refused. */
function repliesOf({ request, channels }: CardWorld) {
  const mine = (items: ChannelsState["outboxes"][string] | undefined) =>
    (items ?? []).filter(
      (item) =>
        item.kind === KIND_REPLY &&
        item.re?.device === request.sender &&
        item.re.name === request.name,
    );
  return {
    listed: mine(channels?.outboxes[request.channel]),
    refused: mine(channels?.undelivered[request.channel]),
  };
}

// The words of each verdict, which also tell an ended permission's row.
const ALLOWED = "Allowed";
const DENIED = "Denied";

/** The answer a reply's body (`{answer}`) gives, in the words of the button that sent it; nothing for a body it cannot read. */
function answerWords(json: string, owner: OwnerRequest): string | undefined {
  const body = parseObject(json)?.answer as Record<string, unknown> | null | undefined;
  const either = (key: string, yes: string, no: string) => {
    const value = body?.[key];
    return typeof value === "boolean" ? (value ? yes : no) : undefined;
  };
  switch (owner.is) {
    case "permission":
      return either("allow", ALLOWED, DENIED);
    case "shell":
      return either("run", "Ran", "Not run");
    case "hold":
      return either("send", "Sent anyway", "Not sent");
    case "terminal":
      return either("go", "Sent here", "Not sent");
    case "question": {
      if (body?.answers === null) return "Skipped";
      const answers = body?.answers;
      if (typeof answers !== "object" || Array.isArray(answers)) return undefined;
      const each = owner.questions.flatMap(({ text }) => {
        const given: unknown = Object.hasOwn(answers, text)
          ? (answers as Record<string, unknown>)[text]
          : undefined;
        if (typeof given === "string") return [given];
        return Array.isArray(given) && given.every((g) => typeof g === "string")
          ? [given.join(", ")]
          : [];
      });
      return each.length === 0 ? undefined : `Answered: ${each.join("; ")}`;
    }
  }
}

// The line of a request's subject, once for each bound folder: the folder can change under a card, the input cannot.
const subjects = new WeakMap<OwnerRequest, { folder?: string; line?: string }>();

function subjectLine(owner: OwnerRequest & { is: "permission" }, folder: string | undefined) {
  const held = subjects.get(owner);
  if (held && held.folder === folder) return held.line;
  const subject = toolSubject(owner.input, folder);
  // A command's characters are written as on the card that was answered, and its lines as on its row: the line shows no line feed.
  const command = typeof parseObject(owner.input)?.command === "string";
  const line = subject === undefined ? undefined : (command ? commandLine : shownLine)(subject);
  subjects.set(owner, { folder, line });
  return line;
}

function ended(world: CardWorld, thread: Thread): CardState | undefined {
  const { reading, request } = world;
  const status = thread.requests.get(request.key);
  if (!status || status.is === "open") return undefined;
  const owner = ownerRequest(request);
  // The owner's answer while it goes to the bot and once the bot took it.
  const json =
    status.is === "replied" || status.is === "answered"
      ? answersOf(thread).get(request.key)
      : undefined;
  const words =
    (owner && json !== undefined ? answerWords(json, owner) : undefined) ?? requestWords(status);
  const row = { is: "ended", words: shownInProse(words) } as const;
  if (owner?.is !== "permission" || (words !== ALLOWED && words !== DENIED)) return row;
  const folder = boundFolder(reading.channels.get(request.channel), thread.bot);
  const subject = subjectLine(owner, folder);
  return {
    ...row,
    permission: {
      allowed: words === ALLOWED,
      tool: shown(owner.toolName),
      ...(subject !== undefined && { subject }),
    },
  };
}

/** Where the card of `world.request` stands. */
export function cardState(world: CardWorld): CardState {
  const { reading, request, devices, entry } = world;
  const channel = reading.channels.get(request.channel);
  const key = channel?.threadOf.get(request.key);
  const thread = key === undefined ? undefined : channel?.threads.get(key);
  const done = thread && ended(world, thread);
  if (done) return done;
  // Controls only while the devices and the thread are read, and the request is the session's bot's, still one of them.
  const bot = thread?.root?.kind === KIND_PROMPT ? thread.root.to : undefined;
  const commands = bot === request.sender && isActiveBot(devices, bot);
  const controls = commands ? cardControls(ownerRequest(request), entry) : undefined;
  const asking = (notes: readonly string[]): CardState => ({
    is: "open",
    ...(controls ? { controls } : { line: requestWords({ is: "open" }) }),
    notes,
  });

  const device = thisDevice(devices);
  const readBack = (name: string) => device !== undefined && !!channel?.replies.has(device + name);
  const { listed, refused } = repliesOf(world);
  const { send, aside } = entry;
  const inFlight =
    send?.is === "calling" ||
    (send?.is === "queued" &&
      !send.listed &&
      !readBack(send.name) &&
      !refused.some((item) => item.name === send.name));
  const waits = listed.some(
    (item) => item.state !== "refused" && !aside.has(item.name) && !readBack(item.name),
  );
  if (inFlight || waits) return { is: "sending", ...(controls && { controls }), line: "Sending…" };
  if (send?.is === "failed") return asking(["Not sent.", send.line]);
  if (refused.some((item) => !aside.has(item.name))) return asking(["Not delivered."]);
  const reason = thread && device && reasonOf(thread, replyRef(request), device);
  return asking(reason ? [shownInProse(reason)] : []);
}

const replyRef = (request: Message) => ({ device: request.sender, name: request.name });

/** Whether the last answer to the card's request was not sent or not delivered, with no other on its way: what raises its notification again. */
export function answerFailed(world: CardWorld): boolean {
  if (cardState(world).is !== "open") return false;
  const { send, aside } = world.entry;
  return send?.is === "failed" || repliesOf(world).refused.some((item) => !aside.has(item.name));
}

/**
 * The entry as a press leaves it, marked in flight before `host.send` is called: the earlier failure is gone and the names of earlier attempts
 * are set aside. `undefined` when the press does nothing: a button with no answer, no buttons, or an answer already on its way.
 */
export function press(world: CardWorld, answer: Answer | undefined): AnswerEntry | undefined {
  const state = cardState(world);
  if (!answer || state.is !== "open" || !state.controls) return undefined;
  const { listed, refused } = repliesOf(world);
  const { send, aside } = world.entry;
  const earlier = [...listed, ...refused].map((item) => item.name);
  if (send?.is === "queued") earlier.push(send.name);
  return { ...world.entry, send: { is: "calling" }, aside: new Set([...aside, ...earlier]) };
}

/** The entry once the call answered, `undefined` for one that threw. */
export function sendEnded(
  entry: AnswerEntry,
  sent: Sent | undefined,
  device?: Device,
): AnswerEntry {
  if (sent?.is === "queued")
    return { ...entry, send: { is: "queued", name: sent.name, listed: false } };
  const line = sent ? notSentWords(sent, device) : SEND_FAILED;
  return { ...entry, send: { is: "failed", line } };
}

/**
 * The entry after a change of the outbox: once it has listed the queued name the call is no longer in flight, whatever the outbox says later.
 * The store applies it to every entry on every `link:channels`; the same entry when nothing changed.
 */
export function noteListed(world: CardWorld): AnswerEntry {
  const { send } = world.entry;
  if (send?.is !== "queued" || send.listed) return world.entry;
  const { listed, refused } = repliesOf(world);
  return [...listed, ...refused].some((item) => item.name === send.name)
    ? { ...world.entry, send: { ...send, listed: true } }
    : world.entry;
}
