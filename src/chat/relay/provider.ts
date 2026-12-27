/**
 * The relay chat as the seam's provider (design 3.8, 3.9): it declares the capabilities of the `CAPABILITIES`
 * object below (the core offers only what they say), the lines of the
 * daemon's own written as texts (kind 1), and the owner's prompts and answers handed to the core
 * by `Inbound`; a request to the owner (kind 9) and its withdrawal or rewrite (kind 11) are written
 * here. A reply is written as parts (kind 4), each naming the answer its prompt gets when the core is
 * done with the prompt (`Inbound`, 3.8), and the turn's tool calls as lines (a text, then an edit when the
 * line changes); a work's end is a text of its own (`turn-end`), and so is the mark that the work is done (no
 * line, `done`), a session's title another (`title`), and the running list draws nothing. Beside the title, the settings and a work's end go the thread's field messages
 * (thread fields design 5), which the app holds whatever window of the thread it holds.
 */

import { isDeepStrictEqual } from "node:util";
import { getLogger } from "../../log.ts";
import { wireDefaults } from "../../protocol/bot-state.ts";
import { utf8Prefix } from "../../protocol/bytes.ts";
import { refKey } from "../../protocol/device-reader.ts";
import { type FieldValue, fieldDraft, type WorkField } from "../../protocol/fields.ts";
import { KIND_EDIT, KIND_PART, KIND_REQUEST, KIND_TEXT } from "../../protocol/kinds.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import { MAX_FOLDERS, readableFolder } from "../../protocol/profile.ts";
import { serial } from "../../serial.ts";
import { errorName } from "../../values.ts";
import {
  type AgentAccount,
  type BotStateSink,
  type ChannelBind,
  type ChannelChat,
  type ChannelDefaults,
  type ChatCapabilities,
  ChatError,
  type ChatInbound,
  type ChatProvider,
  type MessageId,
  type ModelInfo,
  type OwnerRequest,
  type Reply,
  type TakenUp,
  type TaskUpdate,
  type ThreadChat,
  type ThreadGit,
  type ThreadRef,
  type ThreadSettings,
  type ThreadWorkSink,
} from "../seam.ts";
import { readableDefaults } from "./bot-state.ts";
import { type Clock, realClock } from "./connection.ts";
import { fromHex, referenceOf, toHex } from "./hex.ts";
import { type Inbound, questionsOf } from "./inbound.ts";
import { fitLine, type Line, REQUEST_ROOM } from "./line.ts";
import { codeSpan, markupSafe } from "./markup.ts";
import type { Order } from "./order.ts";
import { NOT_SENT, NOT_TAKEN_BY_RELAY, type Outbox, TOO_LARGE_FOR_RELAY } from "./outbox.ts";
import type { PushSink } from "./push.ts";
import { type Owner, ownerAlone, turnEndContent } from "./turn-end.ts";

const logger = getLogger("pardner.chat.relay.provider");

const CAPABILITIES: ChatCapabilities = {
  nativeStreaming: true,
  rootStatus: false,
  acknowledgement: false,
  activityLine: false,
  fileUpload: true,
  threadLists: false,
  channelLists: false,
  lookups: false,
  threadTags: false,
  threadPins: false,
  threadTitles: true,
  threadOpen: false,
  commandSuggestions: false,
  loopCard: false,
  scheduledRunLine: true,
  nextPromptHint: true,
  lineImages: true,
};

/** The request as the app needs it: the core's id and the agent's call id stay on the bot (store the minimum). */
const shown = (request: OwnerRequest) =>
  Object.fromEntries(Object.entries(request).filter(([k]) => k !== "requestId" && k !== "callId"));

/** Text held in a reply goes out 5 seconds after its first character, or 1 second after its last call. */
const FIRST_MS = 5000;
const PAUSE_MS = 1000;

/** A guess at the next prompt is cut to this many characters, whole code points (E1 3.2): the measured ones are three to five words. */
const NEXT_LIMIT = 2000;

/** The name's ending of an image file, by its media type (E2 3.1). */
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** The line of a thread whose work the stop of a removal ended (design of 2026-12-22, M3): the core writes none for it. */
const STOPPED_BY_REMOVAL = "Stopped: the device that started it was removed.";

/** A part holds at most 64 KiB of text (3.8); a longer text becomes several, cut between characters. */
const PART = 65_536;

/** `text` in pieces of at most `PART` bytes of UTF-8, none cut inside a character. */
export function splitParts(text: string): string[] {
  const pieces: string[] = [];
  for (let rest = text; rest !== ""; ) {
    const piece = utf8Prefix(rest, PART);
    pieces.push(piece);
    rest = rest.slice(piece.length);
  }
  return pieces;
}

/** Whether two words of what a thread did say the same; none and one with nothing in it do. */
function sameGit(a: ThreadGit | undefined, b: ThreadGit | undefined): boolean {
  const said = (git: ThreadGit | undefined) =>
    git && (git.commits > 0 || git.items > 0 || git.repositories.length > 0) ? git : null;
  return isDeepStrictEqual(said(a), said(b));
}

