/**
 * What reaches the core from the relay (design 3.7): each message of the reading goes through the
 * bot's `BotReader`, which holds security design 5.8; a prompt becomes `ChatInbound.message`, and a
 * decision of the owner's on a request `ChatInbound.answer`. What the reader owes at the end of a reading
 * (starts, `not-run`, the end of a turn nothing closed) is queued in the outbox, and what it decided is
 * stored before anything is handed on.
 */

import type { ImageLimits, PromptContent } from "../../agent/seam.ts";
import { texts } from "../../core/port.ts";
import { BotReader, type Notice, type Prompt, type Running } from "../../protocol/bot-reader.ts";
import { defaultsOf, startOf, wireDefaults } from "../../protocol/bot-state.ts";
import { ascii, bytesEqual, jsonObject } from "../../protocol/bytes.ts";
import { activeDevices, idKey, type LoggedEntry } from "../../protocol/device-log.ts";
import { refKey } from "../../protocol/device-reader.ts";
import { type FieldSlot, fieldSlot, type WorkField } from "../../protocol/fields.ts";
import { SEAL_OVERHEAD } from "../../protocol/files.ts";
import { readImageList } from "../../protocol/image-list.ts";
import { head, readItem, rowOf, writeItem } from "../../protocol/items.ts";
import {
  type Message,
  type MessageFile,
  openMessage,
  type Reference,
} from "../../protocol/messages.ts";
import type { Draft, OutboxItem, Run } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { ProfileCard } from "../../protocol/profile.ts";
import type { Out } from "../../protocol/reading.ts";
import type { Content } from "../../protocol/table.ts";
import { REPOSITORY_LIMIT } from "../../protocol/words.ts";
import { serial } from "../../serial.ts";
import { isPositiveInteger, isRecord } from "../../values.ts";
import type {
  AgentPanel,
  ChatInbound,
  CreatedIssue,
  FilesPanel,
  GithubCommitDetail,
  GithubItemDetail,
  GithubPanel,
  InboundMessage,
  IssueAnswers,
  IssueTemplates,
  OwnerAnswer,
  PanelAbout,
  RemovalStop,
  SetAnswer,
  SetValues,
  TakenUp,
  ThreadRef,
  ThreadSettings,
  UpdateAnswer,
  UpdatesPanel,
} from "../seam.ts";
import { attach } from "./attachments.ts";
import { readableDefaults, usageContent } from "./bot-state.ts";
import { type CardRequest, readCardRequest } from "./card.ts";
import { fromHex, idOf, referenceOf, toHex } from "./hex.ts";
import { fitEnd, turnEndDraft } from "./line.ts";
import type { Order } from "./order.ts";
import { COMMITS_BLOB, type FileSent, isListPanel, type Outbox, refusedText } from "./outbox.ts";
import { Reports } from "./reports.ts";
import type { Appending, Store } from "./store.ts";
import { type Owner, ownerAlone } from "./turn-end.ts";
import { TurnTexts } from "./turn-texts.ts";

/** A request the bot wrote and waits on: the core's id for it, its thread and the type its answer must have. */
export type Waiting = {
  requestId: string;
  ref: ThreadRef;
} & (
  | { type: Exclude<OwnerAnswer["type"], "question"> }
  /** `questions`: the text of each question, the only keys an answer may use. */
  | { type: "question"; questions: readonly string[] }
);

/** The question texts of a request as shown (the body's `request`), or `undefined` when it holds none that can be read. */
export function questionsOf(request: unknown): string[] | undefined {
  const asked = record(request)?.questions;
  if (!Array.isArray(asked)) return undefined;
  const texts = asked.map((q) => record(q)?.text);
  return texts.every((t) => typeof t === "string") ? (texts as string[]) : undefined;
}

export interface InboundOptions {
  platform: Platform;
  self: Bytes;
  store: Store;
  outbox: Outbox;
  /** A card request of the owner's, applied and stored: what the bot holds now, `undefined` when it could not store it. */
  card: (request: CardRequest) => ProfileCard | undefined;
  /** The thread tails: told of each answer the bot writes itself that the app draws as a row. */
  order: Order;
  /** The run of the bot, the outbox's own (R6): a start read back is of this run. */
  run: Run;
  /** `Connection.getBlob`: the blob's bytes, or `undefined` for any end but a dropped connection, which `Link` resumes. */
  fetch: (blob: Bytes, size: number) => Promise<Bytes | undefined>;
  /** Where the files that are not images are saved: `ChatContext.scratchDir`. */
  uploads: string;
  /** What the agent reads as images (`Capabilities.images`), undefined for one that reads none. */
  images: ImageLimits | undefined;
  log: (line: string) => void;
  /** The owner and what the module read of the channels: a panel is served in a channel of the owner's alone. */
  owner?: Owner;
  /** The owner's device log as read now, which `resume` judges a thread's devices by; with none, it refuses. */
  devices?: () => readonly LoggedEntry[];
}

type MessageOut = Extract<Out, { do: "message" }>;
/** Settings read back from a message of the bot's own, with the message's position in the relay's sequence. */
type ReadBack = { settings: ThreadSettings; position: number };

/** A prompt handed on and not answered: where it is, and whether it went to the core. */
interface Turn {
  channel: Bytes;
  thread: string;
  ref: Reference;
  root: Reference | undefined;
  /** It went to `target.message`: a control, which opens no turn of the agent's, did not. */
  core?: true;
  /**
   * A control's: aborted when its device is removed or it is deleted, and the core then stores,
   * applies and says nothing more for it.
   */
  held?: AbortController;
}

/** The message the bot waits to read, and the blobs of it it holds, by hex id: `"gone"` is one the relay did not give (design 3.3). */
interface Wait {
  out: MessageOut;
  held: Map<string, Bytes | "gone">;
}

/** How a turn is closed (`Inbound.#finish`). */
interface Closing {
  session?: boolean;
  file?: Blob | undefined;
  panel?: string;
  state?: Content<"control-answer"> | undefined;
}

/** The values a `set` control names: an empty text names none. */
function setValues({ folder, model, effort, plan, bypass }: Content<"control">): SetValues {
  return {
    ...(folder !== undefined && folder !== "" && { folder }),
    ...(model && { model }),
    ...(effort && { effort }),
    ...(plan !== undefined && { plan }),
    ...(bypass !== undefined && { bypass }),
  };
}

/** What a `control-answer` holds of what is now in force, as the table writes it. */
function stateOf({ bind, defaults, settings }: SetAnswer): Content<"control-answer"> {
  return {
    ...(bind && { bind }),
    ...(defaults && { defaults: readableDefaults(wireDefaults(defaults)) }),
    ...(settings && { settings }),
  };
}

/** What a panel's answer holds: a file's name and bytes, and its change time when it is a file the owner opens. */
interface Blob {
  readonly name: string;
  readonly title: string;
  readonly content: Buffer;
  readonly modified?: number;
}

/** A channel id as a panel request writes it: hex, in whole bytes. */
const ASKED = /^(?:[0-9a-f]{2})+$/;

/** What the app reads for a prompt the bot could not hand on. */
const NOT_RUN = "The bot did not run this prompt.";

const record = (value: unknown): Record<string, unknown> | undefined =>
  isRecord(value) ? value : undefined;

/**
 * What a panel request's `about` names; `undefined` when it names no channel, or a thread or a repository that does not
 * read, which a panel of a channel refuses.
 */
export function panelAbout(about: unknown): PanelAbout | undefined {
  const named = record(about);
  if (typeof named?.channel !== "string" || !ASKED.test(named.channel)) return undefined;
  const { channel, thread, repository } = named;
  if (thread !== undefined && !(typeof thread === "string" && referenceOf(thread)))
    return undefined;
  if (
    repository !== undefined &&
    !(
      typeof repository === "string" &&
      repository.length > 0 &&
      repository.length <= REPOSITORY_LIMIT
    )
  )
    return undefined;
  return {
    channel,
    ...(thread !== undefined && { thread }),
    ...(repository !== undefined && { repository }),
  };
}

