/**
 * A channel: the messages of one channel read in position order, placed in its timeline or in a thread, with what
 * the person's own bots say of its setup. Who sent a message decides where it goes and whether it counts (invariant 1): a channel's state
 * only from the person's own bots, a panel's request only from an own device, a click from one or from a prompt's owner, and what answers
 * either only from the bot it went to. A control and what answers it are no row (messages design 9).
 */
import { type Hex, type Ref, refKey } from "./ids.ts";
import {
  type Bind,
  type FileInfo,
  type FileStep,
  isRowless,
  type Message,
  refOf,
} from "./message.ts";
import type { SessionChoice } from "./session-settings.ts";
import { Draft } from "./share.ts";
import {
  type FoldContext,
  isOwnText,
  newThread,
  type ReplyRecord,
  type Thread,
  ThreadDraft,
} from "./thread.ts";

/** A channel's folder as a bot says it: its name, the field and the text of the control's answer; a state of the channel has no text and says whether the bot removed the folder. */
export interface BindAnswer {
  readonly bot: Hex;
  readonly bind: Bind;
  readonly text: string;
  readonly unbound: boolean;
}

/** Where a click on a call's path, or a panel's request, stands, as what its bot wrote of the control says it. */
export type OpenAnswer =
  | { readonly is: "sent" | "started" }
  /** The bot did not run it; `newer` when only a newer bot reads it. */
  | { readonly is: "not-read"; readonly newer?: true }
  | { readonly is: "refused"; readonly text: string }
  /** A restart cut the control: whether it was done is not known, so asking again what only reads gets past it (messages design 9). */
  | { readonly is: "cut"; readonly text: string }
  | {
      readonly is: "file";
      readonly file: FileInfo;
      readonly modified?: number;
      readonly at: number;
      readonly position: number;
    };

/** A control that asks the bot for a file or a panel, with the newest of what the bot wrote of it. */
export interface OpenRequest {
  readonly control: Message;
  readonly answer: OpenAnswer;
  /** Every message the bot sent to the request, which the device that made it deletes once it has read the answer. */
  readonly replies: readonly Ref[];
}

export interface Channel {
  readonly id: Hex;
  /** Every message read, in position order. */
  readonly messages: readonly Message[];
  /** The positions of the channel's own messages, those of no thread, in order. */
  readonly timeline: readonly number[];
  readonly threads: ReadonlyMap<string, Thread>;
  /** The thread each message belongs to, by its key: how a start, a cut or a reply finds its thread. */
  readonly threadOf: ReadonlyMap<string, string>;
  /** The owner's decisions read, by their key: the request each answers and the bot it went to. */
  readonly replies: ReadonlyMap<string, ReplyRecord>;
  /** Every control read, from any sender, by its key. What names one is no row. */
  readonly controls: ReadonlyMap<string, Control>;
  /** The key of the control each counted start of one names, by the start's key: a `control-answer` names the start (messages design 4). */
  readonly turns: ReadonlyMap<string, string>;
  /** What the bot a control went to answered it, by the control's name: the set-up window waits on it. */
  readonly answers: ReadonlyMap<Hex, Message>;
  /** The clicks on a call's path of the owner's own devices, by their control's key. */
  readonly opens: ReadonlyMap<string, OpenRequest>;
  /** The panels' requests of the owner's own devices, by their control's key, with what their bot said. */
  readonly panels: ReadonlyMap<string, OpenRequest>;
  /** The setup of each bot of the channel, from whichever is placed later: its newest state or its newest answer to a control. */
  readonly bound: ReadonlyMap<Hex, BindAnswer>;
  /** What new threads start with, by bot, from whichever is placed later: the bot's newest state or its newest answer to a control. */
  readonly defaults: ReadonlyMap<Hex, SessionChoice>;
  /** Whether each bot's folder, or a repository in a direct subfolder of a folder in none, has a GitHub remote, from the bot's newest state alone. */
  readonly github: ReadonlyMap<Hex, boolean>;
  /** Whether each bot's state says its folder holds a repository with no code host, from the bot's newest state alone. */
  readonly repository: ReadonlyMap<Hex, boolean>;
  /** The threads each bot works on beyond a prompt's own turn, by key, from the bot's newest state alone. */
  readonly working: ReadonlyMap<Hex, ReadonlySet<string>>;
  /** The file each thread's session writes, by bot and thread key, from the bot's newest state alone. */
  readonly steps: ReadonlyMap<Hex, ReadonlyMap<string, FileStep>>;
}

