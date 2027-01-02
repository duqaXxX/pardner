/**
 * A thread of a channel (app data design, 6): the messages the opening message's thread holds, folded in the
 * relay's order into items, the status of every prompt and request, and what the session says of itself. The thread is a value: a fold copies what
 * it writes once, so a thread, an item or a map no message touched keeps its object, and a memoised row does not render again (plan 4). Who counts
 * decides what is shown (invariant 1): only the session's bot starts, cuts, answers and asks here, and a reply counts only from a device whose
 * prompt the bot started or one of the person's own.
 */

import { isInfo, isMessage, threadBot } from "../../../../src/protocol/items.ts";
import type { WorkState } from "../../../../src/protocol/words.ts";
import type { WorkGit } from "../../../../src/protocol/work-git.ts";
import { type Hex, parseObject, type Ref, refKey } from "./ids.ts";
import {
  changedLine,
  type FileInfo,
  type FileStep,
  isClosed,
  isRowless,
  type LineFields,
  leavesHint,
  type Message,
  refOf,
} from "./message.ts";
import { type ThreadSettings, threadSettings } from "./session-settings.ts";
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

/** A decision a device the person no longer has wrote before any other of its request: the bot took it only if it read it in time. */
export interface RemovedAnswer {
  readonly reply: Ref;
  readonly json: string;
  readonly sender: Hex;
  /** Another device's decision followed it: which of them the bot took is not known. */
  readonly doubt?: true;
}

/** A reply of the owner's, by what it answers and the bot it went to. */
export interface ReplyRecord {
  readonly request: Ref;
  readonly to?: Hex;
  /** The reply's body: what the request's card says was answered once the bot takes it. */
  readonly json: string;
}

/** A turn of the session's bot (messages design 5), named by its start. */
export interface Turn {
  /** The prompt its start names; none for a turn no prompt opened, or whose start is not held. */
  readonly prompt?: Ref;
  /** It has a closing message or a piece: one reply of the thread. */
  readonly replied?: true;
  /** What ended it, the first that did: its closing message, which takes the place of its pieces, or an end with no text. */
  readonly ended?: "closing" | "ended";
  /** The position of its start: everything the turn writes stands after it. */
  readonly from?: number;
}

/** Why a bot's `not-run` or end says a prompt will run no further, where the app says it. */
type Stopped = Extract<Message["body"], { is: "not-run" }>["why"];

/** What the first sign of the prompt's bot says the opening prompt was (a prompt's start and a cut are no sign). */
export type Settlement = "session" | "no-session" | "not-run";

/** A session's state, as the sessions board shows it. */
export type SessionState = "idle" | "running" | "waiting";

/** A bot's reply in segments: one for each text of a turn, a text that steps cut in two having one on each side. */
export interface AnswerGroup {
  readonly item: "answer";
  /** The turn's start: what every segment of one reply has. */
  readonly ref: Ref;
  /** Which text of the turn it holds. */
  readonly at: number;
  /** The position of its first piece, or of the closing message when no piece came. */
  readonly position: number;
  /** The time of that same message: the day the reply begins on. */
  readonly time: number;
  readonly markdown: string;
  /** Nothing more is written in it: the turn has ended. */
  readonly done: boolean;
  /** The prompt it answers, when a prompt opened the turn. */
  readonly prompt?: Ref;
  /** An earlier segment of the same reply stands above it: no header of its own. */
  readonly continues: boolean;
  /** The closing message held less than the turn wrote, over its size: said under the reply's last segment. */
  readonly cut?: true;
}

