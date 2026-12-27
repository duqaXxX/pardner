/**
 * What reaches the core from the relay (design 3.7): each message of the reading goes through the
 * bot's `BotReader`, which holds security design 5.8; a prompt becomes `ChatInbound.message`, and a
 * reply of the owner's to a request becomes `ChatInbound.answer`. The reader's notices (start, cut,
 * not read) are queued in the outbox, and its decisions are stored before anything is handed on.
 */

import type { ImageLimits, PromptContent } from "../../agent/seam.ts";
import { texts } from "../../core/port.ts";
import { BotReader, type Notice, type Prompt } from "../../protocol/bot-reader.ts";
import { defaultsOf, startOf } from "../../protocol/bot-state.ts";
import { ascii, bytesEqual, jsonObject } from "../../protocol/bytes.ts";
import { activeDevices, idKey, type LoggedEntry } from "../../protocol/device-log.ts";
import { refKey } from "../../protocol/device-reader.ts";
import {
  type FieldSlot,
  fieldSlot,
  readField,
  settingsOf,
  type WorkField,
} from "../../protocol/fields.ts";
import { SEAL_OVERHEAD } from "../../protocol/files.ts";
import {
  KIND_ANSWER,
  KIND_EDIT,
  KIND_PROMPT,
  KIND_REPLY,
  KIND_REQUEST,
  KIND_START,
  KIND_TEXT,
} from "../../protocol/kinds.ts";
import {
  answerName,
  type Message,
  type MessageFile,
  openMessage,
  type Reference,
} from "../../protocol/messages.ts";
import type { Draft, Run } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { ProfileCard } from "../../protocol/profile.ts";
import type { Out } from "../../protocol/reading.ts";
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
  TakenUp,
  ThreadRef,
  ThreadSettings,
  UpdateAnswer,
  UpdatesPanel,
} from "../seam.ts";
import { attach, imagePositions } from "./attachments.ts";
import { usageContent } from "./bot-state.ts";
import { type CardRequest, readCardRequest } from "./card.ts";
import { fromHex, idOf, referenceOf, toHex } from "./hex.ts";
import { fitLine, type Line, REQUEST_ROOM } from "./line.ts";
import type { Order } from "./order.ts";
import { COMMITS_BLOB, type FileSent, isListPanel, type Outbox, refusedText } from "./outbox.ts";
import type { Appending, Store } from "./store.ts";
import { type Owner, ownerAlone } from "./turn-end.ts";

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
  /** It went to `target.message`: a panel or `/open` request, which has no session, did not. */
  core?: true;
  /** A panel request that waits for something to say (`#held`): aborted when it is dropped. */
  held?: AbortController;
}

/** The message the bot waits to read, and the blobs of it it holds, by hex id: `"gone"` is one the relay did not give (design 3.3). */
interface Wait {
  out: MessageOut;
  held: Map<string, Bytes | "gone">;
}

/** What the app writes before the path in the text of a click (design G 3.3). */
const OPEN_WORD = "/open ";

/** What a panel's answer holds: a file's name and bytes, and its change time when it is a file the owner opens. */
interface Blob {
  readonly name: string;
  readonly title: string;
  readonly content: Buffer;
  readonly modified?: number;
}

/** A channel id as a panel request writes it: hex, in whole bytes. */
const ASKED = /^(?:[0-9a-f]{2})+$/;

/** The longest `about.repository` a panel request may name: a folder's name. */
const REPOSITORY_LIMIT = 255;

/** What the app reads on a line the bot closed after its own restart. */
const STOPPED = "Stopped: the bot restarted";

/** What the app reads for a prompt the bot could not hand on. */
const NOT_RUN = "The bot did not run this prompt.";

