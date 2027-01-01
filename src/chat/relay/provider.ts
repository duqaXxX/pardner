/**
 * The relay chat as the seam's provider (design 3.8, 3.9): it declares the capabilities of the `CAPABILITIES`
 * object below (the core offers only what they say), the lines of the daemon's own written as texts, and the
 * owner's prompts and answers handed to the core by `Inbound`; a request to the owner and its outcome are
 * written here. A reply is written as the items of its turn (messages design 5), each naming the turn's start:
 * the pieces of its texts, its tool calls as lines and their changes, and, for a turn no prompt opened, the
 * start and the item that ends it (`Inbound` ends a prompt's). The end of a work is a `work-done`, a session's
 * title a field of its thread, and the running list draws nothing. Beside the title, the settings and a work's
 * end go the thread's fields (thread fields design 5), which the app holds whatever window of the thread it holds.
 */

import { isDeepStrictEqual } from "node:util";
import { getLogger } from "../../log.ts";
import { closingChange } from "../../protocol/bot-reader.ts";
import { utf8Prefix } from "../../protocol/bytes.ts";
import { refKey } from "../../protocol/device-reader.ts";
import { type FieldValue, fieldDraft, type WorkField } from "../../protocol/fields.ts";
import { head, writeItem } from "../../protocol/items.ts";
import type { Reference } from "../../protocol/messages.ts";
import type { Draft } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import { MAX_FOLDERS, readableFolder } from "../../protocol/profile-rules.ts";
import type { RowName } from "../../protocol/table.ts";
import { NEXT_LIMIT } from "../../protocol/words.ts";
import { serial } from "../../serial.ts";
import { errorName } from "../../values.ts";
import {
  type AgentAccount,
  type BotStateSink,
  type ChannelChat,
  type ChatCapabilities,
  ChatError,
  type ChatInbound,
  type ChatProvider,
  type MessageId,
  type ModelInfo,
  type OwnerRequest,
  type Reply,
  type TakenUp,
  type TaskStatus,
  type TaskUpdate,
  type ThreadChat,
  type ThreadGit,
  type ThreadRef,
  type ThreadSettings,
  type ThreadWorkSink,
} from "../seam.ts";
import { type Clock, realClock } from "./connection.ts";
import { fromHex, idOf, referenceOf, senderOf, toHex } from "./hex.ts";
import { type Inbound, questionsOf } from "./inbound.ts";
import { fitLine, type Line, type LinePart, REQUEST_ROOM } from "./line.ts";
import { codeSpan, markupSafe } from "./markup.ts";
import type { Order } from "./order.ts";
import { NOT_SENT, NOT_TAKEN_BY_RELAY, type Outbox, TOO_LARGE_FOR_RELAY } from "./outbox.ts";
import type { PushSink } from "./push.ts";
import type { Report } from "./reports.ts";
import { type Owner, ownerAlone, turnEndContent } from "./turn-end.ts";
import type { TurnTexts } from "./turn-texts.ts";

const logger = getLogger("pardner.chat.relay.provider");

const CAPABILITIES: ChatCapabilities = {
  nativeStreaming: true,
  rootStatus: false,
  acknowledgement: false,
  activityLine: false,
  fileUpload: true,
  channelLists: false,
  lookups: false,
  threadTitles: true,
  commandSuggestions: false,
  loopCard: false,
  scheduledRunLine: true,
  nextPromptHint: true,
  lineImages: true,
};

/**
 * The request as the app needs it: the core's id, the agent's call id and its words for the tool, which
 * the title already holds, stay on the bot (store the minimum), and so does what the table's row does
 * not name, which `writeItem` leaves out.
 */
const KEPT_ON_THE_BOT = new Set(["requestId", "callId", "verb"]);
const shown = (request: OwnerRequest) =>
  Object.fromEntries(Object.entries(request).filter(([k]) => !KEPT_ON_THE_BOT.has(k)));

/** Text held in a reply goes out 5 seconds after its first character, or 1 second after its last call. */
const FIRST_MS = 5000;
const PAUSE_MS = 1000;