/** The `template` of an `issue` request: a file name and an object id, both text. */
const templateOf = (value: unknown): { file: string; oid: string } | undefined => {
  const named = record(value);
  return typeof named?.file === "string" && typeof named.oid === "string"
    ? { file: named.file, oid: named.oid }
    : undefined;
};

/** The `answers` of an `issue` request: for each key text, a list of text, or a list of booleans (the core checks them against the template). */
const answersOf = (value: unknown): IssueAnswers | undefined => {
  const given = record(value);
  if (given === undefined) return undefined;
  const all = Object.values(given);
  return all.every(
    (answer) =>
      typeof answer === "string" ||
      (Array.isArray(answer) &&
        (answer.every((item) => typeof item === "string") ||
          answer.every((item) => typeof item === "boolean"))),
  )
    ? (given as IssueAnswers)
    : undefined;
};

/** The app's names for the Updates panel's answer: the core's `jobs` beside the daemon are the relays. */
function relaysOf({ jobs, ...rest }: UpdatesPanel | UpdateAnswer) {
  return { ...rest, relays: jobs };
}

/**
 * The `issue` request's fields as the core takes them, or undefined when one has another shape: a
 * `template` or `answers` that is malformed is never dropped, which would make a blank issue.
 */
export function issueOf(fields: Record<string, unknown>) {
  const { title, body, by, template, answers } = fields;
  if (typeof title !== "string" || typeof body !== "string") return undefined;
  if (by !== undefined && typeof by !== "string") return undefined;
  const chosen = template === undefined ? undefined : templateOf(template);
  const given = answers === undefined ? undefined : answersOf(answers);
  if (
    (template !== undefined && chosen === undefined) ||
    (answers !== undefined && given === undefined)
  ) {
    return undefined;
  }
  return {
    title,
    body,
    ...(by === undefined ? {} : { by }),
    ...(chosen === undefined ? {} : { template: chosen }),
    ...(given === undefined ? {} : { answers: given }),
  };
}

/** The `github-item` request's kind and number, or undefined for another kind or a number that is no safe positive integer. */
export function itemOf(
  fields: Record<string, unknown>,
): { kind: "issue" | "pull"; number: number } | undefined {
  const { item, number } = fields;
  if (item !== "issue" && item !== "pull") return undefined;
  return isPositiveInteger(number) ? { kind: item, number } : undefined;
}

/**
 * The owner's answer, field by field as the seam's union has it, or `undefined`: the core reads these
 * fields without checking their types, so a wrong one is never passed on.
 */
export function answerOf(value: unknown, request: Waiting): OwnerAnswer | undefined {
  const a = record(value);
  const type = request.type;
  if (a?.type !== type) return undefined;
  if (type === "permission")
    return typeof a.allow === "boolean" ? { type, allow: a.allow } : undefined;
  if (type === "hold") return typeof a.send === "boolean" ? { type, send: a.send } : undefined;
  if (type === "shell") return typeof a.run === "boolean" ? { type, run: a.run } : undefined;
  if (type === "terminal") return typeof a.go === "boolean" ? { type, go: a.go } : undefined;
  const answers = a.answers === null ? null : record(a.answers);
  const each =
    answers &&
    Object.values(answers).every(
      (v) => typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string")),
    );
  if (answers === undefined || (answers !== null && !each)) return undefined;
  // The agent matches answers to questions by their text: a key that names none is the app's, never passed on.
  // An answer names one at least; a skip answers none.
  if (request.type !== "question") return undefined;
  const texts = request.questions;
  const keys = answers ? Object.keys(answers) : [];
  if (answers && keys.length === 0) return undefined;
  if (!keys.every((k) => texts.includes(k))) return undefined;
  // The app has no field for a note (seam `notes`): none is ever read.
  return { type: "question", answers: answers as never, notes: {} };
}

export class Inbound {
  /** The requests waiting for an answer, by the request's `refKey`: those asked in this run alone (messages design 5). */
  readonly waiting = new Map<string, Waiting>();
  /** The name (hex) of every line and request this process wrote, added before it is queued, never dropped: the bot ends none of these at a restart's rest. */
  readonly mine = new Set<string>();
  // The requests with a decision on its way to the core, the first one wins: true once the core took the request back meanwhile.
  readonly #answering = new Map<string, boolean>();
  readonly #decided = new Set<string>(); // the requests a decision ended as answered, which take no second end
  #o: InboundOptions;
  #reader: BotReader;
  #target: ChatInbound | undefined;
  #inOrder = serial(); // what reaches the core one step after another: deletions, hand-ons, lost plan modes
  #wait: Wait | undefined; // the message whose blob is fetched: the Outs behind it wait in `#behind`, taken in the Reading's order once it is read
  #behind: Out[] = [];
  #released: (() => void)[] = []; // what `settled` left to be woken by the next Out taken
  readonly #taking = new Map<string, Promise<unknown>>(); // by the request answered: its replies from their start read back to the end of `#answer`; none rejects
  #latest = new Map<string, Reference>(); // the latest prompt handed on in each channel's thread, for a request to name
  #replies = new Map<string, TurnTexts>(); // by prompt: the texts of its turn
  #resumed = new Map<string, Reference>(); // `channel/thread` -> the turn taken up again, which a reply with no prompt goes on
  #answered = new Set<string>(); // the prompts of this process that have their answer queued
  #turns = new Map<string, Turn>(); // the prompts handed on and not answered: the turns a deletion may touch, with the thread each is in
  #closing = new Map<string, Promise<void>>(); // `channel/thread` -> the core's close for a deletion or a removal's stop, which a prompt or reply into the thread waits for
  #cuts = new Map<string, number>(); // by `channel/thread` and by channel: the closes counted by `cuts`
  #caughtUp = false; // the core was told that what was written while the bot was away is read
  #atRest = false; // nothing of the sequence was taken since the last rest: the reading is at the relay's end
  #writing = new Set<string>(); // the prompts whose closing item is being queued
  #left = new Set<string>(); // the prompts the core left for the next start, whose turns stay open
  #takenUp = false; // ... and has taken up what a restart cut: from here each rest says what the bot owes
  #readBack = false; // a first rest since the start or the last changed incarnation: the bot's own messages are read back whole
  /** Told at each first rest; `retold` when the core is told of this one too (`caughtUp`), which it is once in a run. */
  onReadBack: (retold: boolean) => void = () => {};
  #stopped: ((ref: ThreadRef) => Promise<void>) | undefined; // the provider's line for a thread a removal stopped
  /**
   * The newest `settings` of the bot's own control answers read back, and of its settings fields (thread fields design 5), by
   * thread, until the run's first rest tells the core of those left in plan mode. Null from then on, a new
   * incarnation included: what is read later is this run's.
   */
  #plans: Map<string, { ref: ThreadRef; text?: ReadBack; field?: ReadBack }> | null = new Map();
  /** By thread, the newest `work` field of the bot's own read back: what the thread was last said to have done (code host design 5.4). */
  readonly #works = new Map<string, { value: WorkField; position: number }>();
  /** `#works` as the last whole read-back left it, while a changed incarnation is read again; empty otherwise. */
  #worksBefore = new Map<string, { value: WorkField; position: number }>();

  /** The turns no prompt opened that are at work, which the provider writes. */
  readonly reports: Reports;

