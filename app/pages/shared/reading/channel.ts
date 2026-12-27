/**
 * A channel: the messages of one channel read in position order, placed in its timeline or in a thread, with what
 * the person's own bots say of its setup. Who sent a message decides where it goes and whether it counts (invariant 1): a kind 8 only from the
 * person's own bots, a control or a click only from an own device or a prompt's owner, a panel's answers only from the bot it went to.
 */
import {
  KIND_ANSWER,
  KIND_CUT,
  KIND_EDIT,
  KIND_START,
  KIND_STATE,
  KIND_TEXT,
  KIND_UNREAD,
} from "../../../../src/protocol/kinds.ts";
import { type Hex, type Ref, refKey } from "./ids.ts";
import {
  type Bind,
  changesSettings,
  type FileInfo,
  type FileStep,
  hidesAnswer,
  isBind,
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

/** What a bot answered to a `/bind`: its name, the field and the text it wrote; a state of the channel (kind 8) has no text and says whether the bot removed the folder. */
export interface BindAnswer {
  readonly bot: Hex;
  readonly bind: Bind;
  readonly text: string;
  readonly unbound: boolean;
}

/** Where a click on a call's path, or a panel's request, stands, as the bot's messages to the hidden prompt say it. */
export type OpenAnswer =
  | { readonly is: "sent" | "started" | "cut" | "not-read" }
  | { readonly is: "refused"; readonly text: string }
  | {
      readonly is: "file";
      readonly file: FileInfo;
      readonly modified?: number;
      readonly at: number;
      readonly position: number;
    };

/** A hidden prompt that asks the bot for a file or a panel, with the newest of what the bot said to it. */
export interface OpenRequest {
  readonly prompt: Message;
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
  /** The owner's replies read, by their key: the request each answers and the bot it went to. */
  readonly replies: ReadonlyMap<string, ReplyRecord>;
  /** The control prompts of the owner's own devices, by their key: `true` when the bot's lines to it are not drawn (`/stop`). */
  readonly controls: ReadonlyMap<string, boolean>;
  /** The bot each top-level control `/bind` went to: only its answer is read for `bound`. */
  readonly bindControls: ReadonlyMap<string, Hex>;
  /** The control `/bind` prompts whose answer confirmed and was not drawn: the later pieces of that text are not drawn either. */
  readonly bindConfirmed: ReadonlySet<string>;
  /** The bot each top-level word that changes the channel's defaults went to: only its answer is read for `defaults`. */
  readonly defaultsControls: ReadonlyMap<string, Hex>;
  /** The names of those words that the bot they went to has answered. */
  readonly defaultsAnswered: ReadonlySet<Hex>;
  /** What the bot first answered to each of those words and to each top-level `/bind`, by the word's name: the set-up window waits on it. */
  readonly answers: ReadonlyMap<Hex, Message>;
  /** The clicks on a call's path of the owner's own devices, by their prompt's key. */
  readonly opens: ReadonlyMap<string, OpenRequest>;
  /** The panels' requests of the owner's own devices, by their prompt's key, with what their bot said. */
  readonly panels: ReadonlyMap<string, OpenRequest>;
  /** Every panel request seen, from any sender: the answers to one are hidden whoever sent it. */
  readonly panelPrompts: ReadonlySet<string>;
  /** The setup of each bot of the channel, from whichever is placed later: its newest state or its newest line to a `/bind` prompt. */
  readonly bound: ReadonlyMap<Hex, BindAnswer>;
  /** What new threads start with, by bot, from whichever is placed later: the bot's newest state or its newest `defaults` in an answer to a word. */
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
  bindControls: noMap(),
  bindConfirmed: noSet(),
  defaultsControls: noMap(),
  defaultsAnswered: noSet(),
  answers: noMap(),
  opens: noMap(),
  panels: noMap(),
  panelPrompts: noSet(),
  bound: noMap(),
  defaults: noMap(),
  github: noMap(),
  repository: noMap(),
  working: noMap(),
  steps: noMap(),
});

const SENT: OpenAnswer = { is: "sent" };
const STARTED: OpenAnswer = { is: "started" };
const CUT: OpenAnswer = { is: "cut" };
const NOT_READ: OpenAnswer = { is: "not-read" };

const open = (prompt: Message): OpenRequest => ({ prompt, answer: SENT, replies: [] });

/** What the bot said to the request: a start or a cut never undoes an answer. */
function took(request: OpenRequest, m: Message): OpenRequest {
  const { is } = request.answer;
  const waiting = is === "sent" || is === "started";
  let answer = request.answer;
  if (m.body.is === "start" && is === "sent") answer = STARTED;
  else if (m.body.is === "cut" && waiting) answer = CUT;
  else if (m.body.is === "not-read" && waiting) answer = NOT_READ;
  else if (m.body.is === "answer") {
    const [file] = m.files;
    answer =
      file && m.body.markdown === ""
        ? {
            is: "file",
            file,
            ...(m.modified !== undefined && { modified: m.modified }),
            at: m.time,
            position: m.position,
          }
        : { is: "refused", text: m.body.markdown };
  }
  return { prompt: request.prompt, answer, replies: [...request.replies, refOf(m)] };
}