/** A line of a turn: a call or a task, with what its newest message says. */
export interface WorkLine {
  readonly item: "line";
  readonly ref: Ref;
  readonly position: number;
  readonly time: number;
  /** The turn it is of, by its start's key, and the texts of the turn before it. */
  readonly turn?: string;
  readonly at: number;
  /** The prompt that opened its turn. */
  readonly prompt?: Ref;
  readonly fields: LineFields;
  /** A change ended it: nothing more is open in it, whatever its status says. */
  readonly closed?: true;
  /** The time of the edit that closed the line: the bot's build time, which the file window compares a file's change with. */
  readonly ended?: number;
  /** Drawn from the copy alone, which keeps no change of it: its status is the one it started with. */
  readonly alone?: true;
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
  /** The person's own apps the log names as removed: their decisions are read still, whatever the thread knows of them. */
  readonly goneApps: ReadonlySet<Hex>;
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
  /**
   * Why a prompt was cut or not run, where the app says it: the bot's message says the prompt's sender was removed or that only a newer
   * bot reads it, or the bot the prompt went to is one of the person's that was removed. Read only with a status of `cut` or `not-read`.
   */
  readonly whys: ReadonlyMap<string, "removed" | "newer-bot" | "bot-removed">;
  /** The prompts addressed to another bot than the session's, by their key, with that bot: it alone says they did not run; its start of one is not read. */
  readonly addressees: ReadonlyMap<string, Hex>;
  /** When the bot started each prompt it did, by the time of its start (the bot's clock). A cut or an answer keeps it. */
  readonly started: ReadonlyMap<string, number>;
  /** The bot's turns read, by their start's key. */
  readonly turns: ReadonlyMap<string, Turn>;
  /** The messages of people after the first, by their key: each counts as one, as a turn that replied does. */
  readonly persons: ReadonlySet<string>;
  readonly requests: ReadonlyMap<string, RequestStatus>;
  /** The opening prompt's, set by the first sign of its bot in position order and never changed. */
  readonly settlement?: Settlement;
  /** By request: the owner's reply that stands for it, and whether the bot took it. */
  readonly replied: ReadonlyMap<string, OwnerAnswer>;
  /** By request: a removed device's decision, which leaves it open and counts once the bot says it was answered. */
  readonly removedReplies: ReadonlyMap<string, RemovedAnswer>;
  /** The time of the newest message of the session's bot, or of its last change of a step as the copy has it: the sessions board's order. */
  readonly lastReply?: number;
  /**
   * The bot's time of the newest of the session's words the thread shows: a turn's closing message, or a `say` text, which is how what is
   * written after a turn speaks (the bot's own answers to `/status`, `/help` and a resume are written so too). Checks that ended no
   * later than this are not notified (`checks.ts`).
   */
  readonly answeredAt?: number;
  /** The session's title, from the bot's `title` slot. */
  readonly sessionTitle?: string;
  /** The session's line: from the bot's `work` slot when one reads, else from the newest work's end of its bot that has one. */
  readonly session?: string;
  /** What the session runs with: from the newest of the bot's `settings` slot and its answers to a control. */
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
  /** The `usage` of the bot's `work` slot when one reads, else the newest `usage` among this thread's works' ends that carries a cost: the thread's line. */
  readonly costUsage?: SessionUsage;
  /** The bot's guess at the owner's next prompt, while nothing has come after it. */
  readonly hint?: string;
  /** The files of the images each line's call returned, by the line. */
  readonly images: ReadonlyMap<string, readonly FileInfo[]>;
  /** The devices whose prompts the bot started here: its owner's, the only ones whose reply it takes. */
  readonly owners: ReadonlySet<Hex>;
  /** The index in `items` of each segment of a reply, by its turn's start. */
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
  turns: noMap(),
  persons: NO_SET as ReadonlySet<string>,
  requests: noMap(),
  replied: noMap(),
  removedReplies: noMap(),
  addressees: noMap(),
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
  | "turns"
  | "requests"
  | "replied"
  | "removedReplies"
  | "addressees"
  | "images"
  | "segments"
  | "lineIndex";
type Mutable<M> = M extends ReadonlyMap<infer K, infer V> ? Map<K, V> : never;

/** Whether a reply of `sender` is the owner's: a device whose prompt the bot started here, or one of the person's own. */
export const trusts = (thread: Thread, sender: Hex, ctx: FoldContext): boolean =>
  thread.owners.has(sender) || ctx.own.has(sender);

/** Whether the edit `m` can withdraw or rewrite `text`: a text of the edit's own sender. */
export const isOwnText = (text: Message, m: Message): boolean =>
  text.body.is === "text" && text.sender === m.sender;

/** What the items of a turn hold of it: a segment its start, a line its turn's key, a request the start it names. */
const turnOf = (item: Item): { turn: string; at: number } | undefined => {
  if (item.item === "answer") return { turn: refKey(item.ref), at: item.at };
  if (item.item === "line")
    return item.turn === undefined ? undefined : { turn: item.turn, at: item.at };
  return item.body.is === "request" && item.re
    ? { turn: refKey(item.re), at: item.body.at }
    : undefined;
};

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