/** The start, stop and end of the connection the provider runs over. */
export interface Link {
  start(): void;
  stop(): Promise<void>;
  close(): void;
  /** The agent's account, for the bot's profile (bot-profile design 4.3). */
  account?(account: AgentAccount | null): void;
  /** The agent holds no valid login: the account in the bot's profile is marked signed out. */
  login?(state: "signedOut"): void;
  /** The end of the agent's login as a usage read gave it, for the account in the bot's profile. */
  loginEnds?(account: string | null, at: number | null | undefined): void;
  /** The agent's models, for the bot's profile (session settings design 3.5). */
  models?(models: readonly ModelInfo[]): void;
  /** The folders the daemon's scan found, `null` when it could not read the root (session settings design 3.8). */
  folders?(folders: readonly string[] | null, root: string): void;
  /** The writers of the bot's usage and its channels' state (paged-history design 4.8). */
  state?: BotStateSink;
  /** The pushes to the owner's phones (push design 3), told of each request and each work's end once queued. */
  pushes?: PushSink;
}

export class RelayProvider implements ChatProvider {
  readonly name = "relay";
  /** The most one file holds (30 MB, design G 3.4). */
  readonly fileLimit = 31_457_280;
  readonly identities: readonly string[];
  readonly capabilities = CAPABILITIES;
  #outbox: Outbox;
  #inbound: Inbound;
  #self: Bytes;
  #platform: Platform;
  #random: Platform["random"];
  #link: Link | undefined;
  #steady: { time(): number } | undefined;
  #now: () => number;
  #clock: Clock;
  /** The flush of each reply not yet closed out, by thread. */
  #open = new Map<string, Set<() => Promise<void>>>();
  #owner: Owner | undefined;
  /** Where each thread ends, which a reply's `last` and `overtaken` read. */
  #order: Order;
  /** The last title queued per thread, so a session object that gives the same words again writes nothing (D2 3.2). */
  #titles = new Map<string, string>();
  /**
   * The last settings field queued per thread, with the place of its settings in the order they were handed over: one is
   * written when they change, the first after a start, and none of settings older than these (#732).
   */
  #settings = new Map<string, { value: FieldValue; content: string; at: number }>();
  /** By thread, the newest `work` field this run queued, with its place among the fields handed over. */
  #work = new Map<string, { value: WorkField; at: number }>();
  /** By thread, the `work` field handed to the outbox with no answer yet: what is told meanwhile is compared with it. */
  #sending = new Map<string, WorkField>();
  /** By thread, what the core last told of what the thread did. */
  #git = new Map<string, ThreadGit>();
  /** The threads told while the read-back was not whole. */
  #unsaid = new Map<string, { ref: ThreadRef; opened: boolean }>();
  readonly threadWork: ThreadWorkSink = {
    // The last is for a thread this run has not told yet, while the relay's new incarnation is read again: composed
    // against nothing, a poorer account would be written over the field (code host design 5.4).
    told: (ref) =>
      this.#workOf(ref)?.git ??
      this.#git.get(`${ref.channel}/${ref.thread}`) ??
      this.#inbound.workBefore(ref)?.git,
    tell: async (ref, git, opened) => {
      await this.#tell(ref, git, opened);
    },
  };
  /** Counts the settings handed over, which orders them whatever the store is waited for in between. */
  #handed = 0;

  constructor(
    self: Bytes,
    outbox: Outbox,
    inbound: Inbound,
    platform: Platform,
    order: Order,
    link?: Link,
    steady?: { time(): number },
    clock: Clock = realClock,
    owner?: Owner,
  ) {
    this.#owner = owner;
    this.#order = order;
    this.#clock = clock;
    this.#link = link;
    this.#steady = steady;
    this.#platform = platform;
    this.#now = () => platform.now();
    this.#self = self;
    this.#random = (length) => platform.random(length);
    this.identities = [`relay:${toHex(self)}`];
    this.#outbox = outbox;
    this.#inbound = inbound;
    inbound.onReadBack = (retold) => this.#sayUnsaid(retold);
  }