const record = (value: unknown): Record<string, unknown> | undefined =>
  isRecord(value) ? value : undefined;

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
function issueOf(fields: Record<string, unknown>) {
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
function itemOf(
  fields: Record<string, unknown>,
): { kind: "issue" | "pull"; number: number } | undefined {
  const { item, number } = fields;
  if (item !== "issue" && item !== "pull") return undefined;
  return isPositiveInteger(number) ? { kind: item, number } : undefined;
}

/** Every type of an answer: a record, so that a type added to the seam's union stops the build here. */
const TYPES: Record<OwnerAnswer["type"], true> = {
  permission: true,
  question: true,
  hold: true,
  shell: true,
  terminal: true,
};

const strings = (value: unknown) =>
  record(value) !== undefined && Object.values(value as object).every((v) => typeof v === "string");

/**
 * The owner's answer, field by field as the seam's union has it, or `undefined`: the core reads these
 * fields without checking their types, so a wrong one is never passed on.
 */
function answerOf(value: unknown, request: Waiting): OwnerAnswer | undefined {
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
  if (answers === undefined || (answers !== null && !each) || !strings(a.notes)) return undefined;
  // The agent matches answers to questions by their text: a key that names none is the app's, never passed on.
  // A skip answers none, so it has no note; a note is for an answered question (seam). An answer names one at least.
  if (request.type !== "question") return undefined;
  const texts = request.questions;
  const keys = answers ? Object.keys(answers) : [];
  if (answers && keys.length === 0) return undefined;
  if (!keys.every((k) => texts.includes(k))) return undefined;
  if (!Object.keys(a.notes as object).every((k) => keys.includes(k))) return undefined;
  return { type: "question", answers: answers as never, notes: a.notes as Record<string, string> };
}

export class Inbound {
  /**
   * The requests waiting for an answer, by the request's `refKey`: those asked in this run, and after a
   * restart those rebuilt from the bot's own kind 9 read back (`#ownRequest`).
   */
  readonly waiting = new Map<string, Waiting>();
  /** The text name (hex) of every line this process wrote, added before its text is queued, never dropped: the bot closes no line of these. */
  readonly mine = new Set<string>();
  /** The requests this process saw withdrawn, rewritten or answered: a read-back never brings one back. */
  readonly #ended = new Set<string>();
  #o: InboundOptions;
  #reader: BotReader;
  #target: ChatInbound | undefined;
  #inOrder = serial(); // what reaches the core one step after another: deletions, hand-ons, lost plan modes
  #wait: Wait | undefined; // the message whose blob is fetched: the Outs behind it wait in `#behind`, taken in the Reading's order once it is read
  #behind: Out[] = [];
  #released: (() => void)[] = []; // what `settled` left to be woken by the next Out taken
  readonly #taking = new Map<string, Promise<unknown>>(); // by the request answered: its replies from their start read back to the end of `#answer`; none rejects
  #latest = new Map<string, Reference>(); // the latest prompt handed on in each channel's thread, for a request to name
  #channels = new Map<string, Bytes>(); // the channel of each prompt or reply read, for the notices of `caughtUp`
  #replies = new Map<string, { name: Bytes; text: string }>(); // by prompt: its answer's name and the text of its replies
  #answered = new Set<string>(); // the prompts of this process that have their answer queued
  #turns = new Map<string, Turn>(); // the prompts handed on and not answered: the turns a deletion may touch, with the thread each is in
  #closing = new Map<string, Promise<void>>(); // `channel/thread` -> the core's close for a deletion or a removal's stop, which a prompt or reply into the thread waits for
  #byDevice = new Map<string, Set<string>>(); // a sender's hex id -> the `channel/thread` it handed a prompt to the core in, in this process: what a removal stops, kept after the answer (a background task outlives its turn)
  #caughtUp = false; // the core was told that what was written while the bot was away is read
  #readBack = false; // a first rest since the start or the last changed incarnation: the bot's own messages are read back whole
  /** Told at each first rest; `retold` when the core is told of this one too (`caughtUp`), which it is once in a run. */
  onReadBack: (retold: boolean) => void = () => {};
  #stopped: ((ref: ThreadRef) => Promise<void>) | undefined; // the provider's line for a thread a removal stopped
  // The bot's own lines read back that are still open, by the text's name: its channel and the newest body read.
  #lines = new Map<
    string,
    { channel: Bytes; name: Bytes; thread: Reference | undefined; body: Record<string, unknown> }
  >();
  /**
   * The newest `settings` of the bot's own texts read back, and of its settings fields (thread fields design 5), by
   * thread, until the run's first rest tells the core of those left in plan mode. Null from then on, a new
   * incarnation included: what is read later is this run's.
   */
  #plans: Map<string, { ref: ThreadRef; text?: ReadBack; field?: ReadBack }> | null = new Map();
  /** By thread, the newest `work` field of the bot's own read back: what the thread was last said to have done (code host design 5.4). */
  readonly #works = new Map<string, { value: WorkField; position: number }>();
  /** `#works` as the last whole read-back left it, while a changed incarnation is read again; empty otherwise. */
  #worksBefore = new Map<string, { value: WorkField; position: number }>();

  constructor(options: InboundOptions) {
    this.#o = options;
    this.#reader = new BotReader(
      options.platform,
      options.self,
      options.store.saved.incarnation ?? new Uint8Array(16),
      options.run,
      options.store.lists.decided,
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
   * What the replies written for `prompt` add up to: the name of its answer, which each part names,
   * derived from the prompt so that the relay and every device tie a part to it before the answer is
   * placed (deletion design 3.2), and their whole text, which the answer holds (3.8).
   */
  replyOf(prompt: Reference): { name: Bytes; text: string } {
    const key = refKey(prompt);
    let reply = this.#replies.get(key);
    if (!reply) {
      reply = { name: answerName(this.#o.platform, prompt), text: "" };
      this.#replies.set(key, reply);
    }
    return reply;
  }

  /** Whether `prompt` has its answer queued or being queued: a reply's text after it is a text of the thread's, not a part. */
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
    const key = refKey({ device: this.#o.self, name });
    this.waiting.delete(key);
    this.#ended.add(key);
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
    if (out.do === "incarnation") {
      // A redial under the same incarnation reads on from the cursor: what is in flight stays (reading.ts, #serve).
      if (out.first || out.changed) this.#reader.newIncarnation(out.incarnation);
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
    } else if (out.do === "rest") {
      if (out.first) {
        this.#queue(undefined, this.#reader.caughtUp());
        this.#tellPlans();
        const retold = this.#tellCaughtUp();
        this.#readBack = true;
        this.#worksBefore.clear();
        this.onReadBack(retold);
      }
      this.#channels.clear();
      this.#closeLines();
    } else if (out.do === "message") {
      const { message, place, position } = out;
      const h = message.header;
      // A field message of the bot's own is no request's end and no line: its settings and its work are read.
      const slot =
        bytesEqual(h.sender, this.#o.self) && h.kind === KIND_EDIT
          ? fieldSlot(this.#o.platform, h)
          : undefined;
      if (slot !== undefined) this.#ownField(message, slot, place.key, position);
      else {
        if (bytesEqual(h.sender, this.#o.self) && (h.kind === KIND_REQUEST || h.kind === KIND_EDIT))
          this.#ownRequest(message, place.key);
        if (bytesEqual(h.sender, this.#o.self) && (h.kind === KIND_TEXT || h.kind === KIND_EDIT))
          this.#ownLine(message, place.key, position);
      }
      this.#read(out, new Map());
    }
  }

  /**
   * Reads a message with the blobs held of it. One it lacks is fetched and the message read again, until the step is
   * not a `wait`: the reader decides nothing meanwhile, and a prompt is handed on only when every file is held or gone.
   */
  #read(out: MessageOut, held: Wait["held"]): void {
    const { message, place } = out;
    const h = message.header;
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
    if (h.kind === KIND_PROMPT || h.kind === KIND_REPLY)
      this.#channels.set(refKey({ device: h.sender, name: h.name }), h.channel);
    this.#queue(h.channel, step.notices);
    if (!step.run) return;
    const run = step.run;
    // Stored before it is handed on: a crash after the hand-on is then read as a cut, never run again (5.8, condition 5).
    // A write that fails hands nothing on: the prompt is said cut after a restart (SD 5.8).
    let answered: Promise<void> | undefined; // what a reply still does beside the queue
    const handed = this.#inOrder(() =>
      this.#persist().then(() => {
        answered = this.#handOn(run, h.channel);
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
    this.#wake();
  }

  /**
   * The bot's own request read back: after a restart it is what a reply to it needs to reach the core,
   * which answers false for it. An edit of one (a withdrawal or a rewrite) ends the wait. The requestId
   * is the message's name, which no live request has.
   */
  #ownRequest(message: Message, key: Bytes | undefined): void {
    const h = message.header;
    if (h.kind === KIND_EDIT) {
      if (!h.re) return;
      // A line's edit names a line's text, never a request: it keeps no key in `#ended` (turn work design, T2).
      const edit = key ? openMessage(this.#o.platform, key, message) : undefined;
      if (edit?.ok && jsonObject(edit.value.content)?.task !== undefined) return;
      this.end(h.re.name);
      return;
    }
    const at = refKey({ device: this.#o.self, name: h.name });
    if (this.waiting.has(at) || this.#ended.has(at)) return;
    const opened = key ? openMessage(this.#o.platform, key, message) : undefined;
    const body = opened?.ok ? jsonObject(opened.value.content) : undefined;
    const type = record(body?.request)?.type;
    if (!body || !h.thread || typeof type !== "string" || !Object.hasOwn(TYPES, type)) return;
    const base = {
      requestId: toHex(h.name),
      ref: { channel: toHex(h.channel), thread: idOf(h.thread) },
    };
    if (type === "question") {
      const questions = questionsOf(body.request);
      // A question request whose texts cannot be read waits for nothing: no answer could be checked.
      if (questions) this.waiting.set(at, { ...base, type, questions });
      return;
    }
    this.waiting.set(at, { ...base, type: type as Exclude<OwnerAnswer["type"], "question"> });
  }

  /**
   * The bot's own line read back (a text with `say` task, or an edit with a `task`): the newest body is kept by the
   * text's name unless this process wrote it, and a line read closed leaves. Nothing is stored (turn work C2, 3.4).
   */
  #ownLine(message: Message, key: Bytes | undefined, position: number): void {
    const h = message.header;
    const name = h.kind === KIND_EDIT ? h.re?.name : h.name;
    if (!name || this.mine.has(toHex(name))) return;
    const opened = key ? openMessage(this.#o.platform, key, message) : undefined;
    const body = opened?.ok ? jsonObject(opened.value.content) : undefined;
    if (h.kind === KIND_TEXT) this.#ownSettings(h, body, position);
    const line = record(body?.task);
    if (!body || !line || (h.kind === KIND_TEXT ? body.say !== "task" : false)) return;
    if (line.status === "pending" || line.status === "in_progress")
      this.#lines.set(toHex(name), { channel: h.channel, name, thread: h.thread, body });
    else this.#lines.delete(toHex(name));
  }

  /** A text of the bot's own read back: the settings it carries are its thread's newest so far (#514). */
  #ownSettings(
    h: Message["header"],
    body: Record<string, unknown> | undefined,
    position: number,
  ): void {
    const settings = settingsOf(body?.settings);
    if (settings) this.#plan(h, { text: { settings, position } });
  }

  /**
   * A field message of the bot's own read back: a settings field's value is its thread's newest settings field so far, a work
   * field's its newest work.
   */
  #ownField(message: Message, slot: FieldSlot, key: Bytes | undefined, position: number): void {
    if (slot !== "work" && (slot !== "settings" || !this.#plans)) return;
    const opened = key ? openMessage(this.#o.platform, key, message) : undefined;
    const read = opened?.ok ? readField(slot, opened.value.content) : undefined;
    const h = message.header;
    if (!read?.ok || !h.thread) return;
    if (read.value.slot === "settings") {
      this.#plan(h, { field: { settings: read.value.settings as ThreadSettings, position } });
    } else if (read.value.slot === "work") {
      const at = `${toHex(h.channel)}/${idOf(h.thread)}`;
      const held = this.#works.get(at);
      if (held === undefined || position > held.position) {
        this.#works.set(at, { value: read.value, position });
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
    this.#inOrder(async () => this.#target?.caughtUp?.()).catch(() =>
      this.#o.log("relay: the core did not take up what a restart cut"),
    );
    return true;
  }

  /** The devices whose prompts made `ref`'s thread work in this run, by hex id (`ChatProvider.origins`). */
  origins(ref: ThreadRef): string[] {
    const where = `${ref.channel}/${ref.thread}`;
    return [...this.#byDevice].filter(([, sent]) => sent.has(where)).map(([device]) => device);
  }

  /**
   * As `ChatProvider.resume`: takes up again the prompts a restart cut, unless the owner deleted one
   * of them or a device that made the thread work is no longer active in the owner's device log, as
   * read now (SD 5.8, condition 3). It waits for nothing, so a removal or a deletion read next finds
   * the prompts and the devices where a hand-on puts them.
   */
  resume(ref: ThreadRef, prompts: readonly string[], origins: readonly string[]): TakenUp {
    const channel = fromHex(ref.channel);
    const runs = prompts.flatMap((id) => {
      const reference = referenceOf(id);
      if (!reference) return [];
      const thread = id === ref.thread ? undefined : referenceOf(ref.thread);
      return [{ channel, ref: reference, thread }];
    });
    if (runs.some((run) => this.#covers(run, channel))) return { refused: "deleted" };
    if (origins.length === 0 || !this.#o.devices) return { refused: "no-device" };
    const active = activeDevices(this.#o.platform, this.#o.devices());
    if (!origins.every((device) => active.has(idKey(fromHex(device)))))
      return { refused: "removed-device" };
    const where = `${ref.channel}/${ref.thread}`;
    for (const run of runs) {
      this.#turns.set(refKey(run.ref), {
        channel,
        thread: ref.thread,
        ref: run.ref,
        root: run.thread,
        core: true,
      });
      this.#latest.set(where, run.ref);
    }
    for (const device of origins) this.#register(device, where);
    return {
      handled: (answer) => {
        if (!this.#target) return;
        for (const run of runs) {
          this.#turns.delete(refKey(run.ref));
          // The empty answer that closes a prompt: it wins over the cut the app was told, and has the name
          // the parts written before the restart carry, which is how the app knows the reply it closes.
          if (answer) {
            const prompt = { ref: run.ref, body: { content: "{}" } };
            const { name, text } = this.replyOf(run.ref);
            this.#replies.delete(refKey(run.ref));
            void this.#finish(prompt, channel, ref.thread, text, name);
          }
        }
      },
    };
  }

  /**
   * At each rest of the reading every line a dead process left open is closed, as last read: its end, if it
   * came, was read before the rest. The line leaves the map once queued; one that does not fit the room a line
   * write keeps, or that the outbox refuses, stays for the next rest.
   */
  #closeLines(): void {
    for (const [at, held] of this.#lines) {
      const { channel, name, thread, body } = held;
      const task = { ...record(body.task), status: "error", output: STOPPED, details: null };
      const content = fitLine({}, task as Line, REQUEST_ROOM);
      if (content === undefined) continue;
      this.#lines.delete(at); // not queued twice by a rest that comes before the write is answered
      void this.#put(channel, {
        kind: KIND_EDIT,
        re: { device: this.#o.self, name },
        thread,
        content,
      }).then((queued) => {
        if (!queued && !this.#lines.has(at)) this.#lines.set(at, held);
      });
    }
  }

  #stored = (e: Error) => this.#o.log(`relay: the store did not write: ${e.message}`);

  #persist(): Promise<void> {
    return this.#o.store.change((_, lists) => lists.decide(this.#reader.changes));
  }

  #queue(channel: Bytes | undefined, notices: Notice[]): void {
    for (const n of notices) {
      const to = channel ?? this.#channels.get(refKey(n.re));
      if (to)
        this.#put(to, {
          kind: n.kind,
          re: n.re,
          thread: n.thread,
          name: n.name,
          content: n.why ? JSON.stringify({ why: n.why }) : "{}",
        });
      else this.#o.log("relay: a notice had no channel");
    }
    if (notices.some((n) => n.kind !== KIND_START)) this.#persist().catch(this.#stored); // a start is stored when it is read back
  }

  /**
   * A deletion read (design 3.7): the sessions whose turn it covers (the prompt, its answer or an open request, or
   * the thread's root), and the threads and channels it deletes, are told to the core, which closes them silently
   * and forgets what it keeps. The queue keeps this step behind the hand-ons already queued; it holds only the part
   * that must be in order (what the deletion touches, what the bot forgets), and the close runs beside it, so that
   * no prompt of another thread waits on a session that is slow to close. A prompt of a thread that stays and whose
   * turn the close cuts is said cut, as a restart's would be, and never answered: its answer would quote what the
   * close dropped. A prompt or reply into a thread whose close runs waits for it (`#handOn`).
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
    const cut: { ref: Reference; root: Reference | undefined }[] = [];
    for (const [key, t] of this.#turns) {
      if (!over(t.channel, t.thread)) continue;
      t.held?.abort();
      this.#turns.delete(key);
      const held = { sender: t.ref.device, name: t.ref.name };
      if (!this.#o.outbox.covers(channel, held, referenceOf(t.thread))) cut.push(t);
    }
    for (const { ref, root } of cut) {
      this.#answered.add(refKey(ref)); // the core's `handled` writes no answer
      this.#replies.delete(refKey(ref));
      this.#queue(channel, this.#reader.cutNow(ref, root));
    }
    for (const [key, w] of [...this.waiting])
      if (over(w.ref.channel, w.ref.thread)) this.end(this.#nameOf(key));
    for (const [device, sent] of this.#byDevice) {
      for (const key of sent) {
        const slash = key.indexOf("/");
        if (over(key.slice(0, slash), key.slice(slash + 1))) this.#unregister(device, key);
      }
    }
    const keys = [...ended].map((thread) => `${at}/${thread}`);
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
   * on is said not read (`BotReader.removed`), and what they handed on is stopped (SD 5.8 condition 3, design of
   * 2026-12-22, M2). Not in the queue, as `#deleted`'s close is not: no channel's hand-ons wait behind an interrupt.
   * `#gone`, set here before any hand-on of the queue runs, makes `#handOn` refuse what is still waiting there.
   * Each thread the devices touched is stopped and closed once, whatever the number of devices that shared it, and
   * is registered in `#closing`, so that a prompt of an active device that arrives meanwhile waits and goes to the
   * next session. A removal read again (a new incarnation rewinds the reading) stops nothing: `removed` returns no
   * device it already holds.
   */
  #removed(out: Extract<Out, { do: "removed" }>): void {
    const { devices, refused } = this.#reader.removed(out.devices);
    for (const { channel, notices } of refused) this.#queue(channel, notices);
    const gone = (device: Bytes) => devices.some((d) => bytesEqual(d, device));
    for (const [key, turn] of this.#turns) {
      if (!(turn.core || turn.held) || !gone(turn.ref.device)) continue;
      turn.held?.abort();
      this.#turns.delete(key);
      this.#answered.add(key); // the core's `handled` writes no answer
      this.#replies.delete(key);
      this.#queue(turn.channel, this.#reader.cutNow(turn.ref, turn.root, "removed"));
    }
    const threads = new Set<string>();
    for (const device of devices) {
      for (const thread of this.#byDevice.get(toHex(device)) ?? []) threads.add(thread);
    }
    // The devices leave a thread once its stop returned: a restart that cuts the removal still marks
    // the thread as theirs, and `resume` then refuses it.
    const leave = (thread: string) => {
      for (const device of devices) this.#unregister(toHex(device), thread);
    };
    const target = this.#target;
    if (!target) return;
    for (const key of threads) {
      const slash = key.indexOf("/");
      const ref = { channel: key.slice(0, slash), thread: key.slice(slash + 1) };
      const earlier = this.#closing.get(key); // a deletion's close or an earlier stop of the thread: never rejects
      const stop: Promise<void> = (async () => {
        await earlier;
        try {
          if (await target.stop(ref, { quiet: true, close: true })) await this.#stopped?.(ref);
        } catch {
          this.#o.log("relay: the core did not take the stop of a removal");
        }
        leave(key);
      })().finally(() => {
        if (this.#closing.get(key) === stop) this.#closing.delete(key);
      });
      this.#closing.set(key, stop);
    }
  }

  /** Records that `device` (hex id) made the thread `where` (`channel/thread`) work (`#byDevice`). */
  #register(device: string, where: string): void {
    const sent = this.#byDevice.get(device) ?? new Set<string>();
    this.#byDevice.set(device, sent.add(where));
  }

  /** Takes `where` from `device`'s threads; a device with none left leaves `#byDevice`. */
  #unregister(device: string, where: string): void {
    const sent = this.#byDevice.get(device);
    sent?.delete(where);
    if (sent?.size === 0) this.#byDevice.delete(device);
  }

  /** The name of the request a `waiting` key holds: the key is the bot's device and the name, each as `refKey` writes it. */
  #nameOf(key: string): Bytes {
    return ascii(key.slice(this.#o.self.length));
  }

  /** The threads of `channel` whose session works on what a deletion covers: a prompt handed on and not answered or its answer, or a request waiting for the owner. */
  #touched(channel: Bytes): ThreadRef[] {
    const at = toHex(channel);
    const answer = (t: { ref: Reference }) => ({
      sender: this.#o.self,
      name: answerName(this.#o.platform, t.ref),
    });
    const turns = [...this.#turns.values()]
      .filter((t) => toHex(t.channel) === at)
      .flatMap((t) => {
        const ref = { channel: at, thread: t.thread };
        return [
          { ref, held: { sender: t.ref.device, name: t.ref.name } }, // its prompt
          { ref, held: answer(t) }, // its answer, being written
        ];
      });
    const requests = [...this.waiting]
      .filter(([, w]) => w.ref.channel === at)
      .map(([key, w]) => ({ ref: w.ref, held: { sender: this.#o.self, name: this.#nameOf(key) } }));
    return [...turns, ...requests]
      .filter(({ ref, held }) => this.#o.outbox.covers(channel, held, referenceOf(ref.thread)))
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
    const refused = this.#reader.refuse(run);
    if (refused) {
      run.files.splice(0);
      this.#queue(channel, refused);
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
    if (run.answers) return this.#answer(run, run.answers, body, channel);
    const turn: Turn = {
      channel,
      thread: thread ?? id,
      ref: run.ref,
      root: run.thread,
    };
    this.#turns.set(refKey(run.ref), turn);
    const target = this.#target;
    if (!target || typeof body?.text !== "string") {
      this.#o.log("relay: a prompt was not handed on");
      void this.#finish(run, channel, thread ?? id, NOT_RUN, undefined, !!thread);
      return;
    }
    const text = body.text;
    // Before `open`: a panel request carries it too, and `#openFile` would not know the word.
    if (body.panel !== undefined) {
      void this.#panel(run, channel, thread ?? id, body.panel, text, body.about, body, held);
      return;
    }
    if (body.open === true) {
      // Beside the queue and never awaited in it: a 30 MB read and put holds no later prompt or `/stop` (G 3.3).
      void this.#openFile(run, channel, text, thread);
      return;
    }
    // The thread's start chosen with the message that opens it: one that is there and does not read is never run with other settings.
    const wire =
      thread === undefined && body.start !== undefined ? defaultsOf(body.start) : undefined;
    // `beside` (#575) is `true` or absent, in a thread too: anything else stops the prompt, as such a start does.
    const badBeside = body.beside !== undefined && body.beside !== true;
    if (badBeside || (thread === undefined && body.start !== undefined && !wire)) {
      this.#o.log("relay: a prompt was not handed on");
      void this.#finish(run, channel, thread ?? id, NOT_RUN, undefined, !!thread);
      return;
    }
    // Past the panel and `/open` branches: what reaches the core's `message` is what a removal stops (`#byDevice`) and cuts (`core`).
    const where = `${toHex(channel)}/${thread ?? id}`;
    this.#latest.set(where, run.ref);
    turn.core = true;
    this.#register(toHex(run.ref.device), where);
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
        if (!this.#target) return;
        const reply = this.#replies.get(refKey(run.ref));
        this.#replies.delete(refKey(run.ref));
        void this.#finish(run, channel, thread ?? id, reply?.text ?? "", reply?.name, session);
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
    // A malformed key is skipped whole: an app that wrote one bad offset cannot be trusted on the others.
    const positions = imagePositions(images, text) ?? [];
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
    await this.#finish(run, channel, thread ?? id, got.refusal, undefined, thread !== undefined);
    return null;
  }

  /**
   * A click on a call's line (design G 3.3): a prompt with `open`, answered with the file, or with the sentence
   * that says why not. It sets no `#latest` and reaches no session or turn: the core reads the file from its state.
   */
  async #openFile(run: Prompt, channel: Bytes, text: string, thread: string | undefined) {
    const id = toHex(run.ref.device) + toHex(run.ref.name);
    if (thread === undefined) {
      await this.#finish(run, channel, id, texts.OPEN_TOP_LEVEL, undefined, false);
      return;
    }
    const target = this.#target;
    let opened: Awaited<ReturnType<NonNullable<ChatInbound["openFile"]>>> | undefined;
    if (target?.openFile && text.startsWith(OPEN_WORD)) {
      try {
        const ref = { channel: toHex(channel), thread };
        opened = await target.openFile(ref, text.slice(OPEN_WORD.length));
      } catch {
        this.#o.log("relay: the core did not open a file");
      }
    }
    if (opened === undefined) {
      await this.#finish(run, channel, thread, NOT_RUN);
    } else if ("refusal" in opened) {
      await this.#finish(run, channel, thread, opened.refusal);
    } else {
      await this.#finish(run, channel, thread, "", undefined, true, opened);
    }
  }

  /**
   * A panel request (design 4): the files of a folder, or one file to open, of the channel and thread
   * `about` names, which the core serves from its own record of them, never from the channel the request
   * came in. `card` is the module's own (bot card design), with the request's file. The answer is the
   * request's kind 5 with the result as one blob, or a sentence and no blob. It reaches no session or
   * turn, and a panel the bot does not serve is a refusal.
   */
  async #panel(
    run: Prompt,
    channel: Bytes,
    thread: string,
    panel: unknown,
    text: string,
    about: unknown,
    fields: Record<string, unknown>,
    files: Bytes[],
  ) {
    const target = this.#target;
    const named = record(about);
    // A second line of defence beside the app's own check of the Panels channel (design 4, R3-6): the
    // list and the files are read in a channel of the owner's alone, whatever the app asked.
    if (!ownerAlone(this.#o.owner, channel)) {
      await this.#finish(run, channel, thread, texts.PANEL_NOT_ALONE, undefined, false);
      return;
    }
    const asked =
      typeof named?.channel === "string" && ASKED.test(named.channel)
        ? {
            channel: named.channel,
            ...(typeof named.thread === "string" && referenceOf(named.thread)
              ? { thread: named.thread }
              : {}),
            ...(typeof named.repository === "string" &&
            named.repository.length > 0 &&
            named.repository.length <= REPOSITORY_LIMIT
              ? { repository: named.repository }
              : {}),
          }
        : undefined;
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
        // The bot's own too. The blob is the content of a kind 18, encoded as its writer encodes it.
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
          );
        }
      } else if (
        !asked ||
        (named?.thread !== undefined && asked.thread === undefined) ||
        (named?.repository !== undefined && asked.repository === undefined)
      ) {
        answer = { refusal: texts.PANEL_NO_FOLDER };
      } else if (panel === "files" && target?.panelFiles) {
        answer = await target.panelFiles(asked);
      } else if (panel === "open" && target?.panelOpen && text.startsWith(OPEN_WORD)) {
        answer = await target.panelOpen(asked, text.slice(OPEN_WORD.length));
      } else if (panel === "github" && target?.panelGithub) {
        answer = await target.panelGithub(asked);
      } else if (panel === "issue-templates" && target?.panelIssueTemplates) {
        answer = await target.panelIssueTemplates(asked);
      } else if (panel === "issue" && target?.panelIssue && issue) {
        answer = await target.panelIssue(asked, issue);
      } else if (panel === "commit" && target?.panelCommit && typeof fields.sha === "string") {
        answer = await target.panelCommit(asked, fields.sha);
      } else if (panel === "agent" && target?.panelAgent && typeof fields.run === "string") {
        const got = await this.#held(run, channel, target, asked, fields.run, fields.have);
        if (got === undefined) return;
        answer = got;
      } else if (panel === "github-item" && target?.panelGithubItem && item) {
        answer = await target.panelGithubItem(asked, item.kind, item.number);
      }
    } catch {
      this.#o.log("relay: the core did not serve a panel");
    }
    if (answer === undefined) {
      await this.#finish(run, channel, thread, NOT_RUN, undefined, false);
    } else if ("refusal" in answer) {
      await this.#finish(run, channel, thread, answer.refusal, undefined, false);
    } else {
      const blob: Blob =
        "content" in answer
          ? answer
          : {
              // Of a repository on no known code host, the lists are its commits alone.
              name:
                "host" in answer && answer.host === null ? COMMITS_BLOB : `${String(panel)}.json`,
              title: String(panel),
              content: Buffer.from(
                JSON.stringify(
                  (panel === "updates" || panel === "update") && "jobs" in answer
                    ? relaysOf(answer)
                    : answer,
                ),
              ),
            };
      // The Panels channel holds no session, whatever the answer: the app draws a message.
      await this.#finish(run, channel, thread, "", undefined, false, blob, String(panel));
    }
  }

  /**
   * A subagent's transcript, which the core holds until it has something new to say. Undefined
   * when there is no one to answer: the request was deleted, its device removed, or the bot stops
   * (the next start then says it cut, and the app asks again). The channel's members are judged
   * again, the request having waited as long as the transcript stayed the same.
   */
  async #held(
    run: Prompt,
    channel: Bytes,
    target: ChatInbound,
    about: PanelAbout,
    followed: string,
    have: unknown,
  ) {
    const held = new AbortController();
    const turn = this.#turns.get(refKey(run.ref));
    if (turn) turn.held = held;
    const request = {
      run: followed,
      have: typeof have === "string" ? have : null,
      asker: toHex(run.ref.device),
    };
    const answer = await target.panelAgent?.(about, request, held.signal);
    if (held.signal.aborted || !this.#target) return undefined;
    if (answer === undefined || ownerAlone(this.#o.owner, channel)) return answer;
    return { refusal: texts.PANEL_NOT_ALONE };
  }

  /**
   * The answer of a message the bot handed on (kind 5, `re` it): once queued, the message is done.
   * `session`: false writes `"session": false`, for a top-level prompt whose thread holds no session
   * (a word, a refusal, a prompt the bot did not run), which the app draws as a message.
   * `file`: the click's answer carries it as its one blob and its `modified`, and a relay that refuses it
   * answers with `SHARE_REFUSED` instead (design G 3.3). It names no answer, so no name is in the outbox twice.
   */
  async #finish(
    run: Pick<Prompt, "ref" | "answers"> & { body: Pick<Prompt["body"], "content"> },
    channel: Bytes,
    thread: string,
    markdown: string,
    name?: Bytes,
    session = true,
    file?: Blob,
    panel?: string,
  ): Promise<void> {
    // One answer per prompt (3.8): the first of the core's done, a refusal and a failure wins.
    const key = refKey(run.ref);
    if (this.#answered.has(key)) return;
    this.#answered.add(key);
    this.#turns.delete(key);
    // An answer with text and no part is drawn as a row of the thread (the click's and a request reply's are not): it is named, so the tracker finds it read back.
    const request = jsonObject(run.body.content);
    const row =
      !file &&
      !name &&
      markdown !== "" &&
      !run.answers &&
      request?.open !== true &&
      request?.panel === undefined
        ? this.#o.platform.random(16)
        : undefined;
    const at = { channel: toHex(channel), thread };
    // The answer and the decision are one write: a crash between them would leave an answered prompt undecided.
    const also = (lists: Appending) => {
      this.#reader.answered(run.ref);
      lists.decide(this.#reader.changes);
      if (row) this.#o.order.queued(at, row);
    };
    const answer = (
      text: string,
      extra: object = {},
      files?: Draft["files"],
      withSession = session,
    ): Draft => ({
      kind: KIND_ANSWER,
      re: run.ref,
      name: name ?? row,
      thread: referenceOf(thread),
      content: JSON.stringify({
        markdown: text,
        ...extra,
        ...(withSession ? {} : { session: false }),
      }),
      files,
    });
    const failed = (e: Error) => {
      this.#stored(e);
      return false;
    };
    let sent: FileSent = "not-queued";
    if (file) {
      const draft = answer(
        "",
        {
          ...(panel === undefined ? {} : { panel }),
          ...(file.modified === undefined ? {} : { modified: file.modified }),
        },
        [{ bytes: file.content, type: "application/octet-stream", name: file.name }],
      );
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
          .queue(channel, answer(text, {}, undefined, session && panel === undefined), also)
          .catch(failed))
          ? "queued"
          : "not-queued";
      }
    } else {
      sent = (await this.#o.outbox.queue(channel, answer(markdown), also).catch(failed))
        ? "queued"
        : "not-queued";
    }
    const queued = sent === "queued";
    if (!queued) {
      if (row) this.#o.order.refused(at, row);
      this.#answered.delete(key); // nothing is claimed of an answer that was not queued
      this.#o.log("relay: a message was not queued");
    }
  }

  /**
   * A reply: a well-formed answer of the waiting request's type goes to the core, which says false for
   * a request no longer waiting (seam). Every reply is answered (kind 5), saying why when it was not
   * handed on; a malformed one leaves the request waiting, and a throw of the core keeps it too, so that
   * a correct retry can still arrive.
   */
  async #answer(
    run: Prompt,
    answers: Reference,
    body: Record<string, unknown> | undefined,
    channel: Bytes,
  ): Promise<void> {
    const key = refKey(answers);
    const request = this.waiting.get(key);
    const thread = run.thread ? idOf(run.thread) : ""; // the reply's own, as the owner's app wrote it
    const target = this.#target;
    const answer = request && answerOf(body?.answer, request);
    let said = "";
    if (!request) said = "The bot is no longer waiting for this answer.";
    else if (!answer) said = "The bot could not read this answer.";
    else if (!target) said = "The bot could not take this answer.";
    else {
      const taken = async () => {
        try {
          // False: the core no longer waits on it, and it tells the owner itself (seam).
          if (!(await target.answer(request.ref, request.requestId, answer, null)))
            said = "The bot is no longer waiting for this answer.";
          this.end(answers.name);
        } catch {
          said = "The bot could not take this answer.";
        }
      };
      await taken();
    }
    if (said) this.#o.log("relay: a reply was not handed on");
    await this.#finish(run, channel, thread, said);
  }
}