  /** Adds `value` to a set of the thread unless it holds it. */
  #add(name: "owners" | "persons", value: string): void {
    if (this.#w[name].has(value)) return;
    if (!this.#copied.has(name)) {
      this.#w[name] = new Set(this.#w[name]);
      this.#copied.add(name);
      this.#changed = true;
    }
    (this.#w[name] as Set<string>).add(value);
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

  /**
   * Whether the session's bot can take the decision `m` (messages design 5): `yes` from a device the owner has now; `removed` from one
   * of theirs that a bot of the person's no longer takes, unless it read the decision before the removal; nothing from anyone else.
   */
  decides(m: Message, ctx: FoldContext): "yes" | "removed" | undefined {
    const bot = this.#w.bot;
    if (bot === undefined || m.to !== bot) return undefined;
    const mine = ctx.ownBots.has(bot);
    // A removed app may have written no prompt in this thread, only an answer to one of its cards.
    if (mine && ctx.goneApps.has(m.sender)) return "removed";
    if (!this.trusts(m.sender, ctx)) return undefined;
    return mine && !ctx.own.has(m.sender) ? "removed" : "yes";
  }

  /** The opening message of the thread, which the channel places before it reads it. */
  setRoot(root: Message, ctx: FoldContext): void {
    const bot = threadBot(root);
    this.#set("root", root);
    this.#set("bot", bot);
    // A removal reads every channel again, so this is the one place it is set.
    this.#set("gone", (bot !== undefined && ctx.goneBots.has(bot)) || undefined);
    // From the copy no change of a step is folded: the opening message says when the last one was.
    if (root.stepped !== undefined) this.#newest("lastReply", root.stepped);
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

  /** The bot rewrote `text`, which this thread opens with or holds: the new text takes its place, and that is no reply. */
  rewrite(text: Message): void {
    if (this.#w.root?.key === text.key) this.#set("root", text);
    const i = this.#w.items.findIndex((item) => item.item === "message" && item.key === text.key);
    if (i >= 0) this.#items()[i] = text;
  }

  /**
   * One message of the thread. What makes a turn (its start, pieces, lines, requests and ends) counts only from the session's bot; a
   * decision only from a device whose prompt the bot started or one of the person's own.
   */
  take(m: Message, ctx: FoldContext): void {
    const fromBot = this.#w.bot !== undefined && m.sender === this.#w.bot;
    const before = this.#w.items.length;
    this.#fold(m, ctx, fromBot);
    // Any later item of the thread lets the hint go, but a work's end of the bot (the guess may land before it).
    if (this.#w.items.length > before && !(fromBot && leavesHint(m))) this.#set("hint", undefined);
  }

  #fold(m: Message, ctx: FoldContext, fromBot: boolean): void {
    const { body } = m;
    // What a person wrote after the first message counts, read or not: its header says it is a message and whose.
    if (
      (m.row === "prompt" || m.row === "text") &&
      m.thread !== undefined &&
      !ctx.ownBots.has(m.sender) &&
      !fromBot
    )
      this.#add("persons", m.key);
    // A piece of a turn makes it a reply, read or not (messages design 5).
    if (m.row === "piece" && fromBot && m.re) this.#turn(refKey(m.re), { replied: true });
    // The first sign decides what the opening prompt was (a turn's start is no sign).
    if (fromBot && this.#w.settlement === undefined) this.#settle(m);
    // The bot takes back a text of its own (the restart's notice): its row leaves the thread, and that is no reply.
    if (fromBot && body.is === "change" && body.withdrawn) {
      const i = this.#withdrawnText(m);
      if (i >= 0) {
        this.#replaceFrom(i, this.#w.items.slice(i + 1));
        return;
      }
    }
    const re = m.re && refKey(m.re);
    // A prompt is one by its header, opened or not: its start names it, and so does what ends it.
    if (m.row === "prompt") this.#prompt(m, ctx);
    // What ends does so from its header alone, whatever its content says, the first end counting (messages design 6). It counts from
    // the bot a prompt is addressed to, and for all the rest from the session's.
    const writer = re === undefined ? undefined : (this.#w.addressees.get(re) ?? this.#w.bot);
    const ended = m.closes && re !== undefined && m.sender === writer && this.#close(m, re);
    if (m.row === "started" && fromBot) this.#start(m);
    switch (body.is) {
      case "prompt":
        if (m.thread !== undefined) this.#items().push(m);
        break;
      case "started":
      case "not-run":
        if (!fromBot) return;
        break;
      case "piece": {
        if (!fromBot || !m.re || m.re.device !== m.sender) return;
        this.#piece(m, m.re, body.at, body.markdown);
        break;
      }
      case "closing": {
        if (!ended || !m.re) return;
        this.#closing(m, m.re, body.texts, body.cut === true);
        if (!m.noSession && body.texts.some((text) => text !== ""))
          this.#newest("answeredAt", m.time);
        break;
      }
      case "ended":
      case "outcome":
        if (!ended) return;
        break;
      case "request":
        if (!fromBot) return;
        this.#put("requests", m.key, OPEN);
        this.#items().push(m);
        break;
      case "decision": {
        // The owner's reply is no row of the thread: the request's card carries its state.
        const takes = this.decides(m, ctx);
        const status = re === undefined ? undefined : this.#w.requests.get(re)?.is;
        if (re === undefined || !takes || (status !== "open" && status !== "replied")) break;
        const answer = { reply: refOf(m), json: body.json };
        const removed = this.#w.removedReplies.get(re);
        if (removed && removed.sender !== m.sender && !removed.doubt)
          this.#put("removedReplies", re, { ...removed, doubt: true });
        // The first one that counts stands on the card while it goes to the bot; a removed device's leaves the request open.
        if (status !== "open") break;
        if (takes === "yes") {
          this.#put("requests", re, REPLIED);
          this.#map("replied").set(re, { ...answer, taken: false });
        } else if (!removed) this.#put("removedReplies", re, { ...answer, sender: m.sender });
        break;
      }
      case "line": {
        if (!fromBot) return;
        const prompt = re === undefined ? undefined : this.#w.turns.get(re)?.prompt;
        this.#map("lineIndex").set(m.key, this.#w.items.length);
        this.#items().push({
          item: "line",
          ref: refOf(m),
          position: m.position,
          time: m.time,
          at: body.at,
          ...(re !== undefined && { turn: re }),
          ...(prompt && { prompt }),
          fields: body.fields,
          ...(isClosed(body.fields.status) && { ended: m.time }),
          ...(m.alone && { alone: true }),
        });
        break;
      }
      case "line-change": {
        if (!fromBot) return;
        // One that ends its line is read with its header (`#close`); this one leaves the line going.
        if (m.closes) {
          if (!ended) return;
          break;
        }
        // A line the app does not hold (its text did not open here) changes nothing.
        const i = re === undefined ? undefined : this.#w.lineIndex.get(re);
        const line = i === undefined ? undefined : this.#w.items[i];
        if (i === undefined || line?.item !== "line") return;
        this.#items()[i] = this.#changedBy(line, m);
        break;
      }
      case "image":
        // No item, no later message, no reply: an image comes under its line whenever it lands, and a line this thread lacks is drawn by none.
        if (fromBot && m.files.length > 0) this.#map("images").set(m.sender + body.line, m.files);
        return;
      case "run":
        if (!fromBot) return;
        this.#items().push(m);
        break;
      case "work-done": {
        if (!fromBot) return;
        // The mark that a whole work ended is no message of the thread: no row, no reply, no time.
        if (workDone(m)) return;
        this.#workDone(m, body);
        break;
      }
      case "text":
        if (m.thread === undefined) {
          // With no thread, a line of the bot that names the opening prompt, or its turn, is of its thread, never a message of the
          // channel (messages design 8).
          if (!fromBot || !(sameRef(m.re, this.#opening()) || this.#ofOpening(m.re))) break;
          if (this.#w.settlement === undefined) this.#set("settlement", "no-session");
        }
        this.#items().push(m);
        if (fromBot) this.#said(m);
        break;
      case "file":
        if (m.thread !== undefined) this.#items().push(m);
        break;
      case "unreadable": {
        if (isRowless(m)) break;
        if (m.row === "closing" && fromBot && m.re && !ended) return;
        // A message that ends a turn takes the place of its pieces, read or not, one of a later version included.
        if (ended && m.re && isMessage(m) && this.#w.turns.has(refKey(m.re)))
          this.#closing(m, m.re, [], false);
        else if (m.row === "piece" && fromBot && re !== undefined) {
          if (this.#w.turns.get(re)?.ended === "closing") return;
        }
        this.#items().push(m);
        break;
      }
      default:
        return;
    }
    // An information item of a later version says nothing beyond what it ends (messages design 11).
    if (fromBot && !(m.row === undefined && isInfo(m))) this.#newest("lastReply", m.time);
  }

  /** The prompt `m`, sent until its bot says of it; one to a removed bot is ended for every reader (messages design 6). */
  #prompt(m: Message, ctx: FoldContext): void {
    const gone = m.to !== undefined && ctx.goneBots.has(m.to);
    this.#put("prompts", m.key, gone ? "cut" : "sent");
    if (gone) this.#put("whys", m.key, "bot-removed");
    if (m.to !== undefined && m.to !== this.#w.bot) this.#put("addressees", m.key, m.to);
  }

  #opening(): Ref | undefined {
    return this.#w.root && refOf(this.#w.root);
  }

  /** Whether `re` names a turn of the opening prompt, by its start. */
  #ofOpening(re: Ref | undefined): boolean {
    return re !== undefined && sameRef(this.#w.turns.get(refKey(re))?.prompt, this.#opening());
  }

  /** What `m`, the first item of the session's bot that says it, says the opening prompt was. */
  #settle(m: Message): void {
    const { body } = m;
    const ofRoot = this.#ofOpening(m.re);
    const worked = ["request", "piece", "line", "run", "file"].includes(body.is);
    if (worked) this.#set("settlement", "session");
    // A `tell` is the bot answering a Stop or a reply typed in the thread: it can precede a word's own answer. A text under the
    // opening prompt's turn may be a word's answer: the turn's closing message says whether a session ran.
    else if (body.is === "text" && m.thread !== undefined && body.say !== "tell" && !ofRoot)
      this.#set("settlement", "session");
    // A turn that ended with no words says nothing of what its prompt was when it was cut: the note over its summary stands.
    else if ((body.is === "closing" || (body.is === "ended" && body.ended === undefined)) && ofRoot)
      this.#set("settlement", m.noSession ? "no-session" : "session");
    else if (body.is === "not-run" && sameRef(m.re, this.#opening()))
      this.#set("settlement", "not-run");
  }

  /** The bot's start `m`: of a prompt of the thread, or of a turn no prompt opened, which names none. */
  #start(m: Message): void {
    if (m.re === undefined) {
      this.#turn(m.key, { from: m.position });
      return;
    }
    const re = refKey(m.re);
    if (!this.#w.prompts.has(re) || this.#w.addressees.has(re)) return;
    this.#turn(m.key, { prompt: m.re, from: m.position });
    // A second start of one prompt is the same turn gone on: the first one's time stands.
    if (this.#w.prompts.get(re) === "sent") {
      this.#put("prompts", re, "running");
      this.#put("started", re, m.time);
    }
    this.#add("owners", m.re.device);
  }

  /** Ends what `m`, an item of the bot with `closes`, names by `re`: false when it names nothing that stands open. */
  #close(m: Message, re: string): boolean {
    const { body } = m;
    if (this.#w.requests.has(re)) {
      // The first end counts: a request that has one keeps it. An end that does not say how reads as withdrawn.
      const status = this.#w.requests.get(re)?.is;
      if (status !== "open" && status !== "replied") return false;
      const outcome = body.is === "outcome" ? body : undefined;
      if (outcome?.markdown !== undefined)
        this.#put("requests", re, { is: "rewritten", markdown: outcome.markdown });
      else this.#put("requests", re, outcome?.answered ? ANSWERED : WITHDRAWN);
      if (!outcome?.answered) return true;
      // A removed device's decision read before any that counts is what was answered, unless another device's followed it.
      const removed = this.#w.removedReplies.get(re);
      const held = this.#w.replied.get(re);
      if (removed?.doubt) this.#drop("replied", re);
      else if (removed) {
        const { reply, json } = removed;
        this.#map("replied").set(re, { reply, json, taken: true });
      } else if (held) this.#map("replied").set(re, { ...held, taken: true });
      return true;
    }
    const at = this.#w.lineIndex.get(re);
    if (at !== undefined) {
      const line = this.#w.items[at];
      if (line?.item !== "line" || line.closed) return false;
      const changed = body.is === "line-change" ? this.#changedBy(line, m) : line;
      this.#items()[at] = { ...changed, closed: true, ended: line.ended ?? m.time };
      return true;
    }
    if (m.row === "not-run" || this.#w.prompts.has(re)) {
      // A `not-run` says it was not run; another end, of a later version, only that nothing more comes.
      const why = body.is === "not-run" ? body.why : undefined;
      if (this.#w.prompts.has(re))
        this.#stopped(re, m.row === "not-run" ? "not-read" : "answered", why);
      return true;
    }
    if (m.row !== "closing" && m.row !== "ended" && !this.#w.turns.has(re)) return false;
    // A message takes the place of the turn's pieces; any other end leaves them.
    const by = isMessage(m) ? "closing" : "ended";
    const how = body.is === "closing" || body.is === "ended" ? body.ended : undefined;
    if (!this.#end(re, by, how)) return false;
    if (by === "ended") this.#done(re);
    return true;
  }

  /** `line` with what the change `m` says of it. */
  #changedBy(line: WorkLine, m: Message): WorkLine {
    if (m.body.is !== "line-change") return line;
    const fields = changedLine(line.fields, m.body.change);
    // The line's end is the change that closed it: a later change of a closed line does not move it.
    const ended = isClosed(fields.status) && !isClosed(line.fields.status) ? m.time : line.ended;
    return { ...line, fields, ...(ended !== undefined && { ended }) };
  }

  /** The turn whose start is `key`, with what `change` adds to it. */
  #turn(key: string, change: Turn): void {
    const held = this.#w.turns.get(key);
    const same =
      held && (Object.keys(change) as (keyof Turn)[]).every((k) => held[k] === change[k]);
    if (!same) this.#map("turns").set(key, { ...held, ...change });
  }

  /** The prompt `key` will run no further: cut, never run, or ended with no word this version reads. */
  #stopped(key: string, status: "cut" | "not-read" | "answered", why: Stopped): void {
    const held = this.#w.prompts.get(key);
    // What the turn says of itself stands over what the removal of its bot made of the prompt.
    const gone = this.#w.whys.get(key) === "bot-removed";
    if (held !== "sent" && held !== "running" && !(gone && held === "cut")) return;
    this.#put("prompts", key, status);
    if (why) this.#put("whys", key, why);
    else this.#drop("whys", key);
  }

  /**
   * The end of the turn `key`, and of its prompt: false when an earlier item ended it, the first one counting (messages design 6).
   * A turn that ended by itself answered its prompt; with any other end the prompt was cut.
   */
  #end(key: string, by: "closing" | "ended", how: string | undefined): boolean {
    const turn = this.#w.turns.get(key);
    if (turn?.ended) return false;
    this.#turn(key, { ended: by, ...(by === "closing" && { replied: true as const }) });
    if (!turn?.prompt) return true;
    const prompt = refKey(turn.prompt);
    if (how !== undefined) this.#stopped(prompt, "cut", how === "removed" ? "removed" : undefined);
    else if (this.#w.prompts.has(prompt)) this.#put("prompts", prompt, "answered");
    return true;
  }

  /** A piece of the text `at` of the turn `turn`: it joins the segment before it, or opens one. */
  #piece(m: Message, turn: Ref, at: number, markdown: string): void {
    const key = refKey(turn);
    const held = this.#w.turns.get(key);
    // The closing message holds every text: nobody reads a piece of a turn it closed.
    if (held?.ended === "closing") return;
    const items = this.#items();
    const last = items.at(-1);
    if (last?.item === "answer" && sameRef(last.ref, turn) && last.at === at) {
      items[items.length - 1] = { ...last, markdown: last.markdown + markdown };
      return;
    }
    const segments = this.#w.segments.get(key) ?? [];
    this.#map("segments").set(key, [...segments, items.length]);
    items.push({
      item: "answer",
      ref: turn,
      at,
      position: m.position,
      time: m.time,
      markdown,
      done: held?.ended !== undefined,
      continues: segments.length > 0,
      ...(held?.prompt && { prompt: held.prompt }),
    });
  }

  /** Nothing more is written in the segments of the turn `key`, whose text stays. */
  #done(key: string): void {
    for (const i of this.#w.segments.get(key) ?? []) {
      const a = this.#w.items[i];
      if (a?.item === "answer" && !a.done) this.#items()[i] = { ...a, done: true };
    }
  }

  /**
   * The closing message `m` of the turn `turn` takes the place of its pieces: each text stands where its pieces stood, and one with
   * none before the first step written after it. Pieces that add up to their text stay as they are; the two are compared by canonical
   * equivalence. Only what stands after the turn's start is gone over, so that a thread's read takes one pass of each turn.
   */
  #closing(m: Message, turn: Ref, texts: readonly string[], cut: boolean): void {
    const key = refKey(turn);
    const { prompt, from } = this.#w.turns.get(key) ?? {};
    let start = from === undefined ? 0 : this.#w.items.length;
    while (start > 0 && (this.#w.items[start - 1] as Item).position > (from as number)) start--;
    const tail = this.#w.items
      .slice(start)
      .filter(
        (item) =>
          !(item.item === "message" && item.row === "piece" && item.re && refKey(item.re) === key),
      );
    // A text with no piece has the closing message's place, and the time of what it stands before, so that its day's word stands.
    const segment = (
      at: number,
      markdown: string,
      held?: Item,
      time = held?.time,
    ): AnswerGroup => ({
      item: "answer",
      ref: turn,
      at,
      position: held?.position ?? m.position,
      time: time ?? m.time,
      markdown,
      done: true,
      continues: false,
      ...(prompt && { prompt }),
    });
    const segmentsAt = new Map<number, AnswerGroup[]>();
    for (const item of tail)
      if (item.item === "answer" && refKey(item.ref) === key)
        segmentsAt.set(item.at, [...(segmentsAt.get(item.at) ?? []), item]);
    // What stands in the place of each segment: itself, the whole text for the first of one that does not add up, or nothing.
    const places = new Map<Item, AnswerGroup | undefined>();
    for (const [at, held] of segmentsAt) {
      const text = texts[at];
      const joined = held.map((each) => each.markdown).join("");
      // An empty text keeps what its pieces showed; a text the message does not hold (one over its size) leaves.
      const same =
        text !== undefined && (text === "" || text.normalize("NFC") === joined.normalize("NFC"));
      held.forEach((each, i) => {
        places.set(
          each,
          same
            ? segment(at, each.markdown, each)
            : text !== undefined && i === 0
              ? segment(at, text, each)
              : undefined,
        );
      });
    }
    const out = tail.flatMap((item) => (places.has(item) ? (places.get(item) ?? []) : [item]));
    texts.forEach((text, at) => {
      if (text === "" || segmentsAt.has(at)) return;
      const next = out.findIndex((item) => {
        const of = turnOf(item);
        return of?.turn === key && of.at > at;
      });
      const place = next >= 0 ? next : this.#lastPlace(out, key);
      out.splice(place, 0, segment(at, text, undefined, out[next]?.time));
    });
    // A reply's later segments have no header of their own.
    let seen = false;
    let last: number | undefined;
    for (const [i, item] of out.entries()) {
      if (item.item !== "answer" || refKey(item.ref) !== key) continue;
      if (item.continues !== seen) out[i] = { ...item, continues: seen };
      seen = true;
      last = i;
    }
    if (cut && last !== undefined) out[last] = { ...(out[last] as AnswerGroup), cut: true };
    this.#replaceFrom(start, out);
  }

  /** Puts `tail` in place of the items from `start`, and reads again where its segments and lines stand. */
  #replaceFrom(start: number, tail: readonly Item[]): void {
    const items = this.#items();
    const segments = this.#map("segments");
    const lines = this.#map("lineIndex");
    for (const item of items.slice(start))
      if (item.item === "answer") {
        const key = refKey(item.ref);
        const before = segments.get(key)?.filter((i) => i < start) ?? [];
        if (before.length > 0) segments.set(key, before);
        else segments.delete(key);
      } else if (item.item === "line") lines.delete(refKey(item.ref));
    items.length = start;
    for (const item of tail) {
      if (item.item === "answer") {
        const key = refKey(item.ref);
        segments.set(key, [...(segments.get(key) ?? []), items.length]);
      } else if (item.item === "line") lines.set(refKey(item.ref), items.length);
      items.push(item);
    }
  }

  /**
   * Where a last text of the turn `key` with no piece goes: after the turn's items, and with none at the end, before the line of the
   * work's end written since its prompt started.
   */
  #lastPlace(items: readonly Item[], key: string): number {
    const last = items.findLastIndex((item) => turnOf(item)?.turn === key);
    if (last >= 0) return last + 1;
    const prompt = this.#w.turns.get(key)?.prompt;
    const since = prompt && this.#w.started.get(refKey(prompt));
    let place = items.length;
    while (since !== undefined && place > 0) {
      const item = items[place - 1];
      if (item?.item !== "message" || !isTurnEnd(this.#w, item) || item.time < since) break;
      place--;
    }
    return place;
  }

  /** A work's end of the session's bot: its length is a line under the reply, and its session's line and cost the thread's. */
  #workDone(m: Message, done: Extract<Message["body"], { is: "work-done" }>): void {
    if (done.duration !== undefined) this.#items().push(m);
    // The work slot holds the line and the cost whole; with either slot, the slots alone say whether the settings are behind.
    if (this.#w.fieldPlaces?.work !== undefined) return;
    if (done.session !== undefined) {
      this.#set("session", done.session);
      if (this.#w.settings && this.#w.fieldPlaces?.settings === undefined)
        this.#set("settingsBehind", true);
    }
    if (
      done.usage?.cost !== undefined &&
      done.usage.at > (this.#w.costUsage?.at ?? Number.NEGATIVE_INFINITY)
    )
      this.#set("costUsage", done.usage);
  }

  /** What a control's answer of the thread's bot says the session runs with, which is a settings slot's word as of its place (messages design 4). */
  takeSettings(m: Message): void {
    const places = this.#w.fieldPlaces;
    if (m.sender !== this.#w.bot || !m.settings) return;
    if ((places?.settings ?? Number.NEGATIVE_INFINITY) > m.position) return;
    this.#set("settings", m.settings);
    if ((places?.work ?? Number.NEGATIVE_INFINITY) < m.position)
      this.#set("settingsBehind", undefined);
  }

  /**
   * A field message of the thread (thread fields design 7), in position order: the newest that reads, of the thread's bot for its slots and of
   * an app device for the note and the state. One that does not read changes nothing but the note's `noteUnreadable`. The state is the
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
      case "next":
        // A guess made before a prompt already in the thread is stale: the newest item before it, the bot's own lines aside, is not the person's.
        this.#set("hint", this.#lastItemIsPrompt() ? undefined : value.next);
        return;
      case "title":
        this.#set("sessionTitle", value.title === "" ? undefined : value.title);
        break;
      case "settings":
        this.#set("settings", threadSettings(value.settings));
        break;
      case "work": {
        this.#set("git", value.git);
        // -0 reads as 0, as a work's end's cost does: never `$-0.00`.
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

/** Whether a message that does not read is of a form only a newer Pardner reads. */
export const needsNewer = ({ body }: Message): boolean =>
  body.is === "unreadable" && body.newer === true;

/** The thread's entries: its items, the messages that do not open grouped when they come one after another, those that need a newer Pardner apart. */
export function entries(thread: Thread): readonly Entry[] {
  const out: Entry[] = [];
  for (const item of thread.items) {
    const last = out.at(-1);
    if (item.item !== "message" || item.body.is !== "unreadable") out.push({ is: "item", item });
    else if (last?.is === "unreadable" && needsNewer(last.first) === needsNewer(item))
      out[out.length - 1] = { ...last, count: last.count + 1 };
    else out.push({ is: "unreadable", count: 1, first: item });
  }
  return out;
}

/** The whole text of the reply `segment` belongs to: its segments joined, which is the turn's text once it ended. */
export const textOf = (thread: Thread, segment: AnswerGroup): string =>
  (thread.segments.get(refKey(segment.ref)) ?? [])
    .map((i) => thread.items[i])
    .flatMap((item) => (item?.item === "answer" ? [item.markdown] : []))
    .join("");

/** The prompt of this thread that `re` names, itself or through the start of the turn it opened; none for any other. */
export const promptNamed = (thread: Thread, re: Ref | undefined): Ref | undefined => {
  if (!re) return undefined;
  const key = refKey(re);
  return thread.prompts.has(key) ? re : thread.turns.get(key)?.prompt;
};

/** The prompt a reply answers, or none for a turn no prompt opened. */
export const promptOf = (thread: Thread, answer: AnswerGroup): Ref | undefined =>
  answer.prompt ?? promptNamed(thread, answer.ref);

/**
 * How `line` stands: open until a change ends it, whatever its turn did (messages design 6). A removed bot ends none, and a step drawn
 * from the copy alone says no state.
 */
export function lineState(thread: Thread, line: WorkLine): LineState {
  const { status, startedAt } = line.fields;
  if (line.alone || line.closed || (status !== "pending" && status !== "in_progress"))
    return { is: "written" };
  if (thread.gone) return { is: "interrupted" };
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
  // A removed bot takes no answer.
  if (!thread.gone && [...thread.requests.values()].some((r) => r.is === "open")) return "waiting";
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
 * Whether the bot has not read the prompt: it is sent, and no start or not-run names it. The bot writes a start for every
 * prompt it reads, words and commands included, and a thread on the screens is whole.
 */
export function awaitsBot(thread: Thread, prompt: Ref): boolean {
  return thread.prompts.get(refKey(prompt)) === "sent";
}

/** Whether `m` is a work's end of the session's bot: the line under a reply, which is no reply itself. */
export const isTurnEnd = (thread: Thread, m: Message): boolean =>
  m.body.is === "work-done" && thread.bot !== undefined && m.sender === thread.bot;

/**
 * What `m` says of the work it marks as ended, or undefined when it is no such mark, which has neither a length in words nor a
 * session's line; whose it is, the caller checks (`isTurnEnd`).
 */
export const workDone = (m: Message): { readonly durationMs?: number } | undefined => {
  const { body } = m;
  if (body.is !== "work-done" || body.duration !== undefined || body.session !== undefined)
    return undefined;
  return body.durationMs === undefined ? {} : { durationMs: body.durationMs };
};

/** Whether `m` is a scheduled run's line of the session's bot: one line of its own, which is no reply. */
export const isRunLine = (thread: Thread, m: Message): boolean =>
  m.body.is === "run" && thread.bot !== undefined && m.sender === thread.bot;

/**
 * Whether `m` is the card of a message the owner sent anyway, once the bot took that answer (#575): the thread draws it no more. A reply
 * that cannot be read leaves the card.
 */
export function sentAnyway(thread: Thread, m: Message): boolean {
  if (m.body.is !== "request" || m.body.type !== "hold") return false;
  const reply = thread.replied.get(m.key);
  if (thread.requests.get(m.key)?.is !== "answered" || !reply?.taken) return false;
  const answer = parseObject(reply.json)?.answer as { send?: unknown } | null | undefined;
  return answer?.send === true;
}

/** The body of the owner's reply each request ended on: the one sent while it waits, then the one the bot took. */
export const answersOf = (thread: Thread): ReadonlyMap<string, string> =>
  new Map([...thread.replied].map(([request, answer]) => [request, answer.json]));

/** Whether the prompt was settled as a word or as never run: a message with the bot's lines under it, no session. */
export const isWord = (thread: Thread): boolean =>
  thread.settlement === "no-session" || thread.settlement === "not-run";

/** Whether the sessions board lists it: a prompt to a bot that was not settled as a word or as never run. */
export const isSession = (thread: Thread): boolean => thread.bot !== undefined && !isWord(thread);

/** Whether a summary that opens the thread stands under its opening message `root`: any prompt to a bot that is no word. */
export const showsSummary = (thread: Thread, root: Message): boolean =>
  !isWord(thread) && (root.row === "prompt" || thread.items.length > 0);

/** Why a removal stopped or refused the prompt `key`, in the owner's words: none unless the bot's end of it says its sender was removed. */
export function whyStopped(thread: Thread, key: string): string | undefined {
  if (thread.whys.get(key) !== "removed") return undefined;
  const status = thread.prompts.get(key);
  if (status === "cut") return "Stopped: the device that started it was removed.";
  if (status === "not-read") return "Not run: the device that sent it was removed.";
  return undefined;
}

/** Whether a run cut the prompt `key`: not the removal of its bot, which is named under the prompt itself (`removedBot`). */
export const interrupted = (thread: Thread, key: string): boolean =>
  thread.prompts.get(key) === "cut" && thread.whys.get(key) !== "bot-removed";

/** What stands over the summary of a prompt with no sign of its bot yet: that the bot started it, or that a run cut it, and why when a removal did. */
export function unsettledNote(thread: Thread, prompt: Ref): string | undefined {
  if (thread.settlement !== undefined) return undefined;
  const status = thread.prompts.get(refKey(prompt));
  if (interrupted(thread, refKey(prompt)))
    return whyStopped(thread, refKey(prompt)) ?? "Interrupted";
  return status === "running" ? "Started" : undefined;
}