const ANSWERS_OF_THE_BOT = new Set<number>([KIND_START, KIND_ANSWER, KIND_CUT, KIND_UNREAD]);
/** Whether a message of `kind` is one a bot answers a request with. */
export const isAnswerKind = (kind: number): boolean => kind >= KIND_START && kind <= KIND_UNREAD;

/** What the bot writes to a `/stop` control: its start, cut, not-read, parts, answer and text. A request, its edits and lines stay. */
const hiddenAnswer = (m: Message) =>
  ["start", "cut", "not-read", "part", "answer", "text"].includes(m.body.is);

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

  /** The bot's edit `m` gives its text `key`, of the channel's list or under the prompt it answers, the words `markdown`. False when it names no such text. */
  #rewrite(m: Message, key: string, markdown: string): boolean {
    const at = this.#d.now.messages.findLastIndex((text) => text.key === key);
    const text = this.#d.now.messages[at];
    if (
      text?.body.is !== "text" ||
      !isOwnText(text, m) ||
      text.thread !== undefined ||
      !this.#hasBot(m.sender)
    )
      return false;
    const rewritten: Message = { ...text, body: { ...text.body, markdown } };
    (this.#d.own("messages") as Message[])[at] = rewritten;
    const thread = this.#d.now.threadOf.get(key);
    if (thread !== undefined) {
      this.#d.put("threadOf", m.key, thread);
      this.#thread(thread)?.rewrite(rewritten);
    }
    return true;
  }

  /** A control or a click counts only from the person's own devices, or from one whose prompt the thread's bot started. */
  #trusts(m: Message, ctx: FoldContext): boolean {
    return (
      ctx.own.has(m.sender) ||
      (m.thread !== undefined && this.#thread(m.thread)?.trusts(m.sender, ctx) === true)
    );
  }

  #bind(m: Message, bind: Bind, text: string): void {
    this.#d.put("bound", m.sender, { bot: m.sender, bind, text, unbound: false });
  }

  /** The thread a message of a channel belongs to, once read, or none: the message stands in the channel's list. */
  #route(m: Message, ctx: FoldContext): string | undefined {
    const { threadOf } = this.#d.now;
    const re = m.re && refKey(m.re);
    switch (m.body.is) {
      case "prompt":
      case "text":
        if (m.thread !== undefined) return m.thread;
        this.#ensure(m.key).setRoot(m, ctx);
        // A state of the bot can name the thread before its root is held.
        this.#ofState(m.key);
        this.#d.push("timeline", m.position);
        return m.key;
      case "start":
      case "cut":
      case "not-read":
      case "reply":
      case "edit":
      case "line-edit":
        return (re !== undefined ? threadOf.get(re) : undefined) ?? m.thread;
      case "file":
        if (m.thread !== undefined) return m.thread;
        this.#d.push("timeline", m.position);
        return undefined;
      case "unreadable": {
        if (m.thread !== undefined && m.opened) return m.thread;
        // A content that did not open is placed as before the header held a thread, whatever thread the header names: its `re` is in the clear.
        // Only a line's text and a line's edit (naming a message that is no thread's root) are routed so; any other stays in the channel's list.
        const key = re === undefined ? undefined : threadOf.get(re);
        const routed =
          key !== undefined && (m.kind === KIND_TEXT || (m.kind === KIND_EDIT && key !== re))
            ? key
            : undefined;
        if (routed === undefined) this.#d.push("timeline", m.position);
        return routed;
      }
      default:
        return m.thread;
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
    // A bot's state of the channel is drawn as nothing, whether its body opened and the codec reads it or not. One of the person's own bots sets
    // the setup and the defaults from it; the messages are folded in position order, so the later place wins against an answer, each word on its own.
    if (m.kind === KIND_STATE) {
      const state = m.channelState;
      if (state && ctx.ownBots.has(m.sender)) {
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
      return;
    }
    const { body } = m;
    const ref = m.re;
    const re = ref && refKey(ref);
    if (m.control && body.is === "prompt" && this.#trusts(m, ctx)) {
      d.put("controls", m.key, hidesAnswer(body.text));
      if (isBind(body.text) && m.thread === undefined && m.to !== undefined)
        d.put("bindControls", m.key, m.to);
      if (changesSettings(body.text)) {
        if (m.thread === undefined && m.to !== undefined) d.put("defaultsControls", m.key, m.to);
        else if (m.thread !== undefined) this.#thread(m.thread)?.sentWord(refOf(m), body.text);
      }
      return;
    }
    // The first line of the bot to a word of the channel, its start apart: a text over 64 KiB comes in several, the fields on the first.
    // The bot answers such a word in the channel: a line of its own inside a thread answers none.
    if (
      ref &&
      re !== undefined &&
      m.thread === undefined &&
      body.is !== "start" &&
      !d.now.answers.has(ref.name) &&
      (d.now.bindControls.get(re) === m.sender || d.now.defaultsControls.get(re) === m.sender)
    )
      d.put("answers", ref.name, m);
    // The bot's confirmation of such a word is read and not drawn; its refusal is drawn as any notice of the bot. Any line of the bot to the
    // word answers it but its start, which names every prompt it acts on.
    if (
      ref &&
      re !== undefined &&
      m.thread === undefined &&
      d.now.defaultsControls.get(re) === m.sender &&
      body.is !== "start"
    ) {
      d.add("defaultsAnswered", ref.name);
      if (body.is === "text" && m.defaults) {
        d.put("defaults", m.sender, m.defaults);
        return;
      }
    }
    // The answer of the bot to a control `/bind` is always read into `bound` (its folder is the stored one even on a refusal), and not drawn only
    // when it confirms: `applied` true on a usable folder. Any other, and a word refused with no bind field, is drawn as any refused word.
    if (re !== undefined && d.now.bindControls.get(re) === m.sender && body.is === "text") {
      if (m.bind) {
        this.#bind(m, m.bind, body.markdown);
        if (m.bind.applied === true && m.bind.state === "usable") {
          d.add("bindConfirmed", re);
          return;
        }
      } else if (d.now.bindConfirmed.has(re)) return; // a later piece of the same text goes with its first
    }
    if (re !== undefined && d.now.controls.get(re) === true && hiddenAnswer(m)) return;
    // A panel's request is hidden from any sender; it fills the panel's store only from the person's own devices, as a click does.
    if (m.panel !== undefined && body.is === "prompt") {
      d.add("panelPrompts", m.key);
      if (ctx.own.has(m.sender)) d.put("panels", m.key, open(m));
      return;
    }
    // Its answers (kinds 3 to 7) are hidden whoever wrote them, and read only from the bot the request went to (invariant 1).
    if (re !== undefined && isAnswerKind(m.kind) && d.now.panelPrompts.has(re)) {
      const request = d.now.panels.get(re);
      if (request && m.sender === request.prompt.to) d.put("panels", re, took(request, m));
      return;
    }
    // A click counts as one only from the person's own devices, as a control prompt does; any other prompt with the field is a prompt.
    if (m.open && body.is === "prompt" && this.#trusts(m, ctx)) {
      d.put("opens", m.key, open(m));
      return;
    }
    // Only the bot the click went to answers it (invariant 1: the other bots of a channel act on nothing here).
    const click = re === undefined ? undefined : d.now.opens.get(re);
    if (
      re !== undefined &&
      click &&
      m.sender === click.prompt.to &&
      ANSWERS_OF_THE_BOT.has(m.kind)
    ) {
      d.put("opens", re, took(click, m));
      return;
    }
    const reply = re === undefined ? undefined : d.now.replies.get(re);
    const replyThread = re === undefined ? undefined : d.now.threadOf.get(re);
    if (m.re && reply && replyThread !== undefined && ANSWERS_OF_THE_BOT.has(m.kind)) {
      this.#thread(replyThread)?.takeVerdict(m, m.re, reply);
      return;
    }
    // The bot's own line that answers a top-level prompt (`re` it): under that prompt, never a message of the channel.
    const lineOf = re === undefined ? undefined : d.now.threadOf.get(re);
    const line = lineOf === undefined ? undefined : this.#thread(lineOf);
    if (
      body.is === "text" &&
      m.thread === undefined &&
      lineOf !== undefined &&
      line?.answersLine(m)
    ) {
      d.put("threadOf", m.key, lineOf);
      line.takeLine(m);
      // A prompt answered with a bind field (whatever its text, the bot parses it) is the panel's, not the conversation's: it and the line under it are not drawn.
      if (m.bind) {
        this.#bind(m, m.bind, body.markdown);
        const root = line.root?.position;
        d.remove("timeline", (position) => position === root);
      }
      // A word typed by hand to a bot is answered the same way: the settings follow it.
      if (m.defaults) d.put("defaults", m.sender, m.defaults);
      return;
    }
    // The bot takes back a text of its own that stands in the channel's list: it leaves the timeline (its message stays read). Only a bot of the
    // channel does: a person's text stays where it is.
    if (body.is === "edit" && body.withdrawn && m.re) {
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
      body.is === "edit" &&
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
    // A reply counts for a verdict only from one of the owner's devices, to the session's bot.
    if (body.is === "reply" && m.re && thread.trusts(m.sender, ctx) && m.to === thread.bot)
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