/** A control as far as its bot took it: `to` is that bot, `turn` says its start was read, `ended` that its answer or its `not-run` was. */
export interface Control {
  readonly to: Hex;
  readonly name: Hex;
  readonly turn?: true;
  readonly ended?: true;
}

const NO_MAP: ReadonlyMap<unknown, unknown> = new Map();
const NO_SET: ReadonlySet<unknown> = new Set();
const noMap = <K, V>() => NO_MAP as ReadonlyMap<K, V>;
const noSet = <V>() => NO_SET as ReadonlySet<V>;

/** The folder `bot` is bound to in `channel`: none with no bot, no such channel or no answer to its `/bind`. */
export const boundFolder = (
  channel: Channel | undefined,
  bot: Hex | undefined,
): string | undefined => (bot === undefined ? undefined : channel?.bound.get(bot)?.bind.folder);

/** A channel with nothing in it. */
export const newChannel = (id: Hex): Channel => ({
  id,
  messages: [],
  timeline: [],
  threads: noMap(),
  threadOf: noMap(),
  replies: noMap(),
  controls: noMap(),
  turns: noMap(),
  answers: noMap(),
  opens: noMap(),
  panels: noMap(),
  bound: noMap(),
  defaults: noMap(),
  github: noMap(),
  repository: noMap(),
  working: noMap(),
  steps: noMap(),
});

const SENT: OpenAnswer = { is: "sent" };
const STARTED: OpenAnswer = { is: "started" };
const NOT_READ: OpenAnswer = { is: "not-read" };
const NEWER_BOT: OpenAnswer = { is: "not-read", newer: true };

const open = (control: Message): OpenRequest => ({ control, answer: SENT, replies: [] });

/** What an end this version cannot read says: nothing, so that whoever waits says the answer could not be read. */
const UNREAD: OpenAnswer = { is: "refused", text: "" };

/** What the bot wrote of the request, which its header says is a start or an end: a start never undoes an answer. */
function took(request: OpenRequest, m: Message): OpenRequest {
  const { is } = request.answer;
  let answer = request.answer;
  if (m.row === "started") {
    if (is === "sent") answer = STARTED;
  } else if (m.row === "not-run") {
    if (is === "sent" || is === "started")
      answer = m.body.is === "not-run" && m.body.why === "newer-bot" ? NEWER_BOT : NOT_READ;
  } else if (m.closes) answer = m.body.is === "control-answer" ? answered(m, m.body) : UNREAD;
  return { control: request.control, answer, replies: [...request.replies, refOf(m)] };
}

/** What a `control-answer` that reads says came of its request. */
function answered(
  m: Message,
  body: Extract<Message["body"], { is: "control-answer" }>,
): OpenAnswer {
  const [file] = m.files;
  const markdown = body.markdown ?? "";
  if (body.unknown) return { is: "cut", text: markdown };
  if (!file || markdown !== "") return { is: "refused", text: markdown };
  return {
    is: "file",
    file,
    ...(m.modified !== undefined && { modified: m.modified }),
    at: m.time,
    position: m.position,
  };
}

/**
 * A channel being folded: each message is placed as `Channel.fold` places it, the collections it writes are copied once for the batch, and the
 * threads it touches are drafts of their own, taken once when the batch is done (`channel()`).
 */
export class ChannelDraft {
  readonly #d: Draft<Channel>;
  readonly #threads = new Map<string, ThreadDraft>();

  constructor(base: Channel) {
    this.#d = new Draft(base);
  }

  /** The position of the newest message read: a message at or below it is at a place already passed. */
  get last(): number | undefined {
    return this.#d.now.messages.at(-1)?.position;
  }

