/**
 * A thread of a channel (app data design, 6): the messages the opening message's thread holds, folded in the
 * relay's order into items, the status of every prompt and request, and what the session says of itself. The thread is a value: a fold copies what
 * it writes once, so a thread, an item or a map no message touched keeps its object, and a memoised row does not render again (plan 4). Who counts
 * decides what is shown (invariant 1): only the session's bot starts, cuts, answers and asks here, and a reply counts only from a device whose
 * prompt the bot started or one of the person's own.
 */
import type { WorkState } from "../../../../src/protocol/fields.ts";
import { KIND_PROMPT, threadBot } from "../../../../src/protocol/kinds.ts";
import type { WorkGit } from "../../../../src/protocol/work-git.ts";
import { type Hex, parseObject, type Ref, refKey } from "./ids.ts";
import {
  type FileInfo,
  type FileStep,
  isClosed,
  type LineFields,
  leavesHint,
  type Message,
  refOf,
} from "./message.ts";
import { SessionWord, type ThreadSettings, threadSettings } from "./session-settings.ts";
import type { SessionUsage } from "./session-text.ts";

/** Where a prompt of the owner's stands. */
export type PromptStatus = "sent" | "running" | "answered" | "cut" | "not-read";

/** Where a request to the owner stands. */
export type RequestStatus =
  | { readonly is: "open" | "replied" | "withdrawn" | "answered" }
  | { readonly is: "rewritten"; readonly markdown: string };

const OPEN: RequestStatus = { is: "open" };
const REPLIED: RequestStatus = { is: "replied" };
const WITHDRAWN: RequestStatus = { is: "withdrawn" };
const ANSWERED: RequestStatus = { is: "answered" };

/** The owner's reply a request's card shows: which reply, its body, whether the bot took it. */
export interface OwnerAnswer {
  readonly reply: Ref;
  readonly json: string;
  readonly taken: boolean;
}

/** Why the bot did not take a reply, and which reply it was. */
export interface Refusal {
  readonly reply: Ref;
  readonly text: string;
}

/** A reply of the owner's, by what it answers and the bot it went to. */
export interface ReplyRecord {
  readonly request: Ref;
  readonly to?: Hex;
  /** The reply's body: what the request's card says was answered once the bot takes it. */
  readonly json: string;
}

/** What the first sign of the prompt's bot says the opening prompt was (a prompt's start and a cut are no sign). */
export type Settlement = "session" | "no-session" | "not-run";

/** A session's state, as the sessions board shows it. */
export type SessionState = "idle" | "running" | "waiting";

/** A bot's answer to a prompt, in segments: a run of its parts joined as they are written, ended by a line or any other entry. */
export interface AnswerGroup {
  readonly item: "answer";
  /** The bot and the answer's name: what each part's `re` names. Every segment of one answer has the same one. */
  readonly ref: Ref;
  /** The position of its first part, or of the answer when no part came. */
  readonly position: number;
  /** The time of its first part, or of the answer when no part came: the day the answer begins on. */
  readonly time: number;
  readonly markdown: string;
  /** Nothing more is written in it: the whole answer came, or its prompt was cut. */
  readonly done: boolean;
  /** The prompt it answers, once the answer names it. */
  readonly prompt?: Ref;
  /** An earlier segment of the same answer stands above it: no header of its own. */
  readonly continues: boolean;
}

/** A line of a turn: a call or a task, with what its newest message says. */
export interface WorkLine {
  readonly item: "line";
  readonly ref: Ref;
  readonly position: number;
  readonly time: number;
  /** The prompt the line names: it is open while that prompt runs. */
  readonly prompt?: Ref;
  readonly fields: LineFields;
  /** The time of the edit that closed the line: the bot's build time, which the file window compares a file's change with. */
  readonly ended?: number;
}

/** One entry of a thread, in position order. */
export type Item = Message | AnswerGroup | WorkLine;

/** What a thread draws: an item, or the messages that cannot be read as one counted row. */
export type Entry =
  | { readonly is: "item"; readonly item: Item }
  | { readonly is: "unreadable"; readonly count: number; readonly first: Message };

/** How a line stands now. */
export type LineState =
  | { readonly is: "running"; readonly since?: number }
  | { readonly is: "waiting" | "written" | "interrupted" };

/** The thread's note (thread fields design 7): the text of the newest readable note of an app device, which device wrote it, and where. */
export interface ThreadNote {
  /** Up to 500 characters; empty for no note. */
  readonly text: string;
  readonly sender: Hex;
  readonly position: number;
  readonly time: number;
}

/** Where the newest readable field message of each of the bot's slots stands: a slot held wins over what the ordinary messages say. */
export interface FieldPlaces {
  readonly title?: number;
  readonly settings?: number;
  readonly work?: number;
}

/** The sets a fold reads at the moment it runs: the person's own devices and bots (a thread keeps no copy of them). */
export interface FoldContext {
  readonly own: ReadonlySet<Hex>;
  readonly ownBots: ReadonlySet<Hex>;
  /** The own bots the person removed: what they left running, and what their last state says they work on, counts for nothing. */
  readonly goneBots: ReadonlySet<Hex>;
}