  /** What the open replies of a thread hold is written first, so nothing the module adds stands above the text before it. */
  async #flushed(ref: ThreadRef) {
    const open = this.#open.get(`${ref.channel}/${ref.thread}`);
    if (open) await Promise.all([...open].map((flush) => flush()));
  }

  /** A text of the bot's own (3.8): `say` says how the app draws it. Resolves with the name of its first piece, which an edit of the text would name. */
  async #text(
    channel: string,
    say: "notice" | "say" | "tell",
    markdown: string,
    thread?: string,
    re?: MessageId,
    bind?: ChannelBind,
    defaults?: ChannelDefaults,
    settings?: ThreadSettings,
    answers?: MessageId,
    at?: number,
  ) {
    // A line that answers a top-level prompt names it (`re`), which is how the app draws it under that prompt.
    const reference = re ? referenceOf(re) : undefined;
    // A long text is several texts, each at most 64 KiB (3.8).
    const pieces = splitParts(markdown);
    const parts = pieces.length ? pieces : [markdown];
    const first = this.#random(16);
    // A text in a thread is a row of it; every piece carries a name, which the tracker matches on read-back.
    const ref = thread ? { channel, thread } : undefined;
    const root = thread ? referenceOf(thread) : undefined;
    for (const [index, piece] of parts.entries()) {
      const name = index === 0 ? first : this.#random(16);
      // The folder, the defaults, the thread's settings and the word a line answers ride the first piece only: a reader takes them from the answer's start.
      const content = JSON.stringify({
        say,
        markdown: piece,
        ...(bind && index === 0 ? { bind } : {}),
        ...(defaults && index === 0 ? { defaults: readableDefaults(wireDefaults(defaults)) } : {}),
        ...(settings && index === 0 ? { settings } : {}),
        ...(answers && index === 0 ? { answers } : {}),
      });
      const draft = { kind: KIND_TEXT, re: reference, thread: root, content, name };
      const send = () => this.#outbox.queue(fromHex(channel), draft);
      const queued = await (ref ? this.#order.row(ref, name, undefined, send) : send());
      if (!queued) throw new ChatError("relay_not_queued", { failure: "failed" });
    }
    // Before the text's call resolves: a stop waits only on what is queued by then.
    if (ref && settings) await this.#field(ref, { slot: "settings", settings }, at);
    return toHex(first);
  }

  /** Whether settings handed over after `at` were queued in the thread: those of `at` would put older ones back. */
  #outdated(ref: ThreadRef, at: number): boolean {
    return (this.#settings.get(`${ref.channel}/${ref.thread}`)?.at ?? 0) > at;
  }

  /**
   * Queues the field message of `value` in the thread `ref` (thread fields design 4, 5), as any message and never a
   * row of the thread; settings equal to the last queued for the thread write nothing unless `again`, nor do settings
   * older than those: `at` is their place among the settings handed over, the caller's when it waited since it got
   * them. False when it was not queued, which is logged by the slot alone. Never rejects.
   */
  async #field(
    ref: ThreadRef,
    value: FieldValue,
    at = ++this.#handed,
    again = false,
  ): Promise<boolean> {
    const root = referenceOf(ref.thread);
    const draft = root ? fieldDraft(this.#platform, this.#self, root, value) : undefined;
    const key = `${ref.channel}/${ref.thread}`;
    const before = this.#settings.get(key);
    const content = draft?.ok ? draft.value.content : undefined;
    // Taken before the await, so that what is told meanwhile is compared with this.
    if (value.slot === "work") this.#sending.set(key, value);
    if (value.slot === "settings") {
      if (this.#outdated(ref, at)) return true;
      if (content !== undefined) {
        // Taken before the await, so two calls with the same settings write one; the same again is newer all the same.
        this.#settings.set(key, { value, content, at });
        if (content === before?.content && !again) return true;
      }
    }
    const queued =
      draft?.ok === true &&
      (await this.#outbox.queue(fromHex(ref.channel), draft.value).catch(() => false));
    if (value.slot === "work") {
      if (this.#sending.get(key) === value) this.#sending.delete(key);
      if (queued && at > (this.#work.get(key)?.at ?? 0)) this.#work.set(key, { value, at });
    }
    if (queued) return true;
    if (value.slot === "settings" && this.#settings.get(key)?.content === content)
      before === undefined ? this.#settings.delete(key) : this.#settings.set(key, before);
    logger.warning(`could not queue the ${value.slot} field in ${ref.thread}`);
    return false;
  }

  /** The newest `work` field of the thread: the one this run wrote, else the one read back, once that is whole. */
  #workOf(ref: ThreadRef): WorkField | undefined {
    const key = `${ref.channel}/${ref.thread}`;
    const written = this.#sending.get(key) ?? this.#work.get(key)?.value;
    return written ?? (this.#inbound.readBack ? this.#inbound.workRead(ref) : undefined);
  }

  /**
   * As `ThreadWorkSink.tell`; true when it wrote the field. The field is written whole, so the line and cost last written stay
   * (code host design 5.4).
   */
  async #tell(ref: ThreadRef, git: ThreadGit, opened: boolean): Promise<boolean> {
    const key = `${ref.channel}/${ref.thread}`;
    this.#git.set(key, git);
    // Until the read-back is whole the newest field may be unread, and an older line must not be written over it.
    if (!this.#inbound.readBack) {
      this.#unsaid.set(key, { ref, opened: opened || this.#unsaid.get(key)?.opened === true });
      return false;
    }
    const last = this.#workOf(ref);
    // A thread of an earlier run with no field read back: its next work's end writes one.
    if ((last === undefined && !opened) || sameGit(last?.git, git)) return false;
    await this.#field(ref, { slot: "work", session: last?.session, usage: last?.usage, git });
    return true;
  }

  /**
   * Tells what was held while the read-back was not whole, as the core last told it. With `retold` it is dropped unwritten:
   * the core tells every thread again right after, composed against the field read back, which what was held never saw and
   * would be written over (code host design 5.4).
   */
  #sayUnsaid(retold: boolean): void {
    const unsaid = [...this.#unsaid];
    this.#unsaid.clear();
    for (const [key, { ref, opened }] of unsaid) {
      if (retold) this.#git.delete(key);
      else void this.#tell(ref, this.#git.get(key) as ThreadGit, opened);
    }
  }

  /**
   * The work field at a work's end: its session's line and cost, with what the thread did. One with neither line nor cost is
   * written only when what the thread did changed, over the last line. True when it wrote one.
   */
  async #workEnd(
    ref: ThreadRef,
    { session, usage }: Pick<WorkField, "session" | "usage">,
  ): Promise<boolean> {
    // The last as in `told`: a thread not told in this run, while the relay's new incarnation is read again.
    const git =
      this.#git.get(`${ref.channel}/${ref.thread}`) ??
      this.#workOf(ref)?.git ??
      this.#inbound.workBefore(ref)?.git;
    if (session === undefined && usage === undefined) {
      return git !== undefined && this.#tell(ref, git, true);
    }
    await this.#field(ref, { slot: "work", session, usage, git });
    return true;
  }

  /** A member of the seam that never rejects: any failure of `post` is logged (the code only) and `otherwise` resolves. */
  async #quietly<T>(ref: ThreadRef, say: string, post: () => Promise<T>, otherwise: T): Promise<T> {
    try {
      return await post();
    } catch (error) {
      logger.warning(`could not post a ${say} text in ${ref.thread}: ${errorName(error)}`);
      return otherwise;
    }
  }

  /**
   * A text the app reads by its `say` alone (a scheduled run's line, a guess at the next prompt; step E1
   * 3.1, 3.2; the mark that a work is done, a turn-end with no text), after what the thread's open replies
   * hold. A refusal is logged, never thrown: the run's reply goes on. The text's name once queued.
   */
  #aside(
    ref: ThreadRef,
    content: { say: string } & Record<string, unknown>,
  ): Promise<Bytes | undefined> {
    return this.#quietly(
      ref,
      content.say,
      async () => {
        await this.#flushed(ref);
        const text = JSON.stringify(content);
        const name = this.#random(16);
        const thread = referenceOf(ref.thread);
        const send = () =>
          this.#outbox.queue(fromHex(ref.channel), {
            kind: KIND_TEXT,
            thread,
            name,
            content: text,
          });
        // Only a scheduled run's line is a row: the app draws a guess at the next prompt apart, and no row
        // for the mark, so neither is counted in the thread's order.
        const queued = await (content.say === "run"
          ? this.#order.row(ref, name, undefined, send)
          : send());
        if (!queued) throw new ChatError("relay_not_queued", { failure: "failed" });
        return name;
      },
      undefined,
    );
  }

  /**
   * A request to the owner (3.8): its name is the message id, kept with the id, thread and type the
   * answer must have before anything is written, so that no reply can arrive first.
   */
  async #ask(ref: ThreadRef, requestId: string, request: OwnerRequest, title: string) {
    await this.#flushed(ref);
    const re = this.#inbound.promptOf(ref);
    if (!re) throw new ChatError("relay_no_prompt", { failure: "refused", permanent: true });
    const body = shown(request);
    const content = JSON.stringify({ request: body, title });
    // A request is not split: one that cannot fit is refused, so the core says it could not be shown.
    if (Buffer.byteLength(content) > REQUEST_ROOM)
      throw new ChatError("relay_too_large", { failure: "refused", permanent: true });
    const name = this.#random(16);
    // The texts come from the body as written, as `#ownRequest` reads them after a restart.
    const questions = questionsOf(body);
    if (request.type === "question") {
      if (!questions) throw new ChatError("relay_not_queued", { failure: "failed" });
      this.#inbound.expect(name, { requestId, ref, type: request.type, questions });
    } else this.#inbound.expect(name, { requestId, ref, type: request.type });
    const queued = await this.#order
      .row(ref, name, undefined, () =>
        this.#outbox.queue(fromHex(ref.channel), {
          kind: KIND_REQUEST,
          re,
          thread: referenceOf(ref.thread),
          name,
          content,
        }),
      )
      .catch(() => false);
    if (!queued) {
      this.#inbound.waiting.delete(refKey({ device: this.#self, name }));
      throw new ChatError("relay_not_queued", { failure: "failed" });
    }
    this.#link?.pushes?.request(ref, name, content, title);
    return toHex(name);
  }

  /** An edit of the bot's own request, or of its text in a thread or in the channel (kind 11): once queued, nothing waits on the request. False when it was not queued. */
  async #edit(
    { channel, thread }: { channel: string; thread?: string },
    message: MessageId,
    body: object,
  ): Promise<boolean> {
    const name = fromHex(message);
    if (name.length !== 16) return false;
    const content = JSON.stringify(body);
    const queued = await this.#outbox
      .queue(fromHex(channel), {
        kind: KIND_EDIT,
        re: { device: this.#self, name },
        thread: thread === undefined ? undefined : referenceOf(thread),
        content,
      })
      .catch(() => false);
    if (queued) this.#inbound.end(name);
    return queued;
  }

  /**
   * A reply (3.8). While the prompt it is for has no answer yet, its text is written as parts (kind 4) that name
   * that answer and is added to its text. Text written after the answer, or by a reply with no prompt of its own
   * (a report turn), goes out as texts of the thread (kind 1): no part names an answer that is sent or never will be.
   */
  #reply(ref: ThreadRef, prompt?: MessageId): Reply {
    const outbox = this.#outbox;
    const inbound = this.#inbound;
    const me = this.#self;
    const random = this.#random;
    const wall = this.#now;
    const steady = this.#steady;
    const clock = this.#clock;
    const owner = this.#owner;
    const order = this.#order;
    // The owner of the rows this reply queues, which `last` and `overtaken` ask the tracker about: a token, so the tracker holds no reply.
    const token = {};
    const limit = this.fileLimit;
    const threadKey = `${ref.channel}/${ref.thread}`;
    const reference = prompt ? referenceOf(prompt) : undefined;
    const thread = referenceOf(ref.thread);
    const names: Bytes[] = [];
    let lost = false;
    let turnEndShown = false;
    const write = async (
      kind: number,
      name: Bytes,
      content: string,
      re?: { device: Bytes; name: Bytes },
    ) => {
      const draft = { kind, re, thread, name, content };
      const send = () => outbox.queue(fromHex(ref.channel), draft);
      if (await order.row(ref, name, token, send).catch(() => false)) names.push(name);
      else lost = true;
    };
    // The lines written for this reply, by the core's id: the line's text name and the update as last written.
    // A line is no part of `names`: one the outbox refuses must not make the reply unlanded (design 2.5).
    const lines = new Map<string, { name: Bytes; last: TaskUpdate }>();
    let finished = false;
    const lineOf = (u: TaskUpdate): Line => {
      const { id: _id, name: _name, startedAt, ...rest } = u;
      const ago = steady && startedAt !== null ? (steady.time() - startedAt) * 1000 : null;
      return { ...rest, startedAt: ago === null ? null : Math.round(wall() - ago) };
    };
    /** Writes a line's text (`first`) or its edit, both by the text's `name`; true when queued. */
    const putLine = async (u: TaskUpdate, name: Bytes, first: boolean) => {
      const frame = first ? { say: "task" } : {};
      const content = fitLine(frame, lineOf(u), REQUEST_ROOM);
      if (content === undefined) return;
      // Before the text is queued, which can be read back at once: the bot closes no line this process wrote.
      if (first) inbound.mine.add(toHex(name));
      const draft = first
        ? { kind: KIND_TEXT, re: reference, thread, name, content }
        : { kind: KIND_EDIT, re: { device: me, name }, thread, content };
      const send = () => outbox.queue(fromHex(ref.channel), draft);
      // A line's text is a row of the thread; its edits are not.
      return (first ? order.row(ref, name, token, send) : send()).catch(() => false);
    };
    const writing = () => !!reference && !finished && !inbound.closed(reference);
    // A line's edit follows when its status, task, output, model, background mark, run, hook failures, preview or detail changed; at the turn's end, when any field did.
    const changed = (a: TaskUpdate, b: TaskUpdate, any: boolean) =>
      any
        ? JSON.stringify(a) !== JSON.stringify(b)
        : a.status !== b.status ||
          a.task !== b.task ||
          a.output !== b.output ||
          a.model !== b.model ||
          a.background !== b.background ||
          a.run !== b.run ||
          JSON.stringify(a.hookFailures) !== JSON.stringify(b.hookFailures) ||
          JSON.stringify(a.preview) !== JSON.stringify(b.preview) ||
          JSON.stringify(a.detail) !== JSON.stringify(b.detail);
    const update = async (u: TaskUpdate, closing: boolean) => {
      const held = lines.get(u.id);
      if (!held) {
        const name = random(16);
        // Kept whether or not the queue said yes: a refusal is mostly a store write that failed after the draft
        // was held, so writing the line again would show one call twice. A line too large to write is not kept.
        if ((await putLine(u, name, true)) !== undefined) lines.set(u.id, { name, last: u });
      } else if (changed(held.last, u, closing) && (await putLine(u, held.name, false)))
        held.last = u;
    };
    // A call's line and a step of the daemon's alike: after what is still held, as a line of its own.
    const writeLine = (u: TaskUpdate) =>
      enqueue(async () => {
        await flush();
        await update(u, false);
      });
    // The module flushes this reply before it writes anything else into the thread (a request's card).
    const flushNow = () => enqueue(flush);
    const open = this.#open.get(threadKey) ?? new Set<() => Promise<void>>();
    open.add(flushNow);
    this.#open.set(threadKey, open);
    const landed = (signal?: AbortSignal) =>
      lost ? Promise.resolve(false) : outbox.landed(names, signal);
    // Every write of the reply goes through one queue, so a flush the timer asks for lands after the call in
    // progress and the parts keep the order of the deltas.
    const enqueue = serial();
    // The text held for the next flush, and the one wait that ends it: at the earlier of FIRST_MS after the
    // first character (only for a text that grows an answer) and PAUSE_MS after the last call.
    let buffer = "";
    let firstAt = 0;
    let lastAt = 0;
    let fiveSeconds = false;
    let timer: AbortController | undefined;
    let queued = false; // a flush of the timer waits in the queue: one at a time
    let closed = false;
    const disarm = () => {
      timer?.abort();
      timer = undefined;
    };
    const deadline = () =>
      fiveSeconds ? Math.min(lastAt + PAUSE_MS, firstAt + FIRST_MS) : lastAt + PAUSE_MS;
    const arm = () => {
      disarm();
      const own = new AbortController();
      timer = own;
      // Past the deadline (a write kept the queue busy) the wait is 0, never negative.
      const ms = Math.max(0, deadline() - clock.now());
      void clock.wait(ms, own.signal).then((passed) => {
        if (!passed || own.signal.aborted || queued) return;
        queued = true;
        // At its turn the flush reads the buffer and the deadline as they are then: text that came meanwhile
        // moved the deadline, and a buffer a call already flushed is empty.
        void enqueue(async () => {
          queued = false;
          if (!buffer) return;
          if (clock.now() >= deadline()) await flush();
          else arm();
        }).catch(() => {});
      });
    };
    /** Writes what is held, as a text call writes; runs in the queue. */
    const flush = async () => {
      disarm();
      const markdown = buffer;
      buffer = "";
      if (markdown) await put(markdown);
    };
    const put = async (markdown: string, options?: { ending?: boolean }) => {
      const pieces = splitParts(markdown);
      if (reference && !inbound.closed(reference)) {
        const answer = inbound.replyOf(reference);
        answer.text += markdown;
        if (pieces.length === 0 && options?.ending) pieces.push("");
        for (const [i, piece] of pieces.entries()) {
          const ending = options?.ending && i === pieces.length - 1;
          const content = JSON.stringify({ markdown: piece, ...(ending ? { ending } : {}) });
          await write(KIND_PART, random(16), content, { device: me, name: answer.name });
        }
      } else {
        for (const piece of pieces) {
          const content = JSON.stringify({ say: "say", markdown: piece });
          await write(KIND_TEXT, random(16), content);
        }
      }
    };
    return {
      get last() {
        return order.last(ref, token);
      },
      get overtaken() {
        return order.overtaken(ref, token);
      },
      text(markdown, options) {
        const held =
          !closed && !options?.notice && !options?.ending && !options?.aside && !options?.answers;
        if (!held)
          return enqueue(async () => {
            await flush();
            await put(markdown, options);
          });
        lastAt = clock.now();
        if (!buffer) {
          firstAt = lastAt;
          fiveSeconds = writing();
        }
        buffer += markdown;
        arm();
        return Promise.resolve();
      },
      task: writeLine,
      step: writeLine,
      finish: (closing, signal) =>
        enqueue(async () => {
          await flush();
          for (const u of closing) if (!signal?.aborted) await update(u, true);
          finished = true;
        }),
      rest() {},
      // The images of a call under its line (E2 3.1). Only the seal needs the queue; the blob files, the puts and the append
      // run beside it and are never waited for here: a put the relay does not answer must hold no later write, `settle`
      // or request. The item is no part of `names`, so an image never makes the reply unlanded.
      image: (id, images) =>
        enqueue(async () => {
          const held = lines.get(id);
          if (!held) {
            logger.warning(`dropped the images of call ${id}: its line was not written`);
            return;
          }
          const kept = images.filter((one) => {
            if (one.data.length <= limit) return true;
            logger.warning(
              `dropped an image of call ${id}: ${one.data.length} bytes is over the limit`,
            );
            return false;
          });
          if (kept.length === 0) return;
          const content = JSON.stringify({ say: "image", line: toHex(held.name) });
          const files = kept.map((one, i) => ({
            bytes: one.data,
            type: one.mediaType,
            name: `image-${i + 1}.${IMAGE_EXTENSIONS[one.mediaType] ?? "img"}`,
          }));
          // Called, not awaited: `queueFile` seals and keeps the blob files before its first wait.
          void outbox
            .queueFile(fromHex(ref.channel), { kind: KIND_TEXT, thread, content, files })
            .then(
              (sent) => {
                if (sent !== "queued") logger.warning(`dropped the images of call ${id}: ${sent}`);
              },
              (error) => logger.warning(`dropped the images of call ${id}: ${errorName(error)}`),
            );
        }),
      // A text of its own after what is still held; the flag keeps the first turn-end message drawn (seam). A turn-end message is no
      // part of `names`, so a refused one leaves the reply landed. A rejected queue keeps the flag: the draft is
      // held and the next pump sends it.
      showTurnEnd: (turnEnd) => {
        // Its settings are those of this call: one handed over while the message waits is newer.
        const at = ++this.#handed;
        return enqueue(async () => {
          await flush();
          // A reply whose end never landed takes no turn-end message (seam): refused at the queue, or taken and dropped.
          if (lost || !outbox.holds(names)) return false;
          if (turnEndShown) return true;
          turnEndShown = true;
          // With a newer field already queued the message carries none: a start reads a text's settings too.
          const told = this.#outdated(ref, at) ? { ...turnEnd, settings: undefined } : turnEnd;
          const fields = turnEndContent(told, wall(), ownerAlone(owner, fromHex(ref.channel)));
          const content = JSON.stringify(fields);
          const name = random(16);
          const put = () =>
            outbox.queue(fromHex(ref.channel), { kind: KIND_TEXT, thread, name, content });
          // The app draws a turn-end message as a row only when it has text: one with none is written and not counted.
          const queued = await (fields.markdown ? order.row(ref, name, token, put) : put()).catch(
            () => undefined,
          );
          if (queued === undefined) return false;
          if (!queued) {
            turnEndShown = false;
            return false;
          }
          // Its settings, and its session's line and cost when it has either. None for a forced end (no work): it still
          // has the folder's line but no cost, and would replace the last work's.
          if (turnEnd.settings)
            await this.#field(ref, { slot: "settings", settings: turnEnd.settings }, at);
          if (turnEnd.work !== null && (await this.#workEnd(ref, fields))) {
            // Newer settings may stand before the work's field, which the app reads as settings behind: again after it.
            const newest = this.#settings.get(`${ref.channel}/${ref.thread}`);
            if (newest && newest.at > at) await this.#field(ref, newest.value, newest.at, true);
          }
          return true;
        });
      },
      // At once, as the seam splits it: false when a part is still unread, and the core then waits in `waitLanded`.
      closeOut: async () => {
        // Closed first: a text that comes while the flush is written is queued behind it, never held.
        closed = true;
        open.delete(flushNow);
        await enqueue(flush);
        // Behind whatever queued meanwhile, so the answer covers it.
        return enqueue(async () => !lost && outbox.holds(names));
      },
      waitLanded: async (signal) => {
        await enqueue(flush);
        return landed(signal);
      },
      // A last look: whether the reply has landed now. It never waits, so an idle close does not stall on an unreachable relay.
      settle: () =>
        enqueue(async () => {
          await flush();
          return !lost && outbox.holds(names);
        }),
    };
  }

  thread(ref: ThreadRef): ThreadChat {
    const text =
      (say: "say" | "tell") =>
      async (markdown: string, settings?: ThreadSettings, answers?: MessageId) => {
        const at = ++this.#handed;
        await this.#flushed(ref);
        // With a newer field already queued the line carries that one: a start reads a text's settings too, and the app
        // hides the line that confirms a word only while the line's settings show the word in force.
        const newest = this.#settings.get(`${ref.channel}/${ref.thread}`)?.value;
        const told =
          settings && this.#outdated(ref, at) && newest?.slot === "settings"
            ? newest.settings
            : settings;
        await this.#text(
          ref.channel,
          say,
          markdown,
          ref.thread,
          undefined,
          undefined,
          undefined,
          told,
          answers,
          at,
        );
      };
    // Resolves with the name of the text, which `withdraw` names in its edit; null when it was not queued.
    const notice = (markdown: string) =>
      this.#quietly(
        ref,
        "notice",
        async () => {
          await this.#flushed(ref);
          return this.#text(ref.channel, "notice", markdown, ref.thread);
        },
        null,
      );
    return {
      openReply: (_onOpen, prompt) => this.#reply(ref, prompt),
      written() {},
      workEnded: async (durationMs) => {
        const name = await this.#aside(ref, {
          say: "turn-end",
          markdown: "",
          done: durationMs === null ? {} : { durationMs },
        });
        if (name) this.#link?.pushes?.done(ref, name, durationMs);
      },
      scheduledRun: async (at) => {
        await this.#aside(ref, { say: "run", at, markdown: "Running scheduled task" });
      },
      suggestNext: async (next) => {
        const cut = Array.from(next).slice(0, NEXT_LIMIT).join("");
        await this.#aside(ref, { say: "next", next: cut });
      },
      notice: async (markdown) => {
        await notice(markdown);
      },
      withdrawableNotice: notice,
      // The settings slot alone: no line, so nothing of the thread's rows moves.
      settingsChanged: async (settings) => {
        await this.#field(ref, { slot: "settings", settings });
      },
      say: (markdown) => text("say")(markdown),
      // `say` rejects when the chat refused; `tell` and the notices never do.
      tell: (markdown, options) =>
        this.#quietly(
          ref,
          "tell",
          () => text("tell")(markdown, options?.settings, options?.answers),
          undefined,
        ),
      ask: (requestId, request, title) => this.#ask(ref, requestId, request, title),
      withdraw: (request) => this.#edit(ref, request, { withdrawn: true }),
      keepAnswers: async (request) => {
        if (!(await this.#edit(ref, request, { answered: true })))
          throw new ChatError("relay_not_queued", { failure: "failed" });
      },
      rewrite: async (message, markdown) => {
        if (!(await this.#edit(ref, message, { markdown })))
          throw new ChatError("relay_not_queued", { failure: "failed" });
      },
      // The file row is written after the thread's open replies, and resolves once appended (design G 3.4).
      // The error's name is the sentence the owner reads in `SHARE_REFUSED`.
      share: async ({ name, title, content }) => {
        await this.#flushed(ref);
        const row = this.#random(16);
        // Recorded once the row is in the list, where its place is fixed.
        const sent = await this.#outbox.queueFile(
          fromHex(ref.channel),
          {
            kind: KIND_TEXT,
            name: row,
            thread: referenceOf(ref.thread),
            content: JSON.stringify({ say: "file", title }),
            files: [{ bytes: content, type: "application/octet-stream", name }],
          },
          () => this.#order.queued(ref, row),
        );
        if (sent === "queued") return null;
        this.#order.refused(ref, row);
        const reason = {
          "too-large": TOO_LARGE_FOR_RELAY,
          refused: NOT_TAKEN_BY_RELAY,
          "not-queued": NOT_SENT,
        }[sent];
        throw new ChatError(reason, { failure: sent === "not-queued" ? "failed" : "refused" });
      },
      link: async () => null,
      endReply: async () => false,
      close: async () => {
        this.#order.forget(ref);
      },
    };
  }

  /**
   * The title as a text the app reads as the thread's name, and as the thread's title field; the root keeps the
   * owner's words, so `keep` is never called. Either not queued fails the call, and the next writes both again.
   */
  async titleThread(ref: ThreadRef, title: string): Promise<void> {
    const key = `${ref.channel}/${ref.thread}`;
    const before = this.#titles.get(key);
    if (before === title) return;
    // Taken before the await, so two calls with the same words write one.
    this.#titles.set(key, title);
    const content = JSON.stringify({ say: "title", markdown: title });
    const thread = referenceOf(ref.thread);
    if (
      (await this.#outbox.queue(fromHex(ref.channel), { kind: KIND_TEXT, thread, content })) &&
      (await this.#field(ref, { slot: "title", title }))
    )
      return;
    if (this.#titles.get(key) === title)
      before === undefined ? this.#titles.delete(key) : this.#titles.set(key, before);
    throw new ChatError("relay_not_queued", { failure: "failed" });
  }

  /**
   * The title as the thread's field alone (thread fields design 10): a text would make every app fetch the thread
   * whole. False, with nothing written, for a thread this process gives or gave a title to: `title` was read before
   * and may be older, and its field would be the newest.
   */
  async publishTitle(ref: ThreadRef, title: string): Promise<boolean> {
    if (this.#titles.has(`${ref.channel}/${ref.thread}`)) return false;
    if (!(await this.#field(ref, { slot: "title", title })))
      throw new ChatError("relay_not_queued", { failure: "failed" });
    return true;
  }

  channel(channel: string): ChannelChat {
    const text = (say: "say" | "tell") => async (markdown: string, answers?: MessageId) => {
      await this.#text(channel, say, markdown, undefined, answers);
    };
    return {
      // Placed in the outbox before the first await, as `bind.ts` relies on.
      notice: (markdown, answers, bind, defaults) =>
        this.#text(channel, "notice", markdown, undefined, answers, bind, defaults),
      say: text("say"),
      tell: (markdown) => text("tell")(markdown),
      withdraw: async () => false,
      rewrite: async (message, markdown) => {
        if (!(await this.#edit({ channel }, message, { markdown })))
          throw new ChatError("relay_not_queued", { failure: "failed" });
      },
    };
  }

  escape = markupSafe;
  code = (text: string) => codeSpan(text);
  channelName = (channel: string) => channel.slice(0, 8);
  openedAt = () => null;

  origins(ref: ThreadRef): readonly string[] {
    return this.#inbound.origins(ref);
  }

  resume(ref: ThreadRef, prompts: readonly MessageId[], origins: readonly string[]): TakenUp {
    return this.#inbound.resume(ref, prompts, origins);
  }

  async start(inbound: ChatInbound): Promise<void> {
    this.#inbound.start(inbound, (ref) => this.thread(ref).tell(STOPPED_BY_REMOVAL));
    this.#link?.start();
  }
  /** The bot's state: the core gives its source, and tells what changed. */
  get botState(): BotStateSink | undefined {
    return this.#link?.state;
  }
  /** The agent's account, handed to the bot's profile. */
  agentAccount(account: AgentAccount | null): void {
    this.#link?.account?.(account);
  }
  /** The agent holds no valid login, handed to the bot's profile. */
  agentLogin(state: "signedOut"): void {
    this.#link?.login?.(state);
  }
  /** The end of the agent's login, handed to the bot's profile. */
  agentLoginEnds(account: string | null, at: number | null | undefined): void {
    this.#link?.loginEnds?.(account, at);
  }
  /** The agent's model list, handed to the bot's profile. */
  agentModels(models: readonly ModelInfo[]): void {
    this.#link?.models?.(models);
  }

  /** The profile's list: at most the codec's 500, and only the paths it reads. */
  readonly agentFolderRules = { limit: MAX_FOLDERS, accepts: readableFolder };

  /** The folders a session can start in, handed to the bot's profile. */
  agentFolders(folders: readonly string[] | null, root: string): void {
    this.#link?.folders?.(folders, root);
  }

  flushed(signal: AbortSignal): Promise<void> {
    return this.#outbox.flushed(signal);
  }

  /** Nothing reaches the core from here on, and no reply waits on a read-back that cannot come. */
  async stop(): Promise<void> {
    this.#inbound.start(undefined);
    this.#outbox.release();
    await this.#link?.stop();
  }
  async close(): Promise<void> {
    this.#link?.close();
  }
}