  #thread(key: string): ThreadDraft | undefined {
    const held = this.#threads.get(key);
    if (held) return held;
    const base = this.#d.now.threads.get(key);
    if (!base) return undefined;
    const draft = new ThreadDraft(base);
    this.#threads.set(key, draft);
    return draft;
  }

  #ensure(key: string): ThreadDraft {
    const draft = this.#thread(key) ?? new ThreadDraft(newThread(key));
    this.#threads.set(key, draft);
    return draft;
  }

  /** Keeps the thread `key` true to what its own bot's state says of it, work aside and the file it writes: another bot's says nothing of it. */
  #ofState(key: string): void {
    const thread = this.#thread(key);
    const bot = thread?.bot;
    thread?.setAside(bot !== undefined && this.#d.now.working.get(bot)?.has(key) === true);
    thread?.setStep(bot === undefined ? undefined : this.#d.now.steps.get(bot)?.get(key));
  }

  /** Whether a thread of the channel opened with a prompt to `bot`: only a bot of the channel takes back a text of its own. */
  #hasBot(bot: Hex): boolean {
    for (const [key, thread] of this.#d.now.threads)
      if ((this.#threads.get(key)?.bot ?? thread.bot) === bot) return true;
    for (const [key, draft] of this.#threads)
      if (!this.#d.now.threads.has(key) && draft.bot === bot) return true;
    return false;
  }

  /** The change `m` gives the text `key` of its own sender the words `markdown`. False when it names no such text. */
  #rewrite(m: Message, key: string, markdown: string): boolean {
    const at = this.#d.now.messages.findLastIndex((text) => text.key === key);
    const text = this.#d.now.messages[at];
    if (text?.body.is !== "text" || !isOwnText(text, m) || !this.#hasBot(m.sender)) return false;
    const rewritten: Message = { ...text, body: { ...text.body, markdown } };
    (this.#d.own("messages") as Message[])[at] = rewritten;
    const thread = this.#d.now.threadOf.get(key);
    if (thread !== undefined) {
      this.#d.put("threadOf", m.key, thread);
      this.#thread(thread)?.rewrite(rewritten);
    }
    return true;
  }

  /** A click counts only from the person's own devices, or from one whose prompt the thread's bot started. */
  #trusts(m: Message, ctx: FoldContext): boolean {
    return (
      ctx.own.has(m.sender) ||
      (m.thread !== undefined && this.#thread(m.thread)?.trusts(m.sender, ctx) === true)
    );
  }

  /** The thread a message of a channel belongs to, once read, or none: the message stands in the channel's list, or nowhere. */
  #route(m: Message, ctx: FoldContext): string | undefined {
    const { threadOf } = this.#d.now;
    // The thread its header names, else the one its `re` is in (messages design 8), whether its content reads or not.
    const held = m.thread ?? (m.re && threadOf.get(refKey(m.re)));
    if (held !== undefined) return held;
    if (m.body.is === "unreadable") {
      // An information item and a decision are no row (messages design 4).
      if (!isRowless(m)) this.#d.push("timeline", m.position);
      return undefined;
    }
    // A file with no thread stands in the channel's list and opens none.
    if (m.body.is === "file") {
      this.#d.push("timeline", m.position);
      return undefined;
    }
    if (m.body.is !== "prompt" && m.body.is !== "text") return undefined;
    this.#ensure(m.key).setRoot(m, ctx);
    // A state of the bot can name the thread before its root is held.
    this.#ofState(m.key);
    this.#d.push("timeline", m.position);
    return m.key;
  }

  /** A bot's state of the channel: the setup, the defaults and the threads at work, from the person's own bots alone. */
  #state(m: Message, ctx: FoldContext): void {
    const d = this.#d;
    const state = m.channelState;
    if (!state || !ctx.ownBots.has(m.sender)) return;
    d.put("bound", m.sender, {
      bot: m.sender,
      bind: state.bind,
      text: "",
      unbound: state.unbound,
    });
    d.put("defaults", m.sender, state.defaults);
    d.put("github", m.sender, state.github);
    d.put("repository", m.sender, state.repository);
    // Only the threads this state or the one before it names can change.
    const before = d.now.working.get(m.sender) ?? noSet<string>();
    // A removed bot writes no state that would end what its last one names.
    const gone = ctx.goneBots.has(m.sender);
    const working = gone ? noSet<string>() : state.working;
    d.put("working", m.sender, working);
    const written = d.now.steps.get(m.sender) ?? noMap<string, FileStep>();
    const steps = gone ? noMap<string, FileStep>() : state.steps;
    d.put("steps", m.sender, steps);
    for (const key of new Set([...before, ...working, ...written.keys(), ...steps.keys()]))
      this.#ofState(key);
  }

  /** What names the control `key`, or its start: what it says of the request it was, of the channel's setup and of its thread. None is a row. */
  #answered(m: Message, key: string, ctx: FoldContext): void {
    const d = this.#d;
    const control = d.now.controls.get(key);
    // It counts from the control's bot alone, until the first item that ends the control: nothing after that one counts (messages design 6).
    // The header says which is which, read or not.
    if (!control || m.sender !== control.to || control.ended) return;
    if (m.row === "started") {
      // The first start of a control counts, and so only the answer that names it.
      if (control.turn) return;
      d.put("controls", key, { ...control, turn: true });
      d.put("turns", m.key, key);
    } else if (m.closes) {
      // A control the bot did not run is answered too: whoever waits for it stops.
      d.put("controls", key, { ...control, ended: true });
      d.put("answers", control.name, m);
      if (m.body.is === "control-answer" && ctx.ownBots.has(m.sender)) {
        if (m.bind)
          d.put("bound", m.sender, {
            bot: m.sender,
            bind: m.bind,
            text: m.body.markdown ?? "",
            unbound: false,
          });
        if (m.defaults) d.put("defaults", m.sender, m.defaults);
      }
      if (m.thread !== undefined) this.#thread(m.thread)?.takeSettings(m);
    }
    for (const requests of ["opens", "panels"] as const) {
      const request = d.now[requests].get(key);
      if (request) d.put(requests, key, took(request, m));
    }
  }

  /** One message, in position order. */
  fold(m: Message, ctx: FoldContext): void {
    const d = this.#d;
    d.push("messages", m);
    // A field message, opened or not, is a value of its thread alone (thread fields design 7): no row of the thread or of the channel, no reply, no
    // edit, and no member of the thread in `threadOf`, which makes a thread live or unrooted. A thread whose root is not held takes none, whatever
    // message made it: a page that brings the root later is read again in position order, the root before its fields.
    if (m.field) {
      const thread = m.thread === undefined ? undefined : this.#thread(m.thread);
      if (thread?.root) thread.takeField(m);
      return;
    }
    // A bot's state of the channel is drawn as nothing, whether its body opened and the codec reads it or not. The messages are folded in
    // position order, so the later place wins against a control's answer, each word on its own.
    if (m.row === "channel") {
      this.#state(m, ctx);
      return;
    }
    const { body } = m;
    const re = m.re && refKey(m.re);
    if (m.row === "control") {
      if (m.to === undefined) return;
      d.put("controls", m.key, { to: m.to, name: m.name });
      if (body.is !== "control") return;
      // A panel's request fills the panel's store only from the person's own devices, as a click opens a file only for them.
      if (body.panel !== undefined) {
        if (ctx.own.has(m.sender)) d.put("panels", m.key, open(m));
      } else if (body.do === "open" && this.#trusts(m, ctx)) d.put("opens", m.key, open(m));
      return;
    }
    // `started` and `not-run` name the control itself; a `control-answer`, and whatever else ends it, names its start.
    const started = re === undefined ? undefined : d.now.turns.get(re);
    if (started !== undefined && (m.closes || m.row === "control-answer")) {
      this.#answered(m, started, ctx);
      return;
    }
    if (m.row === "control-answer") return;
    if (re !== undefined && d.now.controls.has(re)) {
      this.#answered(m, re, ctx);
      return;
    }
    // A sender takes back a text of its own that stands in the channel's list: it leaves the timeline (its message stays read). Only a bot of the
    // channel does: a person's text stays where it is.
    if (body.is === "change" && body.withdrawn && m.re) {
      const root = this.#thread(refKey(m.re))?.root;
      if (
        root &&
        refKey(refOf(root)) === refKey(m.re) &&
        isOwnText(root, m) &&
        this.#hasBot(m.sender)
      ) {
        d.remove("timeline", (position) => position === root.position);
        return;
      }
    }
    if (
      body.is === "change" &&
      body.markdown !== undefined &&
      re !== undefined &&
      this.#rewrite(m, re, body.markdown)
    )
      return;
    const key = this.#route(m, ctx);
    if (key === undefined) return;
    d.put("threadOf", m.key, key);
    const thread = this.#ensure(key);
    thread.take(m, ctx);
    // One a removed device wrote is listed too: the bot may have taken it.
    if (body.is === "decision" && m.re && thread.decides(m, ctx))
      d.put("replies", m.key, {
        request: m.re,
        ...(m.to !== undefined && { to: m.to }),
        json: body.json,
      });
  }

  /** The channel as folded: the one the draft started from when no message changed it. Called once, when the batch is done. */
  channel(): Channel {
    for (const [key, draft] of this.#threads) {
      const thread = draft.thread();
      if (thread !== this.#d.now.threads.get(key))
        (this.#d.own("threads") as Map<string, Thread>).set(key, thread);
    }
    this.#threads.clear();
    return this.#d.result();
  }
}

/** The channel `id` read from its messages, in the order they are given, for the sets of the moment. */
export function readChannel(id: Hex, messages: Iterable<Message>, ctx: FoldContext): Channel {
  const draft = new ChannelDraft(newChannel(id));
  for (const m of messages) draft.fold(m, ctx);
  return draft.channel();
}