export interface Thread {
  /** The hex of the opening message's reference, as the header of every message of the thread names it. */
  readonly key: string;
  /** The opening message, once read. */
  readonly root?: Message;
  /** The bot the opening prompt mentions: the session's bot. */
  readonly bot?: Hex;
  /** The session's bot names the thread as one it works on beyond a prompt's own turn, in its newest state of the channel. */
  readonly aside?: true;
  /** The file the session's bot says it writes now, in its newest state of the channel: a call a reply holds draws no line meanwhile. */
  readonly step?: FileStep;
  /** The session's bot is one of the person's that was removed: it writes no end of what it left running. */
  readonly gone?: true;
  readonly items: readonly Item[];
  readonly prompts: ReadonlyMap<string, PromptStatus>;
  /** Why the bot cut a prompt or did not read it, when its message says: the prompt's sender was removed. Read only with a status of `cut` or `not-read`. */
  readonly whys: ReadonlyMap<string, "removed">;
  /** When the bot started each prompt it did, by the time of its start (the bot's clock). A cut or an answer keeps it. */
  readonly started: ReadonlyMap<string, number>;
  /** The prompt of each answer name, so that an answer is tied to its prompt before it is placed. */
  readonly answered: ReadonlyMap<Hex, Ref>;
  readonly requests: ReadonlyMap<string, RequestStatus>;
  /** The opening prompt's, set by the first sign of its bot in position order and never changed. */
  readonly settlement?: Settlement;
  /** By request: the owner's reply that stands for it, and whether the bot took it. */
  readonly replied: ReadonlyMap<string, OwnerAnswer>;
  /** Why the bot did not take the last reply to a request, and which reply it was. */
  readonly reasons: ReadonlyMap<string, Refusal>;
  /** The time of the newest message of the session's bot: the sessions board's order. */
  readonly lastReply?: number;
  /**
   * The bot's time of the newest of the session's words the thread shows: a whole answer to a prompt, or a `say` text, which is how a turn
   * the agent started itself speaks (the bot's own answers to `/status`, `/help` and a resume are written so too). Checks that ended no
   * later than this are not notified (`checks.ts`).
   */
  readonly answeredAt?: number;
  /** The session's title: from the bot's `title` slot when one reads, else from its newest title message. */
  readonly sessionTitle?: string;
  /** The session's line: from the bot's `work` slot when one reads, else from the newest work's end of its bot that has one. */
  readonly session?: string;
  /** What the session runs with: from the bot's `settings` slot when one reads, else from the newest `settings` of its lines and turn-end messages. */
  readonly settings?: ThreadSettings;
  /**
   * The session's line is newer than `settings`: with a `work` or a `settings` slot, the newest `work` slot is newer than the newest `settings` slot
   * (#518); with neither, `session` is from a work's end that came after `settings` and carries none.
   */
  readonly settingsBehind?: true;
  /** What the thread did on git and on a code host, from the bot's `work` slot (code host design 5.4); absent when it says none. */
  readonly git?: WorkGit;
  /** The bot's slots that hold a readable field message (thread fields design 7). */
  readonly fieldPlaces?: FieldPlaces;
  /** The newest readable note of an app device; absent when none was read. */
  readonly note?: ThreadNote;
  /** The newest note of an app device did not open or does not read on this device: an older readable one may stand in `note`, and no note is written over it. */
  readonly noteUnreadable?: true;
  /**
   * What the newest state of an app device says (thread state design 2), `unknown` when it does not open or does not read on this device: no older
   * one stands behind it. Absent with no state written, which is `active`.
   */
  readonly state?: WorkState | "unknown";
  /** The words the app itself sent in this thread that change a value, by their message. */
  readonly sentWords: ReadonlyMap<string, string>;
  /** The `usage` of the bot's `work` slot when one reads, else the newest `usage` among this thread's works' ends that carries a cost: the thread's line. */
  readonly costUsage?: SessionUsage;
  /** The bot's guess at the owner's next prompt, while nothing has come after it. */
  readonly hint?: string;
  /** The files of the images each line's call returned, by the line. */
  readonly images: ReadonlyMap<string, readonly FileInfo[]>;
  /** The devices whose prompts the bot started here: its owner's, the only ones whose reply it takes. */
  readonly owners: ReadonlySet<Hex>;
  /** The index in `items` of each segment of an answer, by the answer's reference. */
  readonly segments: ReadonlyMap<string, readonly number[]>;
  /** The index in `items` of each line, by the line's reference. */
  readonly lineIndex: ReadonlyMap<string, number>;
}

// One empty collection stands for all of them: a draft copies a collection before it writes it, so none is ever written.
const NO_MAP: ReadonlyMap<unknown, unknown> = new Map();
const NO_SET: ReadonlySet<unknown> = new Set();
const noMap = <K, V>() => NO_MAP as ReadonlyMap<K, V>;

/** A thread with nothing in it. */
export const newThread = (key: string): Thread => ({
  key,
  items: [],
  prompts: noMap(),
  whys: noMap(),
  started: noMap(),
  answered: noMap(),
  requests: noMap(),
  replied: noMap(),
  reasons: noMap(),
  sentWords: noMap(),
  images: noMap(),
  owners: NO_SET as ReadonlySet<Hex>,
  segments: noMap(),
  lineIndex: noMap(),
});

const sameRef = (a: Ref | undefined, b: Ref | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.device === b.device && a.name === b.name);

type Writable<T> = { -readonly [K in keyof T]: T[K] };
type MapField =
  | "prompts"
  | "whys"
  | "started"
  | "answered"
  | "requests"
  | "replied"
  | "reasons"
  | "sentWords"
  | "images"
  | "segments"
  | "lineIndex";
type Mutable<M> = M extends ReadonlyMap<infer K, infer V> ? Map<K, V> : never;