/** The name's ending of an image file, by its media type (E2 3.1). */
const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** The line of a thread whose work the stop of a removal ended (design of 2026-12-22, M3): the core writes none for it. */
const STOPPED_BY_REMOVAL = "Stopped: the device that started it was removed.";

/** The title of the line a scheduled task's run starts with (step E1 3.1). */
const SCHEDULED_RUN = "Running scheduled task";

/** A turn as its items are written: the start they name, and its texts so far. */
interface Writing {
  readonly start: Reference;
  readonly texts: TurnTexts;
}

/** Whether a line of `status` has ended: its thread stays open until a change ends it. */
const ended = (status: TaskStatus) => status === "complete" || status === "error";

/** A draft of the row `row`; `closes` counts for a row that may end what it names or leave it open. */
const item = (row: RowName, content: string, at: Partial<Draft> = {}): Draft => ({
  ...at,
  ...head(row, at.closes),
  content,
});

/** A piece holds at most 64 KiB of text (3.8); a longer text becomes several, cut between characters. */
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
  /** By thread, the turn a scheduled run opened, which the next reply that writes one with no prompt takes. */
  #scheduled = new Map<string, Promise<Report | undefined>>();
  /** By thread, the turn of the reply at work, which a request and a shared file name; `by` is the reply's token. */
  #writers = new Map<string, { by: object; turn: Writing; report: Report | undefined }>();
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

  /**
   * A text of the daemon's own (3.8): `say` says how the app draws it. One that answers a prompt (`answers`) names
   * that prompt's turn. Resolves with the id of its first piece, which a change of the text names (`#edit`).
   */
  async #text(
    channel: string,
    say: "notice" | "say" | "tell",
    markdown: string,
    thread?: string,
    answers?: MessageId,
    settings?: ThreadSettings,
    at?: number,
  ) {
    const prompt = answers === undefined ? undefined : referenceOf(answers);
    const turn = prompt && this.#inbound.startOf(prompt);
    // A line of the channel that answers a prompt is in the prompt's thread, which the app draws it under.
    const root = thread === undefined ? turn?.thread : referenceOf(thread);
    // A long text is several texts, each at most 64 KiB (3.8).
    const pieces = splitParts(markdown);
    const parts = pieces.length ? pieces : [markdown];
    const first = this.#random(16);
    // A text in a thread is a row of it; every piece carries a name, which the tracker matches on read-back.
    const ref = thread ? { channel, thread } : undefined;
    for (const [index, piece] of parts.entries()) {
      const name = index === 0 ? first : this.#random(16);
      const content = writeItem("text", { markdown: piece, say });
      const draft = item("text", content, { re: turn?.start, thread: root, name });
      const send = () => this.#outbox.queue(fromHex(channel), draft);
      const queued = await (ref ? this.#order.row(ref, name, undefined, send) : send());
      if (!queued) throw new ChatError("relay_not_queued", { failure: "failed" });
    }
    // Before the text's call resolves: a stop waits only on what is queued by then.
    if (ref && settings) await this.#field(ref, { slot: "settings", settings }, at);
    return `${root ? idOf(root) : ""}${toHex(first)}`;
  }

  /**
   * The turn a scheduled run opened in the thread of `key` that no reply has taken, if it still takes writes, or was deleted:
   * the reply that takes a deleted one writes nothing of the run.
   */
  async #takeScheduled(key: string): Promise<Report | undefined> {
    const opening = this.#scheduled.get(key);
    this.#scheduled.delete(key);
    const turn = await opening;
    const reports = this.#inbound.reports;
    return turn && (reports.writes(turn) || reports.isCut(turn.start)) ? turn : undefined;
  }

  /**
   * The turn at work in `ref`'s thread (messages design 5), which a request and a shared file name when the core asks
   * them for no message: the one the reply at work writes, else one a scheduled run just opened, else that of the
   * prompt the core works on, else a report's.
   */
  async #turnAtWork(ref: ThreadRef): Promise<Writing | undefined> {
    const key = `${ref.channel}/${ref.thread}`;
    const writer = this.#writers.get(key);
    const reports = this.#inbound.reports;
    // A deleted report that goes on working is what asks: what it asks is no other turn's.
    if (this.#deletedAtWork(ref)) return undefined;
    if (writer && (!writer.report || reports.writes(writer.report))) return writer.turn;
    const run = await this.#scheduled.get(key);
    if (run && reports.writes(run)) return run;
    return this.#inbound.turnAtWork(ref) ?? reports.list(ref).at(-1);
  }

  /** Whether the reply at work in `ref`'s thread writes a turn that was deleted. */
  #deletedAtWork(ref: ThreadRef): boolean {
    const report = this.#writers.get(`${ref.channel}/${ref.thread}`)?.report;
    return report !== undefined && this.#inbound.reports.isCut(report.start);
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
    const draft = root ? fieldDraft(root, value) : undefined;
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
   * A request to the owner (3.8): its name is the message id, kept with the id, thread and type the
   * answer must have before anything is written, so that no reply can arrive first. It names the turn
   * of `message`, where the core asks it for one of the owner's; else the turn at work, else the latest
   * prompt's, whose work may go on after its turn has closed (messages design 5).
   */
  async #ask(
    ref: ThreadRef,
    requestId: string,
    request: OwnerRequest,
    title: string,
    message?: MessageId,
  ) {
    await this.#flushed(ref);
    const named = message === undefined ? undefined : referenceOf(message);
    const prompt = this.#inbound.promptOf(ref);
    const known =
      (named && this.#inbound.turnOf(named)) ??
      (await this.#turnAtWork(ref)) ??
      (prompt && !this.#deletedAtWork(ref) ? this.#inbound.turnOf(prompt) : undefined);
    const body = shown(request);
    // The texts come from the body as written, as `#ownRequest` reads them after a restart.
    const questions = questionsOf(body);
    if (request.type === "question" && !questions)
      throw new ChatError("relay_not_queued", { failure: "failed" });
    let content: string;
    try {
      content = writeItem("request", {
        at: known?.texts.step() ?? 0,
        title,
        request: body as never,
      });
    } catch {
      throw new ChatError("relay_not_queued", { failure: "failed" });
    }
    // A request is not split: one that cannot fit is refused, so the core says it could not be shown.
    if (Buffer.byteLength(content) > REQUEST_ROOM)
      throw new ChatError("relay_too_large", { failure: "refused", permanent: true });
    const own = known ? undefined : await this.#inbound.reports.open(ref);
    const turn = known ?? own;
    if (!turn) throw new ChatError("relay_not_queued", { failure: "failed" });
    const name = this.#random(16);
    if (request.type === "question") {
      this.#inbound.expect(name, {
        requestId,
        ref,
        type: request.type,
        questions: questions as string[],
      });
    } else this.#inbound.expect(name, { requestId, ref, type: request.type });
    const draft = item("request", content, {
      re: turn.start,
      thread: referenceOf(ref.thread),
      name,
    });
    const queued = await this.#order
      .row(ref, name, undefined, () => this.#outbox.queue(fromHex(ref.channel), draft))
      .catch(() => false);
    // A turn opened for this request alone has nothing more to say.
    if (own) await this.#inbound.reports.end(own);
    if (!queued) {
      this.#inbound.waiting.delete(refKey({ device: this.#self, name }));
      throw new ChatError("relay_not_queued", { failure: "failed" });
    }
    this.#link?.pushes?.request(ref, name, content, title);
    return toHex(name);
  }

  /**
   * Ends the bot's own request with its `outcome`, or writes again or withdraws a text of the daemon's with a
   * `change`; once queued, nothing waits on the request. A request's id is its name; a text's is led by the id of the
   * thread it is in, when it is in one, so that a change of it names the thread also after a restart, before anything
   * is read back. False when it was not queued.
   */
  async #edit(
    { channel, thread }: { channel: string; thread?: string },
    message: MessageId,
    body: { readonly withdrawn?: true; readonly answered?: true; readonly markdown?: string },
  ): Promise<boolean> {
    const name = fromHex(message.slice(-32));
    const root = message.length > 32 ? referenceOf(message.slice(0, -32)) : undefined;
    if (name.length !== 16 || (message.length > 32 && !root)) return false;
    const row = thread !== undefined && !root ? "outcome" : "change";
    // A decision ends its request itself (`Inbound`): what the core does with a decided one writes nothing.
    if (row === "outcome" && this.#inbound.decides(name, body.markdown !== undefined)) return true;
    const draft = item(row, writeItem(row, body), {
      re: { device: this.#self, name },
      thread: root ?? (thread === undefined ? undefined : referenceOf(thread)),
    });
    const queued = await this.#outbox.queue(fromHex(channel), draft).catch(() => false);
    if (queued) this.#inbound.end(name);
    return queued;
  }

  /**
   * A reply (3.8). While the prompt it is for has no closing item yet, what it writes is of the prompt's turn. Written
   * after it, or by a reply with no prompt of its own (a report turn, a scheduled run), it is of a turn no prompt
   * opened, which the reply ends, and no other reply does; after a restart such a reply goes on the turn taken up
   * again. A reply that is closed out writes a late text as a text of the thread's.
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
    const reports = inbound.reports;
    // The turn no prompt opened that this reply opened, or took from a scheduled run: it ends that one alone.
    let own: Report | undefined;
    // The closes of the thread's session seen when this reply was opened.
    const born = inbound.cuts(ref);
    const prompted = (): Writing | undefined =>
      reference
        ? inbound.closed(reference)
          ? undefined
          : inbound.turnOf(reference)
        : inbound.resumedTurn(ref);
    /**
     * Whether a deletion or a removal took what this reply writes: none of what it holds is written then. A close of the
     * session takes nothing from a reply whose prompt's turn is still open: another device's removal closes it too, and
     * what a deletion covers the outbox drops.
     */
    const severed = () =>
      (inbound.cuts(ref) !== born && !prompted()) ||
      (own !== undefined && reports.isCut(own.start));
    /** The turn a write of this reply is of; none when the start of a new one could not be queued. */
    const turn = async (): Promise<Writing | undefined> => {
      const given = prompted();
      if (given) return given;
      if (own && reports.writes(own)) return own;
      if (own && reports.isCut(own.start)) return undefined;
      // A scheduled run's turn is for the reply that renders it: not a closed-out one, nor a finished one.
      const taken = over || finished ? undefined : await this.#takeScheduled(threadKey);
      own = taken ?? (await reports.open(ref));
      if (!own || !reports.isCut(own.start)) return own;
      // This reply still renders the deleted run: what is asked meanwhile is its own, not a waiting prompt's.
      atWork(own);
      return undefined;
    };
    const atWork = (current: Writing) => {
      const report = current === own ? own : undefined;
      this.#writers.set(threadKey, { by: token, turn: current, report });
    };
    const atRest = () => {
      if (this.#writers.get(threadKey)?.by === token) this.#writers.delete(threadKey);
    };
    const write = async (row: "piece" | "text", content: string, re?: Reference) => {
      const name = random(16);
      const draft = item(row, content, { re, thread, name });
      const send = () => outbox.queue(fromHex(ref.channel), draft);
      if (await order.row(ref, name, token, send).catch(() => false)) names.push(name);
      else lost = true;
    };
    // The end of a turn no prompt opened is part of the reply's end.
    const endOwn = async () => {
      const sent = own && (await reports.end(own));
      if (sent === false) lost = true;
      else if (sent) names.push(sent);
    };
    // The lines written for this reply, by the core's id: the line's name, turn and `at`, the update as last
    // written, and whether a change has said how it ended.
    // A line is no part of `names`: one the outbox refuses must not make the reply unlanded (design 2.5).
    interface Written {
      name: Bytes;
      start: Reference;
      at: number;
      last: TaskUpdate;
      closed: boolean;
    }
    const lines = new Map<string, Written>();
    let finished = false;
    const lineOf = (u: TaskUpdate): Line => {
      const { id: _id, name: _name, startedAt, ...rest } = u;
      const ago = steady && startedAt !== null ? (steady.time() - startedAt) * 1000 : null;
      return { ...rest, startedAt: ago === null ? null : Math.round(wall() - ago) };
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
    /** The fields that changed from `before` to `after`, as written; one `after` no longer has is left out. */
    const difference = (before: TaskUpdate, after: TaskUpdate): LinePart => {
      const was = before as unknown as Record<string, unknown>;
      const is = after as unknown as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(lineOf(after)).filter(
          ([key]) => JSON.stringify(was[key]) !== JSON.stringify(is[key]),
        ),
      );
    };
    /** Writes what changed of the line `held`, ending it when `u` says it ended; true when queued. */
    const change = async (held: Written, fields: LinePart, u: TaskUpdate) => {
      // A deletion took the line with its turn.
      if (reports.isCut(held.start)) return false;
      const closes = !held.closed && ended(u.status);
      const content = fitLine("line-change", fields, REQUEST_ROOM, u.status === "error");
      if (content === undefined) return false;
      const re = { device: me, name: held.name };
      const draft = item("line-change", content, { re, thread, closes });
      const queued = await outbox.queue(fromHex(ref.channel), draft).catch(() => false);
      if (queued && closes) held.closed = true;
      return queued;
    };
    /** Writes the line of `u` whole; one that has already ended is ended by a change that says nothing more. */
    const first = async (u: TaskUpdate) => {
      if (severed()) return;
      const current = await turn();
      if (!current) return;
      // A line a finished reply writes belongs to work behind it: what is asked meanwhile is not its turn's.
      if (!finished) atWork(current);
      const at = current.texts.step();
      const content = fitLine("line", { ...lineOf(u), at }, REQUEST_ROOM);
      if (content === undefined) return;
      const name = random(16);
      // Before it is queued, which can be read back at once: the bot closes no line this process wrote.
      inbound.mine.add(toHex(name));
      const draft = item("line", content, { re: current.start, thread, name });
      const send = () => outbox.queue(fromHex(ref.channel), draft);
      await order.row(ref, name, token, send).catch(() => false);
      // Kept whether or not the queue said yes: a refusal is mostly a store write that failed after the draft
      // was held, so writing the line again would show one call twice.
      const held = { name, start: current.start, at, last: u, closed: false };
      lines.set(u.id, held);
      if (ended(u.status)) await change(held, {}, u);
    };
    const update = async (u: TaskUpdate, closing: boolean) => {
      const held = lines.get(u.id);
      if (!held) await first(u);
      else if (changed(held.last, u, closing)) {
        if (await change(held, difference(held.last, u), u)) held.last = u;
      }
      // A closed-out reply ends the turn a late line opened at once: nothing else of it will.
      if (over) await endOwn();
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
    let over = false; // closed out, what was held written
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
    const put = async (markdown: string) => {
      if (!markdown || severed()) return;
      const pieces = splitParts(markdown);
      if (over) {
        for (const piece of pieces)
          await write("text", writeItem("text", { markdown: piece, say: "say" }));
        return;
      }
      const current = await turn();
      if (!current) {
        // What was deleted is not lost: nothing of it is to be written.
        if (severed()) return;
        lost = true;
        return;
      }
      atWork(current);
      const at = current.texts.add(markdown);
      for (const piece of pieces)
        await write("piece", writeItem("piece", { at, markdown: piece }), current.start);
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
            await put(markdown);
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
      turnStarts() {
        // What a deleted turn still held is none of the next one's; a text of that one may follow at once.
        if (own && reports.isCut(own.start)) {
          disarm();
          buffer = "";
          own = undefined;
        }
        void enqueue(async () => {
          finished = false;
        });
      },
      task: writeLine,
      step: writeLine,
      finish: (closing, signal) =>
        enqueue(async () => {
          await flush();
          for (const u of closing) if (!signal?.aborted) await update(u, true);
          const worked = !finished;
          finished = true;
          // A scheduled run whose reply wrote nothing more: its turn is this reply's to end.
          if (worked && !prompted() && !(own && reports.writes(own)))
            own = (await this.#takeScheduled(threadKey)) ?? own;
          await endOwn();
          atRest();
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
          if (reports.isCut(held.start)) return;
          const kept = images.filter((one) => {
            if (one.data.length <= limit) return true;
            logger.warning(
              `dropped an image of call ${id}: ${one.data.length} bytes is over the limit`,
            );
            return false;
          });
          if (kept.length === 0) return;
          const name = random(16);
          inbound.mine.add(toHex(name));
          // A line of its own, with no words: it names the line whose images it holds.
          const content = writeItem("line", {
            at: held.at,
            title: "",
            status: "complete",
            of: toHex(held.name),
          });
          const files = kept.map((one, i) => ({
            bytes: one.data,
            type: one.mediaType,
            name: `image-${i + 1}.${IMAGE_EXTENSIONS[one.mediaType] ?? "img"}`,
          }));
          // Called, not awaited: `queueFile` seals and keeps the blob files before its first wait.
          const draft = { ...item("line", content, { re: held.start, thread, name }), files };
          void outbox
            .queueFile(fromHex(ref.channel), draft)
            .then(async (sent) => {
              if (sent !== "queued") {
                logger.warning(`dropped the images of call ${id}: ${sent}`);
                return;
              }
              // It has nothing more to say: it ends at once, or its thread would stay open.
              const done = { ...closingChange(), re: { device: me, name }, thread };
              await outbox.queue(fromHex(ref.channel), done);
            })
            .catch((error) =>
              logger.warning(`dropped the images of call ${id}: ${errorName(error)}`),
            );
        }),
      // A `work-done` after what is still held; the flag keeps the first one drawn (seam). It is no part of `names`,
      // so a refused one leaves the reply landed. A rejected queue keeps the flag: the draft is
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
          const fields = turnEndContent(turnEnd, wall(), ownerAlone(owner, fromHex(ref.channel)));
          // One with no length and no line would draw nothing, and would read as the mark that a work is done.
          if (fields.duration !== undefined || fields.session !== undefined) {
            const name = random(16);
            const draft = item("work-done", writeItem("work-done", fields), { thread, name });
            const put = () => outbox.queue(fromHex(ref.channel), draft);
            // The app draws it as a row only when it has a length: one with none is not counted.
            const queued = await (fields.duration ? order.row(ref, name, token, put) : put()).catch(
              () => undefined,
            );
            if (queued === undefined) return false;
            if (!queued) {
              turnEndShown = false;
              return false;
            }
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
        return enqueue(async () => {
          await endOwn();
          atRest();
          over = true;
          return !lost && outbox.holds(names);
        });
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
        await this.#text(ref.channel, say, markdown, ref.thread, answers, settings, at);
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
        const name = this.#random(16);
        const done = async () => {
          await this.#flushed(ref);
          const content = writeItem("work-done", durationMs === null ? {} : { durationMs });
          const draft = item("work-done", content, { thread: referenceOf(ref.thread), name });
          if (!(await this.#outbox.queue(fromHex(ref.channel), draft)))
            throw new ChatError("relay_not_queued", { failure: "failed" });
          return true;
        };
        if (await this.#quietly(ref, "work-done", done, false))
          this.#link?.pushes?.done(ref, name, durationMs);
      },
      // The run's own line, the first of a turn no prompt opened, which the run's reply goes on.
      scheduledRun: async (at) => {
        const run = async () => {
          await this.#flushed(ref);
          const key = `${ref.channel}/${ref.thread}`;
          const reports = this.#inbound.reports;
          // A run said again before a reply took the first one's turn goes into it.
          const held = await this.#scheduled.get(key);
          const opening = held && reports.writes(held) ? Promise.resolve(held) : reports.open(ref);
          this.#scheduled.set(key, opening);
          const turn = await opening;
          if (!turn) throw new ChatError("relay_not_queued", { failure: "failed" });
          const name = this.#random(16);
          this.#inbound.mine.add(toHex(name));
          const thread = referenceOf(ref.thread);
          const content = writeItem("line", {
            at: turn.texts.step(),
            title: SCHEDULED_RUN,
            status: "complete",
            scheduledAt: at,
          });
          const line = item("line", content, { re: turn.start, thread, name });
          const send = () => this.#outbox.queue(fromHex(ref.channel), line);
          if (!(await this.#order.row(ref, name, undefined, send)))
            throw new ChatError("relay_not_queued", { failure: "failed" });
          const done = { ...closingChange(), re: { device: this.#self, name }, thread };
          await this.#outbox.queue(fromHex(ref.channel), done);
        };
        await this.#quietly(ref, "run", run, undefined);
      },
      suggestNext: async (next) => {
        const cut = Array.from(next).slice(0, NEXT_LIMIT).join("");
        // An empty guess is none: the table takes no content for it.
        if (cut === "") return;
        const guess = async () => {
          await this.#flushed(ref);
          await this.#field(ref, { slot: "next", next: cut });
        };
        await this.#quietly(ref, "next", guess, undefined);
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
      ask: (requestId, request, title, prompt) => this.#ask(ref, requestId, request, title, prompt),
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
      share: async ({ name, title, content, prompt }) => {
        await this.#flushed(ref);
        const row = this.#random(16);
        // Recorded once the row is in the list, where its place is fixed.
        // A file asked for one of the owner's messages is of its turn, any other of the turn at work.
        const named = prompt === undefined ? undefined : referenceOf(prompt);
        const re =
          (named && this.#inbound.startOf(named)?.start) ?? (await this.#turnAtWork(ref))?.start;
        const draft = {
          ...item("text", writeItem("text", { markdown: "", title }), {
            re,
            thread: referenceOf(ref.thread),
            name: row,
          }),
          files: [{ bytes: content, type: "application/octet-stream", name }],
        };
        const sent = await this.#outbox.queueFile(fromHex(ref.channel), draft, () =>
          this.#order.queued(ref, row),
        );
        if (sent === "queued") return;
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
        // A scheduled run no reply wrote: nothing else would end its turn in this run.
        const run = await this.#takeScheduled(`${ref.channel}/${ref.thread}`);
        if (run) await this.#inbound.reports.end(run);
        this.#writers.delete(`${ref.channel}/${ref.thread}`);
        this.#order.forget(ref);
      },
    };
  }

  /**
   * The title as the thread's title field, which the app reads as the thread's name; the root keeps the owner's
   * words, so `keep` is never called. One not queued fails the call, and the next writes it again.
   */
  async titleThread(ref: ThreadRef, title: string): Promise<void> {
    const key = `${ref.channel}/${ref.thread}`;
    const before = this.#titles.get(key);
    if (before === title) return;
    // Taken before the await, so two calls with the same words write one.
    this.#titles.set(key, title);
    if (await this.#field(ref, { slot: "title", title })) return;
    if (this.#titles.get(key) === title)
      before === undefined ? this.#titles.delete(key) : this.#titles.set(key, before);
    throw new ChatError("relay_not_queued", { failure: "failed" });
  }

  channel(channel: string): ChannelChat {
    const text = (say: "say" | "tell") => async (markdown: string, answers?: MessageId) => {
      await this.#text(channel, say, markdown, undefined, answers);
    };
    return {
      // Placed in the outbox before the first await, as `bind.ts` relies on. The folder and the defaults it
      // says reach the app in the channel's state.
      notice: (markdown, answers) => this.#text(channel, "notice", markdown, undefined, answers),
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

  originOf(id: MessageId): string | undefined {
    return senderOf(id);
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