  constructor(options: InboundOptions) {
    this.#o = options;
    this.reports = new Reports(
      options.self,
      (length) => options.platform.random(length),
      (channel, draft) => this.#put(channel, draft),
    );
    this.#reader = new BotReader(
      options.platform,
      options.self,
      options.store.saved.incarnation ?? new Uint8Array(16),
      options.run,
      options.store.lists.decided,
      (control) =>
        control.do === undefined && control.panel === "issue"
          ? texts.ISSUE_ASKED_UNKNOWN
          : undefined,
    );
  }

  /** Whether the bot's own messages are read back whole, under the incarnation the relay serves. */
  get readBack(): boolean {
    return this.#readBack;
  }

  /** The newest `work` field of the bot's own read back in `ref`'s thread; undefined for none. */
  workRead(ref: ThreadRef): WorkField | undefined {
    return this.#works.get(`${ref.channel}/${ref.thread}`)?.value;
  }

  /**
   * The newest `work` field of `ref`'s thread in the last whole read-back, while a changed incarnation is read again:
   * its `git` is what the thread was last told, and its line and cost are never written again from it. Undefined otherwise.
   */
  workBefore(ref: ThreadRef): WorkField | undefined {
    return this.#worksBefore.get(`${ref.channel}/${ref.thread}`)?.value;
  }

  /**
   * Opens the way to the core (`ChatProvider.start`); `undefined` closes it. `stopped` writes the line of a thread
   * the stop of a removal stopped (the provider's own way of writing into a thread).
   */
  start(target: ChatInbound | undefined, stopped?: (ref: ThreadRef) => Promise<void>): void {
    this.#target = target;
    this.#stopped = stopped;
  }

  /** Records a request the bot wrote, so that the owner's reply to it reaches `answer`. */
  expect(name: Bytes, request: Waiting): void {
    this.mine.add(toHex(name)); // before the request is queued, which can be read back at once
    this.waiting.set(refKey({ device: this.#o.self, name }), request);
  }

  /**
   * The prompt a request in `thread` names (3.8): the latest the owner wrote there since this start, else
   * the one that opened it, whose sender and name the thread's id holds. `undefined` for an id that is no prompt's.
   */
  promptOf(ref: ThreadRef): Reference | undefined {
    const latest = this.#latest.get(`${ref.channel}/${ref.thread}`);
    if (latest) return latest;
    return referenceOf(ref.thread);
  }

  /**
   * How many times a deletion or a removal has closed the session of `ref`'s thread in this
   * process: a reply opened before one writes nothing more, since what it holds is of the work
   * that was taken.
   */
  cuts(ref: ThreadRef): number {
    const of = (key: string) => this.#cuts.get(key) ?? 0;
    return of(`${ref.channel}/${ref.thread}`) + of(ref.channel);
  }

  /** Counts a close of the sessions of `keys`: a thread's, or a whole channel's. */
  #cutOff(keys: readonly string[]): void {
    for (const key of keys) this.#cuts.set(key, (this.#cuts.get(key) ?? 0) + 1);
  }

  /** The start of the turn of `prompt`, once read back, and the thread its items take. */
  startOf(prompt: Reference): { start: Reference; thread: Reference } | undefined {
    const turn = this.#reader.turn(prompt);
    return turn && { start: turn.start, thread: turn.thread ?? prompt };
  }

  /** The turn of `prompt` as it is written: its start and its texts; `undefined` until the start is read back. */
  turnOf(prompt: Reference): { start: Reference; texts: TurnTexts } | undefined {
    const turn = this.startOf(prompt);
    if (!turn) return undefined;
    const key = refKey(prompt);
    const texts = this.#replies.get(key) ?? new TurnTexts();
    this.#replies.set(key, texts);
    return { start: turn.start, texts };
  }

  /** The turn a restart cut that `ref`'s thread has taken up again and not ended (messages design 6). */
  resumedTurn(ref: ThreadRef): { start: Reference; texts: TurnTexts } | undefined {
    const prompt = this.#resumed.get(`${ref.channel}/${ref.thread}`);
    return prompt && !this.closed(prompt) ? this.turnOf(prompt) : undefined;
  }

  /**
   * The turn of the prompt the core works on in `ref`'s thread, where no reply has written yet: the one taken up
   * again, else the oldest it holds. None between turns.
   */
  turnAtWork(ref: ThreadRef): { start: Reference; texts: TurnTexts } | undefined {
    const resumed = this.resumedTurn(ref);
    if (resumed) return resumed;
    for (const t of this.#turns.values())
      if (t.core && toHex(t.channel) === ref.channel && t.thread === ref.thread)
        return this.turnOf(t.ref);
    return undefined;
  }

  /**
   * Whether the end the core now writes for the request `name` is not its to write: a decision ended it, or the core
   * is being handed one, whose result says which end is written. `sentence`: the end is words that take the
   * request's place (a terminal's question), which a decision on its way does not write.
   */
  decides(name: Bytes, sentence: boolean): boolean {
    const key = refKey({ device: this.#o.self, name });
    if (this.#decided.has(key)) return true;
    if (sentence || !this.#answering.has(key)) return false;
    this.#answering.set(key, true);
    return true;
  }

  /** Whether `prompt` has its closing item queued or being queued: a reply's text after it is a text of the thread's, not a piece. */
  closed(prompt: Reference): boolean {
    return this.#answered.has(refKey(prompt));
  }

  /** Whether the bot's request `name` still waits for an answer. */
  waits(name: Bytes): boolean {
    return this.waiting.has(refKey({ device: this.#o.self, name }));
  }

  /**
   * Resolves once all taken so far that may end the request `name` is handled: the Outs behind a message that waits for a
   * blob, a reply to it whose start is not read back or that is on its way to the core, and the queue of the hand-ons and
   * deletions. Nothing here waits on the caller's work, or on a reply to another request.
   */
  async settled(name: Bytes): Promise<void> {
    const request = { device: this.#o.self, name };
    const key = refKey(request);
    // Another reply to it may be read during any wait: all is looked at again after each.
    for (;;) {
      while (this.#wait || this.#reader.replying(request))
        await new Promise<void>((resolve) => this.#released.push(resolve));
      await this.#inOrder(async () => {});
      const inHand = this.#taking.get(key);
      if (inHand) await inHand;
      else if (!this.#wait && !this.#reader.replying(request)) return;
    }
  }

  /** Keeps `step`, a reply to the request `key`, among what `settled` waits for until it ends. */
  #track(key: string, step: Promise<unknown>): void {
    const logged = step.catch(() => this.#o.log("relay: a reply was not handed on"));
    const all = Promise.all([this.#taking.get(key), logged]);
    this.#taking.set(key, all);
    void all.then(() => {
      if (this.#taking.get(key) === all) this.#taking.delete(key);
    });
  }

  /** The request `name` waits on no more: it is withdrawn, rewritten or answered. */
  end(name: Bytes): void {
    this.waiting.delete(refKey({ device: this.#o.self, name }));
  }

  /**
   * Told of each `Out` of the connection, after the outbox. While a message waits for a blob, the Outs after it wait
   * too (the model's bot stops its pass there); a changed incarnation drops the waiting message and what is queued
   * behind it, as the Reading gives them all again (design 3.3, rule 2).
   */
  take(out: Out): void {
    if (this.#wait) {
      if (out.do !== "incarnation" || !out.changed) {
        this.#behind.push(out);
        return;
      }
      this.#wait = undefined; // its fetch runs to its end, and the answer is ignored
      this.#behind = [];
      this.#release();
    }
    this.#take(out);
    this.#wake();
  }

  /** Wakes what `settled` left waiting: an Out was taken, which may have handed a reply on or refused it. */
  #wake(): void {
    for (const resolve of this.#released.splice(0)) resolve();
  }

  #take(out: Out): void {
    // A redial under the same incarnation brings nothing of the sequence.
    if (out.do !== "incarnation" || out.changed) this.#atRest = out.do === "rest";
    if (out.do === "incarnation") {
      // A redial under the same incarnation reads on from the cursor: what is in flight stays (reading.ts, #serve).
      if (out.first || out.changed) this.#reader.newIncarnation(out.incarnation, this.#running);
      if (out.changed) {
        this.#plans?.clear();
        if (this.#readBack) this.#worksBefore = new Map(this.#works);
        this.#works.clear();
        this.#readBack = false;
      }
    } else if (out.do === "deletion") {
      // A start the outbox drops for it never lands: its prompt's files would stay (D2).
      this.#reader.forgetIf(
        (prompt) => bytesEqual(prompt.channel, out.channel) && this.#covers(prompt, out.channel),
      );
      this.#inOrder(async () => this.#deleted(out)).catch(() =>
        this.#o.log("relay: a deletion was not taken"),
      );
    } else if (out.do === "removed") {
      this.#removed(out);
    } else if (out.do === "tombstone") {
      this.#reader.tombstone(out.header);
    } else if (out.do === "rest") {
      if (out.first) {
        this.#tellPlans();
        const retold = this.#tellCaughtUp();
        this.#readBack = true;
        this.#worksBefore.clear();
        this.onReadBack(retold);
      }
      if (this.#takenUp) this.#settle();
    } else if (out.do === "message") {
      const { message, place, position } = out;
      const h = message.header;
      if (bytesEqual(h.sender, this.#o.self)) {
        // A field message of the bot's own is no turn's item: its settings and its work are read.
        const slot = fieldSlot(h);
        if (slot !== undefined) this.#ownField(message, slot, place.key, position);
        else this.#own(message, place.key, position);
      }
      this.#read(out, new Map());
    }
  }

  /**
   * The end of a reading (messages design 5 and 6): what the bot owes and nothing in the sequence or in the outbox
   * answers is queued, and each decision read goes to the request it answers. Only at the relay's end: called in the
   * middle of a reading it does nothing, and the coming rest does it.
   */
  #settle(): void {
    if (!this.#atRest || this.#wait || this.#behind.length > 0) return;
    const { notices, decisions } = this.#reader.caughtUp(this.#queued(), this.#running);
    this.#queue(notices);
    for (const run of decisions) this.#hand(run);
  }

  /** What this process holds open, which the end of a reading leaves as it is. */
  readonly #running: Running = {
    prompt: (prompt) => {
      const key = refKey(prompt);
      return this.#turns.has(key) || this.#writing.has(key) || this.#left.has(key);
    },
    report: (start) => this.reports.has(start),
    item: (name) => this.mine.has(toHex(name)),
  };

  /** What the outbox holds, every channel's: what the bot wrote and has not read back. */
  #queued(): OutboxItem[] {
    return [...this.#o.store.saved.outboxes.values()].flat();
  }

  /**
   * Reads a message with the blobs held of it. One it lacks is fetched and the message read again, until the step is
   * not a `wait`: the reader decides nothing meanwhile, and a prompt is handed on only when every file is held or gone.
   */
  #read(out: MessageOut, held: Wait["held"]): void {
    const { message, place } = out;
    const lacks: MessageFile[] = [];
    const step = this.#reader.read(message, place, (file) => {
      const have = held.get(toHex(file.blob));
      if (have) return have;
      lacks.push(file);
      return "wait";
    });
    const [lacking] = lacks;
    if (step.wait && lacking) {
      this.#fetch({ out, held }, lacking);
      return;
    }
    if (step.run) this.#hand(step.run);
  }

  /** Puts the hand-on of `run`, a prompt or a decision, on the queue. */
  #hand(run: Prompt): void {
    // Stored before it is handed on: a crash after the hand-on is then read as a cut, never run again (5.8, condition 5).
    // A write that fails hands nothing on: the prompt is said cut after a restart (SD 5.8).
    let answered: Promise<void> | undefined; // what a decision still does beside the queue
    const handed = this.#inOrder(() =>
      this.#persist().then(() => {
        answered = this.#handOn(run, run.channel);
      }, this.#stored),
    ).catch(() => this.#o.log("relay: a hand-on failed"));
    if (run.answers)
      this.#track(
        refKey(run.answers),
        handed.then(() => answered),
      );
  }

  /** Fetches the one blob `wait` lacks; its end reads the message again unless a changed incarnation dropped the wait. */
  #fetch(wait: Wait, file: MessageFile): void {
    this.#wait = wait;
    this.#o.outbox.holdStarts = true; // a start sent now would be read back behind the waiting message
    this.#o
      .fetch(file.blob, file.size + SEAL_OVERHEAD)
      .catch(() => undefined)
      .then((bytes) => {
        if (this.#wait !== wait) return;
        // The bot is stopping: the prompt stays undecided and is read again at the next start (design 1).
        if (bytes === undefined && !this.#target) return;
        wait.held.set(toHex(file.blob), bytes ?? "gone");
        this.#wait = undefined;
        this.#read(wait.out, wait.held);
        this.#release();
      })
      .catch(() => this.#o.log("relay: a prompt with files was not read"));
  }

  /** The end of a wait: the Outs behind it are taken in order, up to the next message that waits, and the starts held go at once. */
  #release(): void {
    while (!this.#wait) {
      const next = this.#behind.shift();
      if (!next) break;
      this.#take(next);
    }
    if (this.#wait) return;
    this.#o.outbox.holdStarts = false;
    this.#o.outbox.pump();
    if (this.#takenUp) this.#settle(); // for a rest taken with a redial behind it
    this.#wake();
  }

  /** The bot's own item read back: a control's answer says the settings then in force. Nothing is stored (turn work C2, 3.4). */
  #own(message: Message, key: Bytes | undefined, position: number): void {
    const h = message.header;
    const row = rowOf(h);
    if (row !== "control-answer" || !key) return;
    const opened = openMessage(this.#o.platform, key, message);
    const read = opened.ok ? readItem(row, opened.value.content, "bot") : undefined;
    const settings = read?.is === "read" ? read.value.settings : undefined;
    if (settings) this.#plan(h, { text: { settings: settings as ThreadSettings, position } });
  }

  /**
   * A field message of the bot's own read back: a settings field's value is its thread's newest settings field so far, a work
   * field's its newest work.
   */
  #ownField(message: Message, slot: FieldSlot, key: Bytes | undefined, position: number): void {
    if (slot !== "work" && (slot !== "settings" || !this.#plans)) return;
    const opened = key ? openMessage(this.#o.platform, key, message) : undefined;
    const read = opened?.ok ? readItem(slot, opened.value.content, "bot") : undefined;
    const h = message.header;
    if (read?.is !== "read" || !h.thread) return;
    if (slot === "settings") {
      const { settings } = read.value as Content<"settings">;
      this.#plan(h, { field: { settings: settings as ThreadSettings, position } });
    } else {
      const at = `${toHex(h.channel)}/${idOf(h.thread)}`;
      const held = this.#works.get(at);
      if (held === undefined || position > held.position) {
        this.#works.set(at, { value: { slot, ...(read.value as Content<"work">) }, position });
      }
    }
  }

  #plan(h: Message["header"], read: { text: ReadBack } | { field: ReadBack }): void {
    if (!this.#plans || !h.thread) return;
    const ref = { channel: toHex(h.channel), thread: idOf(h.thread) };
    const at = `${ref.channel}/${ref.thread}`;
    this.#plans.set(at, { ...this.#plans.get(at), ref, ...read });
  }

  /**
   * At the run's first rest: the core is told each thread whose newest settings field, newest settings text after
   * that field, or newest settings with no field, say a plan mode that ended with an earlier run's process. On the
   * queue of the hand-ons, which come after it, so that the line is ahead of them.
   */
  #tellPlans(): void {
    const plans = this.#plans;
    this.#plans = null;
    for (const { ref, text, field } of plans?.values() ?? []) {
      // A settings field wins over the texts' (thread fields design 5): a line of a lost plan mode whose field never
      // landed is told again. A newer text that says plan wins over it: the owner was shown plan, and its field was
      // never queued (a failed queue, or a stop between the two).
      const unfielded =
        field &&
        field.settings.mode !== "plan" &&
        text &&
        text.position > field.position &&
        text.settings.mode === "plan";
      const settings = (unfielded ? text : (field ?? text))?.settings;
      if (settings?.mode !== "plan" || settings.planStays) continue;
      this.#inOrder(async () => this.#target?.planLost?.(ref, settings)).catch(() =>
        this.#o.log("relay: the core did not take a lost plan mode"),
      );
    }
  }

  /**
   * Once in a run, in the queue of the hand-ons: after the lines of the lost plan modes, and ahead of
   * every prompt read later. The core takes up what a restart cut (#632) and waits for no prompt.
   * False when it was told before.
   */
  #tellCaughtUp(): boolean {
    if (this.#caughtUp) return false;
    this.#caughtUp = true;
    // The bot writes nothing until the core has said which turns it takes up again: they stay open.
    this.#inOrder(async () => {
      const target = this.#target;
      // Stopped before the core was asked: which turns it takes up is not known, so all stay open.
      if (!target) return;
      try {
        for (const id of (await target?.caughtUp?.()) ?? []) {
          const prompt = referenceOf(id);
          if (prompt) this.#left.add(refKey(prompt));
        }
      } finally {
        this.#takenUp = true;
        // A stop that came meanwhile leaves the turns to the next start, which takes them up.
        if (this.#target === target) this.#settle();
        this.#wake(); // the decisions `settled` waits for are on the queue
      }
    }).catch(() => this.#o.log("relay: the core did not take up what a restart cut"));
    return true;
  }

  /**
   * As `ChatProvider.resume`: takes up again the prompts a restart cut, unless the owner deleted one
   * of them or a device that made the thread work is no longer active in the owner's device log, as
   * read now (SD 5.8, condition 3). It waits for nothing, so a removal or a deletion read next finds
   * the prompts and the devices where a hand-on puts them.
   */
  resume(ref: ThreadRef, prompts: readonly string[], origins: readonly string[]): TakenUp {
    const channel = fromHex(ref.channel);
    const asked = prompts.flatMap((id) => {
      const reference = referenceOf(id);
      if (!reference) return [];
      const thread = id === ref.thread ? undefined : referenceOf(ref.thread);
      return [{ channel, ref: reference, thread }];
    });
    if (asked.some((run) => this.#covers(run, channel))) return { refused: "deleted" };
    const queued = this.#queued();
    // A turn already closed is never run again: an old mark of it is left, and one of nothing else goes in silence.
    const runs = asked.filter((run) => !this.#reader.done(run.ref, queued));
    if (asked.length > 0 && runs.length === 0) return { refused: "deleted" };
    if (origins.length === 0 || !this.#o.devices) return { refused: "no-device" };
    const active = activeDevices(this.#o.platform, this.#o.devices());
    if (!origins.every((device) => active.has(idKey(fromHex(device)))))
      return { refused: "removed-device" };
    const where = `${ref.channel}/${ref.thread}`;
    for (const run of runs) {
      const key = refKey(run.ref);
      this.#turns.set(key, {
        channel,
        thread: ref.thread,
        ref: run.ref,
        root: run.thread,
        core: true,
      });
      // The texts written before the restart, which the closing message holds with those that follow.
      const written = this.#reader.turn(run.ref, queued);
      this.#replies.set(key, new TurnTexts(written?.texts, written?.partial));
      this.#latest.set(where, run.ref);
      this.#resumed.set(where, run.ref);
    }
    return {
      handled: (answer, later) => {
        if (!this.#target) return;
        this.#resumed.delete(where);
        // Work that waits for the next start keeps its turns open (messages design 6), until it is given up.
        if (later) return;
        for (const run of runs) {
          this.#turns.delete(refKey(run.ref));
          if (answer) {
            void this.#finish({ ref: run.ref }, channel, ref.thread, "");
          } else this.#replies.delete(refKey(run.ref));
        }
        if (!answer && this.#takenUp) this.#settle(); // given up: its turns are closed now
      },
    };
  }

  #stored = (e: Error) => this.#o.log(`relay: the store did not write: ${e.message}`);

  #persist(): Promise<void> {
    return this.#o.store.change((_, lists) => lists.decide(this.#reader.changes));
  }

  #queue(notices: Notice[]): void {
    for (const { channel, ...draft } of notices) {
      // A closing message built from pieces may be over the size of one: cut, and said.
      void this.#put(channel, fitEnd(draft)).then((queued) => {
        if (!queued) this.#reader.unwritten(draft.re);
      });
    }
    if (notices.some((n) => rowOf(n) !== "started")) this.#persist().catch(this.#stored); // a start is stored when it is read back
  }

  /**
   * A deletion read (design 3.7): the sessions whose turn it covers (the prompt, its answer or an open request, or
   * the thread's root), and the threads and channels it deletes, are told to the core, which closes them silently
   * and forgets what it keeps. The queue keeps this step behind the hand-ons already queued; it holds only the part
   * that must be in order (what the deletion touches, what the bot forgets), and the close runs beside it, so that
   * no prompt of another thread waits on a session that is slow to close. A prompt of a thread that stays and whose
   * turn the close cuts is said cut, as a restart's would be, with the text it had written before and none made
   * after: that would quote what the close dropped. A prompt or reply into a thread whose close runs waits for it
   * (`#handOn`).
   */
  #deleted({ channel, deletion }: Extract<Out, { do: "deletion" }>): void {
    const target = this.#target;
    if (!target?.deleted) return;
    const at = toHex(channel);
    const whole = deletion.scope === "channel";
    // A target may be a thread's root: the core keeps what is there to forget and ignores the rest.
    const threads = whole
      ? []
      : deletion.targets.map((t) => ({ channel: at, thread: toHex(t.device) + toHex(t.name) }));
    const stop = whole ? [] : this.#touched(channel);
    const ended = new Set([...stop, ...threads].map((r) => r.thread));
    const over = (c: Bytes | string, thread: string) =>
      (typeof c === "string" ? c : toHex(c)) === at && (whole || ended.has(thread));
    const cut: Reference[] = [];
    for (const [key, t] of this.#turns) {
      if (!over(t.channel, t.thread)) continue;
      t.held?.abort();
      this.#turns.delete(key);
      const held = { sender: t.ref.device, name: t.ref.name };
      if (!this.#o.outbox.covers(channel, held, referenceOf(t.thread))) cut.push(t.ref);
      else {
        // A deletion takes a whole turn, which then needs no end (messages design 8).
        const start = this.#reader.turn(t.ref)?.start;
        if (start) this.#reader.tombstone({ sender: this.#o.self, re: start });
      }
    }
    for (const ref of cut) {
      this.#answered.add(refKey(ref)); // the core's `handled` writes no answer
      this.#replies.delete(refKey(ref));
      this.#queue(this.#reader.cutNow(ref, "stopped", this.#queued()));
    }
    for (const [key, w] of [...this.waiting])
      if (over(w.ref.channel, w.ref.thread)) this.end(this.#nameOf(key));
    for (const report of this.reports.list()) {
      const { channel: of, thread } = report.ref;
      if (of !== at) continue;
      const start = { sender: this.#o.self, name: report.start.name };
      if (this.#o.outbox.covers(channel, start, referenceOf(thread))) {
        this.reports.cut(report);
        this.#reader.tombstone({ sender: this.#o.self, re: report.start });
      } else if (over(of, thread)) void this.reports.end(report, { ended: "stopped" });
    }
    const keys = [...ended].map((thread) => `${at}/${thread}`);
    this.#cutOff(whole ? [at] : keys);
    const close: Promise<void> = (async () => {
      try {
        await target.deleted?.({ stop, threads, channels: whole ? [at] : [] });
      } catch {
        this.#o.log("relay: the core did not take a deletion");
      }
    })().finally(() => {
      for (const key of keys) if (this.#closing.get(key) === close) this.#closing.delete(key);
    });
    for (const key of keys) this.#closing.set(key, close);
  }

  /**
   * The log removed devices (a `remove` or a `reset`), read at its place: what they sent and the bot has not handed
   * on is said not read (`BotReader.removed`), and the core stops what came from what they handed on, and that
   * alone (SD 5.8 condition 3, design of 2026-12-22, M2; `ChatInbound.removed`, #771). Not in the queue, as
   * `#deleted`'s close is not: no channel's hand-ons wait behind an interrupt. `#gone`, set here before any hand-on
   * of the queue runs, makes `#handOn` refuse what is still waiting there. A thread whose session closes is
   * registered in `#closing`, so that a prompt of an active device that arrives meanwhile waits and goes to the
   * next session. A removal read again (a new incarnation rewinds the reading) stops nothing: `removed` returns no
   * device it already holds.
   */
  #removed(out: Extract<Out, { do: "removed" }>): void {
    const devices = this.#reader.removed(out.devices);
    const gone = (device: Bytes) => devices.some((d) => bytesEqual(d, device));
    for (const [key, turn] of this.#turns) {
      if (!(turn.core || turn.held) || !gone(turn.ref.device)) continue;
      turn.held?.abort();
      this.#turns.delete(key);
      this.#answered.add(key); // the core's `handled` writes no answer
      this.#replies.delete(key);
      this.#queue(this.#reader.cutNow(turn.ref, "removed", this.#queued()));
    }
    // The core says at once which threads it reached, so that `#closing` holds those that close
    // before another device's prompt is handed on.
    let reached: readonly RemovalStop[] = [];
    try {
      reached = this.#target?.removed?.(new Set(devices.map(toHex))) ?? [];
    } catch {
      this.#o.log("relay: the core did not take the stop of a removal");
    }
    for (const { ref, closes, done } of reached) {
      const key = `${ref.channel}/${ref.thread}`;
      const earlier = this.#closing.get(key); // a deletion's close or an earlier stop of the thread: never rejects
      const stop: Promise<void> = (async () => {
        await earlier;
        try {
          await done;
          await this.#stopped?.(ref);
        } catch {
          this.#o.log("relay: the core did not take the stop of a removal");
        }
      })().finally(() => {
        if (this.#closing.get(key) === stop) this.#closing.delete(key);
      });
      if (!closes) continue;
      this.#closing.set(key, stop);
      this.#cutOff([key]);
      // The session goes whole, and with it the turns no prompt opened.
      for (const report of this.reports.list(ref))
        void this.reports.end(report, { ended: "removed" });
    }
  }

  /** The name of the request a `waiting` key holds: the key is the bot's device and the name, each as `refKey` writes it. */
  #nameOf(key: string): Bytes {
    return ascii(key.slice(this.#o.self.length));
  }

  /** The threads of `channel` whose session works on what a deletion covers: a prompt handed on and not answered or its answer, or a request waiting for the owner. */
  #touched(channel: Bytes): ThreadRef[] {
    const at = toHex(channel);
    // A turn is touched by its prompt or by its start, which what it writes names.
    const turns = [...this.#turns.values()]
      .filter((t) => toHex(t.channel) === at)
      .map((t) => {
        const start = this.#reader.turn(t.ref)?.start;
        const held = [{ sender: t.ref.device, name: t.ref.name }];
        if (start) held.push({ sender: start.device, name: start.name });
        return { ref: { channel: at, thread: t.thread }, held };
      });
    const requests = [...this.waiting]
      .filter(([, w]) => w.ref.channel === at)
      .map(([key, w]) => ({
        ref: w.ref,
        held: [{ sender: this.#o.self, name: this.#nameOf(key) }],
      }));
    return [...turns, ...requests]
      .filter(({ ref, held }) =>
        held.some((h) => this.#o.outbox.covers(channel, h, referenceOf(ref.thread))),
      )
      .map(({ ref }) => ref);
  }

  /** Queues a message; a refusal or a failed write is logged, and nothing more is claimed of it. */
  async #put(channel: Bytes, draft: Draft): Promise<boolean> {
    const queued = await this.#o.outbox.queue(channel, draft).catch((e: Error) => {
      this.#stored(e);
      return false;
    });
    if (!queued) this.#o.log("relay: a message was not queued");
    return queued;
  }

  /** Whether a deletion read covers the prompt `run` of `channel`: its message, or the thread it is in. */
  #covers(run: Pick<Prompt, "ref" | "thread">, channel: Bytes): boolean {
    const { device, name } = run.ref;
    return this.#o.outbox.covers(channel, { sender: device, name }, run.thread ?? run.ref);
  }

  /**
   * Starts the hand-on and returns at once: the queue keeps the order of the calls, and a turn never holds the reading (C7).
   * Answers what goes on after it, for the caller to follow and never to await in the queue.
   */
  #handOn(run: Prompt, channel: Bytes): Promise<void> | undefined {
    // The sender's removal was read since the hand-on was queued, or while it waited for a close: judged again at the last
    // moment before the agent gets it (SD 5.8 condition 3). Said not read, never run.
    const refused = this.#reader.refuse(run, this.#queued());
    if (refused) {
      run.files.splice(0);
      this.#queue(refused);
      return;
    }
    const body = jsonObject(run.body.content);
    const { device, name } = run.ref;
    const id = toHex(device) + toHex(name);
    const thread = run.thread && idOf(run.thread);
    // A deletion read since the hand-on was queued: a deleted prompt is never run, nor a reply to a request (design 3.7).
    if (this.#covers(run, channel)) return;
    // The core closes the thread's session for a deletion: this waits for that, then runs again (the thread's other messages, and other threads, do not).
    const closing =
      thread === undefined ? undefined : this.#closing.get(`${toHex(channel)}/${thread}`);
    if (closing) return closing.then(() => this.#handOn(run, channel));
    const held = run.files.splice(0); // `run` outlives its turn: the bytes go to the prompt, or are saved, and leave memory (D2)
    if (run.answers) return this.#answer(run.answers, channel, body);
    const turn: Turn = {
      channel,
      thread: thread ?? id,
      ref: run.ref,
      root: run.thread,
    };
    this.#turns.set(refKey(run.ref), turn);
    if (run.control) {
      this.#control(run, channel, thread, turn, held);
      return;
    }
    const target = this.#target;
    if (!target || typeof body?.text !== "string") {
      this.#o.log("relay: a prompt was not handed on");
      void this.#finish(run, channel, thread ?? id, NOT_RUN, { session: !!thread });
      return;
    }
    const text = body.text;
    // The thread's start chosen with the message that opens it: one that is there and does not read is never run
    // with other settings. The reader of a prompt refuses one by the table, which counts its texts in code points.
    const wire =
      thread === undefined && body.start !== undefined ? defaultsOf(body.start) : undefined;
    if (thread === undefined && body.start !== undefined && !wire) {
      this.#o.log("relay: a prompt was not handed on");
      void this.#finish(run, channel, thread ?? id, NOT_RUN, { session: !!thread });
      return;
    }
    const where = `${toHex(channel)}/${thread ?? id}`;
    this.#latest.set(where, run.ref);
    turn.core = true;
    let built: Promise<PromptContent | null> | undefined; // the files are taken once
    const message: InboundMessage = {
      ref: { channel: toHex(channel), thread: thread ?? id },
      id,
      topLevel: thread === undefined,
      text,
      plain: text,
      bare: text,
      literal: held.length > 0,
      ...(wire && { start: startOf(wire) }),
      ...(body.beside === true && { beside: true as const }),
      content: () =>
        (built ??= this.#content(run, channel, thread, text, held.splice(0), body.images)),
      // The core is done with the prompt: its replies are written, and the answer closes it. Not once
      // stopped: a prompt the core never finished stays unanswered, and is read as cut after a restart.
      handled: (session) => {
        if (this.#target) void this.#finish(run, channel, thread ?? id, "", { session });
      },
    };
    // The core calls `handled` itself after any throw of its own, and says then whether it opened a
    // session: the relay answers on its own only a prompt the core never took (above).
    target.message(message).catch(() => {
      this.#o.log("relay: the core did not take a prompt");
    });
  }

  /**
   * The prompt of a message with files (design 3.4): the files checked, saved or put in as image parts. A refusal is
   * the prompt's answer, which the owner reads in the thread, and nothing reaches the agent.
   */
  async #content(
    run: Prompt,
    channel: Bytes,
    thread: string | undefined,
    text: string,
    opened: Bytes[],
    images: unknown,
  ) {
    if (opened.length === 0) return text;
    // A malformed key is skipped whole: an app that wrote one bad entry cannot be trusted on the others.
    const positions = readImageList(images) ?? [];
    const got = await attach(
      text,
      run.body.files,
      opened,
      this.#o.uploads,
      this.#o.images,
      positions,
    );
    if (typeof got !== "object" || !("refusal" in got)) return got;
    const id = toHex(run.ref.device) + toHex(run.ref.name);
    await this.#finish(run, channel, thread ?? id, got.refusal, { session: thread !== undefined });
    return null;
  }

  /**
   * A control of the app's (messages design 6, 9), handed on in its place among the prompts and never awaited in the
   * queue, and closed by one `control-answer`. `set` and `stop` reach the core's sessions; a panel and an `open` are
   * served beside them.
   */
  #control(run: Prompt, channel: Bytes, thread: string | undefined, turn: Turn, files: Bytes[]) {
    const id = toHex(run.ref.device) + toHex(run.ref.name);
    const read = readItem("control", run.body.content, "bot");
    const value: Content<"control"> = read.is === "read" ? read.value : {};
    const fields = jsonObject(run.body.content) ?? {};
    const held = new AbortController();
    turn.held = held;
    const { panel } = value;
    if (panel !== undefined) {
      void this.#panel(run, channel, thread ?? id, panel, fields, files, held.signal);
      return;
    }
    if (value.do === "open") {
      // From the Files panel it names the place it is about; from a call's line it is in the thread.
      if (fields.about !== undefined)
        void this.#panel(run, channel, thread ?? id, "open", fields, files, held.signal);
      else void this.#openFile(run, channel, value.path, thread);
      return;
    }
    const target = this.#target;
    const place = { channel: toHex(channel), ...(thread !== undefined && { thread }) };
    let done: Promise<SetAnswer | undefined> = Promise.resolve(undefined);
    if (value.do === "stop" && target && thread !== undefined) {
      done = target.stop({ channel: place.channel, thread }).then(() => ({ markdown: "" }));
    } else if (value.do === "set" && target?.set) {
      done = target.set(place, setValues(value), held.signal);
    }
    void this.#answerControl(run, channel, thread, done);
  }

  /** The `control-answer` of a `set` or a `stop`, once the core is done: what is in force, or why not. */
  async #answerControl(
    run: Prompt,
    channel: Bytes,
    thread: string | undefined,
    done: Promise<SetAnswer | undefined>,
  ) {
    let answer: SetAnswer | undefined;
    try {
      answer = await done;
    } catch {
      this.#o.log("relay: the core did not take a control");
    }
    // Stopped: left open, and said not known after the next start.
    if (!this.#target) return;
    const id = toHex(run.ref.device) + toHex(run.ref.name);
    await this.#finish(run, channel, thread ?? id, answer?.markdown ?? NOT_RUN, {
      session: !!thread,
      state: answer && stateOf(answer),
    });
  }

  /**
   * A click on a call's line (design G 3.3): a `control` with `do: "open"` and no `about`, answered with the file, or
   * with the sentence that says why not. It sets no `#latest` and reaches no session or turn: the core reads the file
   * from its state. Beside the queue: a 30 MB read and put holds no later prompt or `/stop`.
   */
  async #openFile(
    run: Prompt,
    channel: Bytes,
    path: string | undefined,
    thread: string | undefined,
  ) {
    const id = toHex(run.ref.device) + toHex(run.ref.name);
    if (thread === undefined) {
      await this.#finish(run, channel, id, texts.OPEN_TOP_LEVEL, { session: false });
      return;
    }
    const target = this.#target;
    let opened: Awaited<ReturnType<NonNullable<ChatInbound["openFile"]>>> | undefined;
    if (target?.openFile && path !== undefined) {
      try {
        const ref = { channel: toHex(channel), thread };
        opened = await target.openFile(ref, path);
      } catch {
        this.#o.log("relay: the core did not open a file");
      }
    }
    if (opened === undefined) {
      await this.#finish(run, channel, thread, NOT_RUN);
    } else if ("refusal" in opened) {
      await this.#finish(run, channel, thread, opened.refusal);
    } else {
      await this.#finish(run, channel, thread, "", { file: opened });
    }
  }

  /**
   * A panel request (design 4): the files of a folder, or one file to open, of the channel and thread
   * `about` names, which the core serves from its own record of them, never from the channel the request
   * came in. `card` is the module's own (bot card design), with the request's file. The answer is the
   * request's `control-answer` with the result as one blob, or a sentence and no blob. It reaches no session or
   * turn, and a panel the bot does not serve is a refusal.
   */
  async #panel(
    run: Prompt,
    channel: Bytes,
    thread: string,
    panel: string,
    fields: Record<string, unknown>,
    files: Bytes[],
    signal: AbortSignal,
  ) {
    const target = this.#target;
    // A second line of defence beside the app's own check of the Panels channel (design 4, R3-6): the
    // list and the files are read in a channel of the owner's alone, whatever the app asked.
    if (!ownerAlone(this.#o.owner, channel)) {
      await this.#finish(run, channel, thread, texts.PANEL_NOT_ALONE, { session: false });
      return;
    }
    const asked = panelAbout(fields.about);
    const { text, path } = fields;
    const issue = panel === "issue" ? issueOf(fields) : undefined;
    const item = panel === "github-item" ? itemOf(fields) : undefined;
    let answer:
      | Awaited<ReturnType<NonNullable<ChatInbound["panelOpen"]>>>
      | Blob
      | FilesPanel
      | GithubPanel
      | GithubCommitDetail
      | GithubItemDetail
      | IssueTemplates
      | CreatedIssue
      | UpdatesPanel
      | UpdateAnswer
      | AgentPanel
      | undefined;
    try {
      if (panel === "updates") {
        // The bot's own state, not a channel's: it takes no `about`, so it is served before that test.
        if (target?.panelUpdates) answer = await target.panelUpdates();
      } else if (panel === "usage") {
        // The bot's own too. The blob is the content of a `usage` item, encoded as its writer encodes it.
        if (target?.panelUsage) {
          const usage = await target.panelUsage();
          if ("refusal" in usage) answer = usage;
          else {
            const content = usageContent(usage);
            answer =
              content === undefined
                ? { refusal: texts.USAGE_UNREADABLE }
                : { name: "usage.json", title: "usage", content: Buffer.from(content) };
          }
        }
      } else if (panel === "card") {
        // The bot's own too, and applied before the first await: requests apply in the order read.
        const request = readCardRequest(fields, files);
        const held = request && this.#o.card(request);
        answer = held
          ? { name: "card.json", title: "card", content: Buffer.from(JSON.stringify(held)) }
          : { refusal: texts.CARD_REFUSED };
      } else if (panel === "update") {
        // Installing is the bot's too. `expect` is the version the app showed: a request without a text one is asked as none.
        if (target?.panelUpdate) {
          answer = await target.panelUpdate(
            typeof fields.expect === "string" ? fields.expect : null,
            // An app from before the question sends no `restart`, and waits (#632).
            fields.restart === "now" ? "now" : "wait",
            signal,
          );
        }
      } else if (!asked) {
        answer = { refusal: texts.PANEL_NO_FOLDER };
      } else if (panel === "word" && target?.panelWord && typeof text === "string") {
        // The core takes the words that only answer with a text, and no other line (`/bypass on`).
        const got = await target.panelWord(asked, text, signal);
        answer = got && { name: "word.md", title: "word", content: Buffer.from(got.markdown) };
      } else if (panel === "files" && target?.panelFiles) {
        answer = await target.panelFiles(asked);
      } else if (panel === "open" && target?.panelOpen && typeof path === "string") {
        answer = await target.panelOpen(asked, path);
      } else if (panel === "github" && target?.panelGithub) {
        answer = await target.panelGithub(asked);
      } else if (panel === "issue-templates" && target?.panelIssueTemplates) {
        answer = await target.panelIssueTemplates(asked);
      } else if (panel === "issue" && target?.panelIssue && issue) {
        answer = await target.panelIssue(asked, issue, signal);
      } else if (panel === "commit" && target?.panelCommit && typeof fields.sha === "string") {
        answer = await target.panelCommit(asked, fields.sha);
      } else if (panel === "agent" && target?.panelAgent && typeof fields.run === "string") {
        const got = await this.#held(run, channel, target, asked, fields, signal);
        if (got === undefined) return;
        answer = got;
      } else if (panel === "github-item" && target?.panelGithubItem && item) {
        answer = await target.panelGithubItem(asked, item.kind, item.number);
      }
    } catch {
      this.#o.log("relay: the core did not serve a panel");
    }
    if (answer === undefined) {
      await this.#finish(run, channel, thread, NOT_RUN, { session: false });
    } else if ("refusal" in answer) {
      await this.#finish(run, channel, thread, answer.refusal, { session: false });
    } else {
      const blob: Blob =
        "content" in answer
          ? answer
          : {
              // Of a repository on no known code host, the lists are its commits alone.
              name: "host" in answer && answer.host === null ? COMMITS_BLOB : `${panel}.json`,
              title: panel,
              content: Buffer.from(
                JSON.stringify(
                  (panel === "updates" || panel === "update") && "jobs" in answer
                    ? relaysOf(answer)
                    : answer,
                ),
              ),
            };
      // The Panels channel holds no session, whatever the answer: the app draws a message.
      await this.#finish(run, channel, thread, "", { session: false, file: blob, panel });
    }
  }

  /**
   * The subagent's transcript `fields` name, which the core holds until it has something new to say. Undefined
   * when there is no one to answer: the request was deleted, its device removed, or the bot stops
   * (the next start then says it cut, and the app asks again). The channel's members are judged
   * again, the request having waited as long as the transcript stayed the same.
   */
  async #held(
    run: Prompt,
    channel: Bytes,
    target: ChatInbound,
    about: PanelAbout,
    fields: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    const request = {
      run: fields.run as string,
      have: typeof fields.have === "string" ? fields.have : null,
      asker: toHex(run.ref.device),
    };
    const answer = await target.panelAgent?.(about, request, signal);
    if (signal.aborted || !this.#target) return undefined;
    if (answer === undefined || ownerAlone(this.#o.owner, channel)) return answer;
    return { refusal: texts.PANEL_NOT_ALONE };
  }

  /**
   * The item that closes the turn of a prompt the bot handed on (messages design 5): once queued, the prompt
   * is done. A turn that wrote a text ends with a `closing` message, of its texts and then `markdown` (what the
   * bot itself says of a prompt it did not run), one that wrote none with `ended`; a control with a
   * `control-answer` of `markdown` and `state`. `session`: false writes `"session": false`, for a top-level prompt
   * whose thread holds no session (a word, a refusal, a prompt the bot did not run), which the app draws as a message.
   * `file`: the answer carries it as its one blob and its `modified`, and a relay that refuses it answers with
   * `SHARE_REFUSED` instead (design G 3.3).
   */
  async #finish(
    run: Pick<Prompt, "ref" | "control">,
    channel: Bytes,
    thread: string,
    markdown: string,
    { session = true, file, panel, state }: Closing = {},
  ): Promise<void> {
    // One closing item per prompt: the first of the core's done, a refusal and a failure wins.
    const key = refKey(run.ref);
    if (this.#answered.has(key)) return;
    this.#answered.add(key);
    this.#writing.add(key);
    this.#turns.delete(key);
    const start = this.#reader.turn(run.ref)?.start;
    if (!start) {
      // Its start is not in the sequence: there is no turn to close.
      this.#reader.answered(run.ref);
      this.#writing.delete(key);
      await this.#persist().catch(this.#stored);
      return;
    }
    const control = run.control === true;
    const written = this.#replies.get(key);
    const said = [...(written?.whole ?? []), markdown].filter((text) => text !== "");
    // A closing message with no piece of this run before it is drawn as a row of the thread (the click's is not): it is named, so the tracker finds it read back.
    const row =
      !file && !control && !written?.added && said.length > 0
        ? this.#o.platform.random(16)
        : undefined;
    const at = { channel: toHex(channel), thread };
    // The closing item and the decision are one write: a crash between them would leave an answered prompt undecided.
    const also = (lists: Appending) => {
      this.#reader.answered(run.ref);
      lists.decide(this.#reader.changes);
      if (row) this.#o.order.queued(at, row);
    };
    const item = (end: Pick<Draft, "type" | "topic" | "closes" | "content">): Draft => ({
      ...end,
      re: start,
      name: row,
      thread: referenceOf(thread),
    });
    const answer = (text: string, extra: Content<"control-answer"> = {}, withSession = session) =>
      item({
        ...head("control-answer"),
        content: writeItem("control-answer", {
          markdown: text,
          ...extra,
          ...(withSession ? {} : { session: false }),
        }),
      });
    const failed = (e: Error) => {
      this.#stored(e);
      return false;
    };
    let sent: FileSent = "not-queued";
    if (file) {
      const draft = {
        ...answer("", {
          ...(panel === undefined ? {} : { panel }),
          ...(file.modified === undefined ? {} : { modified: file.modified }),
        }),
        files: [{ bytes: file.content, type: "application/octet-stream", name: file.name }],
      };
      sent = await this.#o.outbox
        .queueFile(channel, draft, also)
        .catch((e: Error) => (failed(e), "not-queued" as const));
      if (sent !== "queued") {
        const code = sent === "too-large" ? 8 : sent === "refused" ? 0 : undefined;
        const text = isListPanel(panel)
          ? this.#o.outbox.listRefusedText(code, panel, file.name)
          : refusedText(file.title, code);
        // A panel's refusal holds no session, as the others do; a click's holds the thread's.
        sent = (await this.#o.outbox
          .queue(channel, answer(text, {}, session && panel === undefined), also)
          .catch(failed))
          ? "queued"
          : "not-queued";
      }
    } else {
      const draft = control
        ? answer(markdown, state)
        : item(turnEndDraft(said, session ? {} : { session: false }));
      sent = (await this.#o.outbox.queue(channel, draft, also).catch(failed))
        ? "queued"
        : "not-queued";
    }
    const queued = sent === "queued";
    this.#writing.delete(key);
    if (queued) written?.release();
    if (!queued) {
      if (row) this.#o.order.refused(at, row);
      this.#answered.delete(key); // nothing is claimed of an item that was not queued
      this.#o.log("relay: a message was not queued");
    }
  }

  /**
   * A decision (messages design 5): a well-formed answer of the waiting request's type goes to the core,
   * which says false for a request no longer waiting and tells the owner itself (seam). Any other does
   * nothing and says nothing; a malformed one leaves the request waiting, and a throw of the core keeps it
   * too, so that a correct retry can still arrive.
   *
   * A decision the core takes ends the request as answered, which the app reads as what was decided, whatever the
   * core then does with its message (messages design 5). A terminal's question ends as the sentence the core puts
   * in its place.
   */
  async #answer(
    answers: Reference,
    channel: Bytes,
    body: Record<string, unknown> | undefined,
  ): Promise<void> {
    const key = refKey(answers);
    const request = this.waiting.get(key);
    // A decision answers its request where the request is.
    if (request?.ref.channel !== toHex(channel) || this.#answering.has(key)) return;
    const answer = answerOf(body?.answer, request);
    const target = this.#target;
    if (!answer || !target) {
      this.#o.log("relay: a reply was not handed on");
      return;
    }
    this.#answering.set(key, false);
    let taken = false;
    try {
      taken = await target.answer(request.ref, request.requestId, answer, null);
      this.end(answers.name);
    } catch {
      this.#o.log("relay: a reply was not handed on");
    } finally {
      const answered = taken && request.type !== "terminal";
      // Not taken, a request the core took back meanwhile is withdrawn, as it would have been.
      if (answered || this.#answering.get(key)) {
        const queued = await this.#put(fromHex(request.ref.channel), {
          ...head("outcome"),
          re: { device: this.#o.self, name: answers.name },
          thread: referenceOf(request.ref.thread),
          content: writeItem("outcome", answered ? { answered: true } : { withdrawn: true }),
        });
        if (queued && answered) this.#decided.add(key);
      }
      this.#answering.delete(key);
    }
  }
}