/** Whether a reply of `sender` is the owner's: a device whose prompt the bot started here, or one of the person's own. */
export const trusts = (thread: Thread, sender: Hex, ctx: FoldContext): boolean =>
  thread.owners.has(sender) || ctx.own.has(sender);

/** Whether the edit `m` can withdraw or rewrite `text`: a text of the edit's own sender that no session word stands in for. */
export const isOwnText = (text: Message, m: Message): boolean =>
  text.body.is === "text" && text.sender === m.sender && text.sessionText === undefined;

/**
 * A thread being folded: a working copy that copies each collection the first time it writes one, so that a batch of messages costs one copy
 * of what it touches, and that `thread()` hands back the thread it started from when nothing changed.
 */
export class ThreadDraft {
  readonly #w: Writable<Thread>;
  readonly #base: Thread;
  readonly #copied = new Set<string>();
  #changed = false;

  constructor(base: Thread) {
    this.#base = base;
    this.#w = { ...base };
  }

  /**
   * The thread as folded so far: the one the draft started from, when no message changed it. It shares the collections the draft goes on writing
   * (a collection is copied once, when the first message writes it): a caller takes it once, when the batch is done, and keeps no thread from the
   * middle of a batch, which a later message of the batch may change.
   */
  thread(): Thread {
    return this.#changed ? { ...this.#w } : this.#base;
  }

  #map<K extends MapField>(name: K): Mutable<Thread[K]> {
    if (!this.#copied.has(name)) {
      (this.#w as Record<string, unknown>)[name] = new Map(
        this.#w[name] as ReadonlyMap<never, never>,
      );
      this.#copied.add(name);
      this.#changed = true;
    }
    return this.#w[name] as unknown as Mutable<Thread[K]>;
  }

  #items(): Item[] {
    if (!this.#copied.has("items")) {
      this.#w.items = [...this.#w.items];
      this.#copied.add("items");
      this.#changed = true;
    }
    return this.#w.items as Item[];
  }

  #owners(): Set<Hex> {
    if (!this.#copied.has("owners")) {
      this.#w.owners = new Set(this.#w.owners);
      this.#copied.add("owners");
      this.#changed = true;
    }
    return this.#w.owners as Set<Hex>;
  }

  /** Writes `value` under `key` of a map of the thread unless it holds it already, so that a message that repeats a value copies nothing. */
  #put<K extends MapField>(
    name: K,
    key: Thread[K] extends ReadonlyMap<infer Key, unknown> ? Key : never,
    value: Thread[K] extends ReadonlyMap<unknown, infer Value> ? Value : never,
  ): void {
    const held = this.#w[name] as ReadonlyMap<unknown, unknown>;
    if (held.has(key) && held.get(key) === value) return;
    (this.#map(name) as Map<unknown, unknown>).set(key, value);
  }

  /** Removes `key` from a map of the thread when it holds it. */
  #drop<K extends MapField>(
    name: K,
    key: Thread[K] extends ReadonlyMap<infer Key, unknown> ? Key : never,
  ): void {
    if ((this.#w[name] as ReadonlyMap<unknown, unknown>).has(key))
      (this.#map(name) as Map<unknown, unknown>).delete(key);
  }

  #set<K extends keyof Thread>(name: K, value: Thread[K]): void {
    if (this.#w[name] === value) return;
    this.#w[name] = value;
    this.#changed = true;
  }

  /** The session's bot as the draft holds it now, which the channel reads between two of its messages. */
  get bot(): Hex | undefined {
    return this.#w.bot;
  }

  /** The opening message as the draft holds it now, read between two messages of the channel as `bot` is. */
  get root(): Message | undefined {
    return this.#w.root;
  }

  /** Whether a reply of `sender` is the owner's, by what the draft holds now. */
  trusts(sender: Hex, ctx: FoldContext): boolean {
    return trusts(this.#w, sender, ctx);
  }

  /** Whether `m`, a text with no thread, is the line of the session's bot that answers the opening prompt. */
  answersLine(m: Message): boolean {
    const { bot, root } = this.#w;
    return (
      bot !== undefined &&
      m.sender === bot &&
      sameRef(m.re, root && refOf(root)) &&
      m.re !== undefined
    );
  }

  /** The opening message of the thread, which the channel places before it reads it. */
  setRoot(root: Message, ctx: FoldContext): void {
    const bot = threadBot(root);
    this.#set("root", root);
    this.#set("bot", bot);
    // A removal reads every channel again, so this is the one place it is set.
    this.#set("gone", (bot !== undefined && ctx.goneBots.has(bot)) || undefined);
  }

  /** Whether the session's bot says it works on the thread aside, which the channel reads from the bot's state. */
  setAside(aside: boolean): void {
    this.#set("aside", aside || undefined);
  }

  /** The file the session's bot says it writes, which the channel reads from the bot's state as `aside`. */
  setStep(step: FileStep | undefined): void {
    const held = this.#w.step;
    if (held?.path !== step?.path || held?.at !== step?.at) this.#set("step", step);
  }

  /** A word the app sent in this thread that changes a value: a line of the bot that names it and confirms it is read and not drawn. */
  sentWord(ref: Ref, word: string): void {
    this.#put("sentWords", refKey(ref), word);
  }

  /** Keeps the newest of the times given for `key`. */
  #newest(key: "lastReply" | "answeredAt", time: number): void {
    this.#set(key, Math.max(this.#w[key] ?? Number.NEGATIVE_INFINITY, time));
  }

  /** `answeredAt` for a text of the session's bot that is drawn, when it is one of the session's words. */
  #said(m: Message): void {
    if (m.body.is === "text" && m.body.say === "say") this.#newest("answeredAt", m.time);
  }

  /** Whether the newest item, the bot's work's ends and run lines aside, is a message of a person. */
  #lastItemIsPrompt(): boolean {
    for (let i = this.#w.items.length - 1; i >= 0; i--) {
      const item = this.#w.items[i];
      if (item?.item !== "message") return false;
      if (isTurnEnd(this.#w, item) || isRunLine(this.#w, item)) continue;
      return item.body.is === "prompt";
    }
    return false;
  }

  /** The index of the item the edit `m` withdraws, by `re`. */
  #withdrawnText(m: Message): number {
    const { re } = m;
    if (!re) return -1;
    return this.#w.items.findIndex(
      (item) => item.item === "message" && sameRef(refOf(item), re) && isOwnText(item, m),
    );
  }

  #reindex(): void {
    const segments = new Map<string, number[]>();
    const lines = new Map<string, number>();
    this.#w.items.forEach((item, i) => {
      const key = item.item === "message" ? "" : refKey(item.ref);
      if (item.item === "answer") segments.set(key, [...(segments.get(key) ?? []), i]);
      else if (item.item === "line") lines.set(key, i);
    });
    this.#w.segments = segments;
    this.#w.lineIndex = lines;
    this.#copied.add("segments").add("lineIndex");
    this.#changed = true;
  }

  /** The bot's line that answers the opening prompt: an item under it, and the first sign unless one came before. */
  takeLine(m: Message): void {
    if (this.#w.settlement === undefined) this.#set("settlement", "no-session");
    this.#items().push(m);
    this.#set("hint", undefined);
    this.#said(m);
    this.#newest("lastReply", m.time);
  }

  /** The bot rewrote `text`, which this thread opens with or holds as a line: the new text takes its place, and that is no reply. */
  rewrite(text: Message): void {
    if (this.#w.root?.key === text.key) this.#set("root", text);
    const i = this.#w.items.findIndex((item) => item.item === "message" && item.key === text.key);
    if (i >= 0) this.#items()[i] = text;
  }

  /**
   * What the bot says to the reply `reply` (`ref` is its reference), from the bot it was `to` alone: its empty kind 5 means the answer was handed
   * on, whatever the request's status was; anything else is a reason, and the request waits again.
   */
  takeVerdict(m: Message, ref: Ref, reply: ReplyRecord): void {
    const request = refKey(reply.request);
    if (this.#w.bot === undefined || m.sender !== this.#w.bot || !this.#w.requests.has(request))
      return;
    this.#newest("lastReply", m.time);
    let reason: string;
    switch (m.body.is) {
      case "answer": {
        if (m.body.markdown === "") {
          // A rewritten request keeps its text: what the bot wrote of it is more than "answered".
          const status = this.#w.requests.get(request)?.is;
          if (status === "open" || status === "replied" || status === "withdrawn")
            this.#put("requests", request, ANSWERED);
          this.#drop("reasons", request);
          const held = this.#w.replied.get(request);
          if (!held?.taken || !sameRef(held.reply, ref) || held.json !== reply.json)
            this.#put("replied", request, { reply: ref, json: reply.json, taken: true });
          return;
        }
        reason = m.body.markdown;
        break;
      }
      case "cut":
        reason = "The bot did not take this answer.";
        break;
      case "not-read":
        reason = "The bot could not read this answer.";
        break;
      default:
        return; // a start is no verdict
    }
    const held = this.#w.reasons.get(request);
    if (!held || !sameRef(held.reply, ref) || held.text !== reason)
      this.#put("reasons", request, { reply: ref, text: reason });
    // The bot did not take it: it no longer stands for the request, whatever the request's status.
    if (sameRef(this.#w.replied.get(request)?.reply, ref)) this.#drop("replied", request);
    if (this.#w.requests.get(request)?.is === "replied") this.#put("requests", request, OPEN);
  }

  /**
   * One message of the thread. A start, cut, not-read, answer, part, request or edit counts only from the session's bot; a reply only from a device
   * whose prompt the bot started or one of the person's own.
   */
  take(m: Message, ctx: FoldContext): void {
    const fromBot = this.#w.bot !== undefined && m.sender === this.#w.bot;
    const before = this.#w.items.length;
    this.#fold(m, ctx, fromBot);
    // Any later item of the thread lets the hint go, but a work's end or a title of the bot (the guess may land before either).
    if (this.#w.items.length > before && !(fromBot && leavesHint(m))) this.#set("hint", undefined);
  }

  #fold(m: Message, ctx: FoldContext, fromBot: boolean): void {
    const { body } = m;
    if (fromBot && m.sessionText?.is === "next") {
      // A guess made before a prompt already in the thread is stale: the newest item before it, the bot's own lines aside, is not the person's.
      this.#set("hint", this.#lastItemIsPrompt() ? undefined : m.sessionText.guess);
      return;
    }
    const places = this.#w.fieldPlaces;
    if (fromBot && body.is === "text" && m.settings && places?.settings === undefined) {
      this.#set("settings", m.settings);
      if (places?.work === undefined) this.#set("settingsBehind", undefined);
    }
    // The bot's line to a word the app sent is read above and not drawn when it confirms the word; a refusal, a line that reports another value, and
    // a line with no `answers` (an older bot) are drawn.
    if (fromBot && body.is === "text" && body.say === "tell" && m.answers && m.settings) {
      const word = this.#w.sentWords.get(refKey(m.answers));
      if (word !== undefined && SessionWord.confirms(word, m.settings)) return;
    }
    // The first sign decides what the opening prompt was (a prompt's start is no sign).
    if (fromBot && this.#w.settlement === undefined) {
      const rootRef = this.#w.root && refOf(this.#w.root);
      if (body.is === "request" || body.is === "part" || body.is === "line" || body.is === "file")
        this.#set("settlement", "session");
      // A `tell` is the bot answering a Stop or a reply typed in the thread: it can precede a word's own line.
      else if (body.is === "text" && m.thread !== undefined && body.say !== "tell")
        this.#set("settlement", "session");
      else if (body.is === "answer" && sameRef(m.re, rootRef))
        this.#set("settlement", m.noSession ? "no-session" : "session");
      else if (body.is === "not-read" && sameRef(m.re, rootRef)) this.#set("settlement", "not-run");
    }
    // The bot takes back a text of its own (the restart's notice): its row leaves the thread, and that is no reply.
    if (fromBot && body.is === "edit" && body.withdrawn) {
      const i = this.#withdrawnText(m);
      if (i >= 0) {
        this.#items().splice(i, 1);
        this.#reindex();
        return;
      }
    }
    const re = m.re && refKey(m.re);
    switch (body.is) {
      case "prompt": {
        this.#put("prompts", m.key, "sent");
        if (m.answerName !== undefined && !sameRef(this.#w.answered.get(m.answerName), refOf(m)))
          this.#map("answered").set(m.answerName, refOf(m));
        if (m.thread !== undefined) this.#items().push(m);
        break;
      }
      case "start":
        if (!fromBot) return;
        if (re !== undefined && this.#w.prompts.has(re) && m.re) {
          this.#put("prompts", re, "running");
          this.#put("started", re, m.time);
          if (!this.#w.owners.has(m.re.device)) this.#owners().add(m.re.device);
        }
        break;
      case "cut":
      case "not-read":
        if (!fromBot) return;
        if (re !== undefined && this.#w.prompts.has(re)) {
          this.#put("prompts", re, body.is === "cut" ? "cut" : "not-read");
          if (body.why) this.#put("whys", re, body.why);
          else this.#drop("whys", re);
          this.#cut(m.sender, re);
        }
        break;
      case "part": {
        if (!fromBot || !m.re || m.re.device !== m.sender) return;
        // A part joins the entry before it when that is a segment of the same answer; else it opens a segment.
        const items = this.#items();
        const last = items.at(-1);
        if (last?.item === "answer" && sameRef(last.ref, m.re)) {
          items[items.length - 1] = { ...last, markdown: last.markdown + body.markdown };
          break;
        }
        const key = refKey(m.re);
        const held = this.#w.segments.get(key) ?? [];
        const previous = held.length > 0 ? items[held[held.length - 1] as number] : undefined;
        this.#map("segments").set(key, [...held, items.length]);
        items.push({
          item: "answer",
          ref: m.re,
          position: m.position,
          time: m.time,
          markdown: body.markdown,
          done: false,
          continues: previous?.item === "answer",
        });
        break;
      }
      case "answer": {
        if (!fromBot) return;
        if (re !== undefined && this.#w.prompts.has(re)) this.#put("prompts", re, "answered");
        this.#answer(m, body.markdown);
        // An empty answer draws nothing, and one that says it has no session is the bot's own refusal or word.
        if (body.markdown !== "" && !m.noSession) this.#newest("answeredAt", m.time);
        break;
      }
      case "request":
        if (!fromBot) return;
        this.#put("requests", m.key, OPEN);
        this.#items().push(m);
        break;
      case "reply": {
        // The owner's reply is no row of the thread: the request's card carries its state.
        if (
          re !== undefined &&
          this.#w.requests.get(re)?.is === "open" &&
          trusts(this.#w, m.sender, ctx)
        ) {
          this.#put("requests", re, REPLIED);
          this.#map("replied").set(re, { reply: refOf(m), json: body.json, taken: false });
        }
        break;
      }
      case "edit": {
        if (!fromBot) return;
        if (re === undefined || !this.#w.requests.has(re)) return;
        const status = this.#w.requests.get(re);
        if (body.withdrawn) {
          if (status?.is !== "answered") this.#put("requests", re, WITHDRAWN);
        } else if (body.answered) this.#put("requests", re, ANSWERED);
        else if (body.markdown !== undefined) {
          if (status?.is !== "rewritten" || status.markdown !== body.markdown)
            this.#put("requests", re, { is: "rewritten", markdown: body.markdown });
        }
        // Answered elsewhere: a reply of the owner's the bot has not taken does not stand for it.
        if (body.answered && this.#w.replied.get(re)?.taken === false) this.#drop("replied", re);
        break;
      }
      case "line":
        if (!fromBot) return;
        this.#map("lineIndex").set(m.key, this.#w.items.length);
        this.#items().push({
          item: "line",
          ref: refOf(m),
          position: m.position,
          time: m.time,
          fields: body.fields,
          ...(m.re && { prompt: m.re }),
          ...(isClosed(body.fields.status) && { ended: m.time }),
        });
        break;
      case "line-edit": {
        if (!fromBot) return;
        // A line the app does not hold (its text did not open here) changes nothing.
        const i = re === undefined ? undefined : this.#w.lineIndex.get(re);
        const line = i === undefined ? undefined : this.#w.items[i];
        if (i === undefined || line?.item !== "line") return;
        // The line's end is the edit that closed it: a later edit of a closed line does not move it.
        const ended =
          isClosed(body.fields.status) && !isClosed(line.fields.status) ? m.time : line.ended;
        this.#items()[i] = { ...line, fields: body.fields, ...(ended !== undefined && { ended }) };
        break;
      }
      case "image":
        // No item, no later message, no reply: an image comes under its line whenever it lands, and a line this thread lacks is drawn by none.
        if (fromBot && m.files.length > 0) this.#map("images").set(m.sender + body.line, m.files);
        return;
      case "text":
        // The mark of a work's end is no message of the thread, whoever wrote it: no row, no reply, no time.
        if (workDone(m)) return;
        if (fromBot && m.sessionText && !this.#sessionText(m, m.sessionText)) return;
        if (!(fromBot && m.sessionText) && m.thread !== undefined) {
          this.#items().push(m);
          if (fromBot) this.#said(m);
        }
        break;
      case "file":
        if (m.thread !== undefined) this.#items().push(m);
        break;
      case "unreadable":
        this.#items().push(m);
        break;
      default:
        return;
    }
    if (fromBot) this.#newest("lastReply", m.time);
  }

  /**
   * A field message of the thread (thread fields design 7), in position order: the newest that reads, of the thread's bot for its three slots and of an
   * app device for the note, wins over the ordinary messages. One that does not read changes nothing but the note's `noteUnreadable`. The state is the
   * newest an app device wrote, read or not (thread state design 2).
   */
  takeField(m: Message): void {
    const { field } = m;
    if (!field) return;
    if (field.slot === "note") {
      if (field.senderKind !== "app") return;
      // One that opened and does not read is unread as one that did not open: an editor saving over it would lose a newer note unseen.
      if (field.value?.slot !== "note") this.#set("noteUnreadable", true);
      else {
        const { sender, position, time } = m;
        this.#set("note", { text: field.value.note, sender, position, time });
        this.#set("noteUnreadable", undefined);
      }
      return;
    }
    if (field.slot === "state") {
      if (field.senderKind !== "app") return;
      this.#set("state", field.value?.slot === "state" ? field.value.state : "unknown");
      return;
    }
    const value = field.value;
    if (this.#w.bot === undefined || m.sender !== this.#w.bot || value === undefined) return;
    switch (value.slot) {
      case "title":
        this.#set("sessionTitle", value.title === "" ? undefined : value.title);
        break;
      case "settings":
        this.#set("settings", threadSettings(value.settings));
        break;
      case "work": {
        this.#set("git", value.git);
        // -0 reads as 0, as a turn-end's cost does: never `$-0.00`.
        const usage = value.usage && { at: value.usage.at, cost: value.usage.cost || 0 };
        // A slot that changes what the thread did alone keeps its place: the settings would read as behind (code host design 5.4).
        // With neither line nor cost it says nothing of either.
        if (value.git !== undefined && this.#keepsLine(value.session, usage)) return;
        this.#set("session", value.session);
        this.#set("costUsage", usage);
        break;
      }
      default:
        return;
    }
    const places = { ...this.#w.fieldPlaces, [value.slot]: m.position };
    this.#set("fieldPlaces", places);
    // Only a work or a settings slot moves the mark: with neither held, the ordinary messages keep deciding it.
    if (value.slot === "title") return;
    const behind =
      (places.work ?? Number.NEGATIVE_INFINITY) > (places.settings ?? Number.NEGATIVE_INFINITY);
    this.#set("settingsBehind", behind ? true : undefined);
  }

  /** Whether a `work` slot with `session` and `usage` says nothing new of the line and the cost. */
  #keepsLine(session: string | undefined, usage: SessionUsage | undefined): boolean {
    if (session === undefined && usage === undefined) return true;
    const held = this.#w.costUsage;
    return (
      this.#w.fieldPlaces?.work !== undefined &&
      session === this.#w.session &&
      usage?.at === held?.at &&
      usage?.cost === held?.cost
    );
  }

  /** What the session's bot says around its turn; false for a text that is no reply (a title). */
  #sessionText(m: Message, text: NonNullable<Message["sessionText"]>): boolean {
    switch (text.is) {
      case "title":
        if (text.title !== undefined && this.#w.fieldPlaces?.title === undefined)
          this.#set("sessionTitle", text.title);
        return false;
      case "run":
        this.#items().push(m);
        break;
      case "turn-end":
        if (text.duration !== undefined) this.#items().push(m);
        // The work slot holds the line and the cost whole; with either slot, the slots alone say whether the settings are behind.
        if (this.#w.fieldPlaces?.work !== undefined) break;
        if (text.session !== undefined) {
          this.#set("session", text.session);
          const places = this.#w.fieldPlaces;
          if (!m.settings && this.#w.settings && places?.settings === undefined)
            this.#set("settingsBehind", true);
        }
        if (
          text.usage?.cost !== undefined &&
          text.usage.at > (this.#w.costUsage?.at ?? Number.NEGATIVE_INFINITY)
        )
          this.#set("costUsage", text.usage);
        break;
      case "next":
        break;
    }
    return true;
  }

  /** The prompt `prompt` was cut: nothing more is written in the segments of its answer, whose text stays. */
  #cut(bot: Hex, prompt: string): void {
    for (const [name, ref] of this.#w.answered) {
      if (refKey(ref) !== prompt) continue;
      for (const i of this.#w.segments.get(refKey({ device: bot, name })) ?? []) {
        const a = this.#w.items[i];
        if (a?.item === "answer" && !a.done) this.#items()[i] = { ...a, done: true };
      }
    }
  }

  /** The whole answer `m`: it marks every segment of its answer done, and replaces them when they do not add up to it. */
  #answer(m: Message, markdown: string): void {
    const ref = refKey(refOf(m));
    const indices = this.#w.segments.get(ref);
    if (!indices) {
      if (markdown === "") return;
      this.#map("segments").set(ref, [this.#w.items.length]);
      this.#items().push({
        item: "answer",
        ref: refOf(m),
        position: m.position,
        time: m.time,
        markdown,
        done: true,
        continues: false,
        ...(m.re && { prompt: m.re }),
      });
      return;
    }
    let joined = "";
    for (const i of indices) {
      const a = this.#w.items[i];
      if (a?.item !== "answer") continue;
      joined += a.markdown;
      if (!a.done || !sameRef(a.prompt, m.re)) {
        const { prompt: _, ...rest } = a;
        this.#items()[i] = { ...rest, done: true, ...(m.re && { prompt: m.re }) };
      }
    }
    // The answer is the whole text: it replaces segments that do not add up to it (a part that did not open here, or never queued). An empty
    // answer keeps the text its parts already showed. The two texts are compared by canonical equivalence.
    const first = this.#w.items[indices[0] as number];
    if (
      markdown === "" ||
      markdown.normalize("NFC") === joined.normalize("NFC") ||
      first?.item !== "answer"
    )
      return;
    const items = this.#items();
    items[indices[0] as number] = { ...first, markdown };
    for (const i of indices.slice(1).reverse()) items.splice(i, 1);
    this.#reindex();
  }
}

// MARK: what a thread says of itself

/** The text a segment draws: without the line ends at its edges, which the bot writes to set a block apart in a reply read as one text. */
export function shownOf({ markdown }: AnswerGroup): string {
  // A line end is always a Character of its own, or CR LF's, so code units tell the edges. By hand: a streamed segment is read at each
  // part, and a regex that cuts the last of a long run backtracks quadratically.
  const ends = (at: number) => markdown[at] === "\n" || markdown[at] === "\r";
  let start = 0;
  let end = markdown.length;
  while (start < end && ends(start)) start++;
  while (end > start && ends(end - 1)) end--;
  return markdown.slice(start, end);
}

/** The thread's entries: its items, the messages that do not open grouped when they come one after another. */
export function entries(thread: Thread): readonly Entry[] {
  const out: Entry[] = [];
  for (const item of thread.items) {
    const last = out.at(-1);
    if (item.item !== "message" || item.body.is !== "unreadable") out.push({ is: "item", item });
    else if (last?.is === "unreadable") out[out.length - 1] = { ...last, count: last.count + 1 };
    else out.push({ is: "unreadable", count: 1, first: item });
  }
  return out;
}

/** The whole text of the answer `segment` belongs to: its segments joined, which is the answer's text once it landed. */
export const textOf = (thread: Thread, segment: AnswerGroup): string =>
  (thread.segments.get(refKey(segment.ref)) ?? [])
    .map((i) => thread.items[i])
    .flatMap((item) => (item?.item === "answer" ? [item.markdown] : []))
    .join("");

/** The prompt of this thread that a piece of the bot's reply names with `re` (a line, a request, a text that answers it), or none. */
export const promptNamed = (thread: Thread, re: Ref | undefined): Ref | undefined =>
  re && thread.prompts.has(refKey(re)) ? re : undefined;

/** The prompt an answer is the reply to: the one a whole answer names with `re`, or else the one whose answer name is the answer's name. */
export const promptOf = (thread: Thread, answer: AnswerGroup): Ref | undefined =>
  promptNamed(thread, answer.prompt) ?? thread.answered.get(answer.ref.name);

/** How `line` stands: open while its newest status is not an end and its prompt runs or was answered, or it names none. */
export function lineState(thread: Thread, line: WorkLine): LineState {
  const { status, startedAt } = line.fields;
  if (status !== "pending" && status !== "in_progress") return { is: "written" };
  if (line.prompt) {
    const prompt = thread.prompts.get(refKey(line.prompt));
    if (prompt !== "running" && prompt !== "answered") return { is: "interrupted" };
  }
  return status === "pending"
    ? { is: "waiting" }
    : { is: "running", ...(startedAt !== undefined && { since: startedAt }) };
}

const isOpen = (thread: Thread, at: number): WorkLine | undefined => {
  const item = thread.items[at];
  if (item?.item !== "line") return undefined;
  const { is } = lineState(thread, item);
  return is === "running" || is === "waiting" ? item : undefined;
};

/** The lines still open, oldest first. */
export const openLines = (thread: Thread): readonly WorkLine[] =>
  [...thread.lineIndex.values()].sort((a, b) => a - b).flatMap((at) => isOpen(thread, at) ?? []);

/**
 * The newest prompt of the thread by position: the last of its items that is one, else the opening prompt. With `bot`, a prompt addressed
 * to another bot is passed over.
 */
export function newestPrompt(thread: Thread, bot?: Hex): Message | undefined {
  for (let i = thread.items.length - 1; i >= 0; i--) {
    const item = thread.items[i];
    if (item?.item !== "message" || !thread.prompts.has(item.key)) continue;
    if (bot === undefined || item.to === undefined || item.to === bot) return item;
  }
  return thread.root && thread.prompts.has(thread.root.key) ? thread.root : undefined;
}

/**
 * The state the thread's own messages make, without what its bot says it works on aside: waiting for the owner while a request is open;
 * running while a prompt runs or a line is open; idle otherwise.
 */
export function turnState(thread: Thread): SessionState {
  if ([...thread.requests.values()].some((r) => r.is === "open")) return "waiting";
  if (
    [...thread.prompts.values()].includes("running") ||
    [...thread.lineIndex.values()].some((at) => isOpen(thread, at) !== undefined)
  )
    return "running";
  return "idle";
}

/** The state the screens show: `turnState`, and running also while the bot works on the thread aside, unless its newest prompt waits for the bot. Nothing runs for a removed bot. */
export function threadState(thread: Thread): SessionState {
  const state = turnState(thread);
  if (state === "running" && thread.gone) return "idle";
  if (state !== "idle" || !thread.aside) return state;
  // Only the session's bot takes a prompt of its own: one to another bot says nothing of this work.
  const prompt = newestPrompt(thread, thread.bot);
  return prompt && awaitsBot(thread, refOf(prompt)) ? "idle" : "running";
}

/** The prompts that are sent or running while an earlier prompt of the thread, by position, still runs. One pass over the thread. */
export function queued(thread: Thread): ReadonlySet<string> {
  const out = new Set<string>();
  let earlierRuns = false;
  for (const message of [thread.root, ...thread.items]) {
    if (message?.item !== "message" || message.body.is !== "prompt") continue;
    const status = thread.prompts.get(message.key);
    if (earlierRuns && (status === "sent" || status === "running")) out.add(message.key);
    if (status === "running") earlierRuns = true;
  }
  return out;
}

/**
 * Whether the bot has not read the prompt: it is sent, and no start, answer, cut or not-read names it. The bot writes a start for every
 * prompt it reads, words and commands included (`BotReader` of `src/protocol`), and a thread on the screens is whole.
 */
export function awaitsBot(thread: Thread, prompt: Ref): boolean {
  return thread.prompts.get(refKey(prompt)) === "sent";
}

/** Whether `m` is a work's end of the session's bot: the line under a reply, which is no reply itself. */
export const isTurnEnd = (thread: Thread, m: Message): boolean =>
  m.sessionText?.is === "turn-end" && thread.bot !== undefined && m.sender === thread.bot;

/**
 * What `m` says of the work it marks as ended, or undefined when it is no such mark; whose it is,
 * the caller checks (`isTurnEnd`).
 */
export const workDone = (m: Message) =>
  m.sessionText?.is === "turn-end" ? m.sessionText.done : undefined;

/** Whether `m` is a scheduled run's line of the session's bot: one line of its own, which is no reply. */
export const isRunLine = (thread: Thread, m: Message): boolean =>
  m.sessionText?.is === "run" && thread.bot !== undefined && m.sender === thread.bot;

/**
 * Whether `m` is the card of a message the owner sent anyway, once the bot took that answer (#575): the thread draws it no more and counts
 * it as no reply. A reply that cannot be read leaves the card.
 */
export function sentAnyway(thread: Thread, m: Message): boolean {
  if (m.body.is !== "request" || m.body.type !== "hold") return false;
  const reply = thread.replied.get(m.key);
  if (thread.requests.get(m.key)?.is !== "answered" || !reply?.taken) return false;
  const answer = parseObject(reply.json)?.answer as { send?: unknown } | null | undefined;
  return answer?.send === true;
}

/** Why the bot did not take this device's last reply to `request`, while the request still waits; none otherwise. */
export function reasonOf(thread: Thread, request: Ref, device: Hex): string | undefined {
  const key = refKey(request);
  const reason = thread.reasons.get(key);
  return thread.requests.get(key)?.is === "open" && reason?.reply.device === device
    ? reason.text
    : undefined;
}

/** The body of the owner's reply each request ended on: the one sent while it waits, then the one the bot took. */
export const answersOf = (thread: Thread): ReadonlyMap<string, string> =>
  new Map([...thread.replied].map(([request, answer]) => [request, answer.json]));

/** Whether the prompt was settled as a word or as never run: a message with the bot's lines under it, no session. */
export const isWord = (thread: Thread): boolean =>
  thread.settlement === "no-session" || thread.settlement === "not-run";

/** Whether the sessions board lists it: a prompt to a bot that was not settled as a word or as never run. */
export const isSession = (thread: Thread): boolean => thread.bot !== undefined && !isWord(thread);

/** Whether a summary that opens the thread stands under its opening message of kind `kind`: any prompt to a bot that is no word. */
export const showsSummary = (thread: Thread, kind: number): boolean =>
  !isWord(thread) && (kind === KIND_PROMPT || thread.items.length > 0);

/** Why a removal stopped or refused the prompt `key`, in the owner's words: none unless the bot's cut or not-read of it says its sender was removed. */
export function whyStopped(thread: Thread, key: string): string | undefined {
  if (thread.whys.get(key) !== "removed") return undefined;
  const status = thread.prompts.get(key);
  if (status === "cut") return "Stopped: the device that started it was removed.";
  if (status === "not-read") return "Not run: the device that sent it was removed.";
  return undefined;
}

/** What stands over the summary of a prompt with no sign of its bot yet: that the bot started it, or that a run cut it, and why when a removal did. */
export function unsettledNote(thread: Thread, prompt: Ref): string | undefined {
  if (thread.settlement !== undefined) return undefined;
  const status = thread.prompts.get(refKey(prompt));
  if (status === "cut") return whyStopped(thread, refKey(prompt)) ?? "Interrupted";
  return status === "running" ? "Started" : undefined;
}
