import { bytesEqual } from "./bytes.ts";
import { activeDevices, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { openBlob } from "./files.ts";
import { head, type ItemHead, type ItemReading, readItem, rowOf, writeItem } from "./items.ts";
import {
  type Message,
  type MessageBody,
  type MessageFile,
  type MessageHeader,
  openMessage,
  type Reference,
} from "./messages.ts";
import type { Draft, OutboxItem, Run } from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Content, RowName } from "./table.ts";

/**
 * What the bot's store holds of a prompt, by `refKey`: it survives a restart (SD 5.8, "a bot set up again keeps what it decided").
 * `removed` is a prompt whose sender the log removed before the bot acted: said not read, and unlike `unread` never turned into a cut by the start of an earlier run.
 */
export type Decision = "started" | "done" | "cut" | "unread" | "removed";

/** A prompt, or a decision, the bot may act on: its sender and name, and its opened body. */
export interface Prompt {
  /** The channel the message is in. */
  channel: Bytes;
  ref: Reference;
  /** It is a `control`, started and closed as a prompt is (messages design 6). */
  control?: boolean | undefined;
  /** The request of the bot's own that this message answers: a decision, where a prompt has none. */
  answers?: Reference | undefined;
  /** The thread the message's header names, which what the bot writes about it takes (paged-history design 4.7). */
  thread?: Reference | undefined;
  body: MessageBody;
  /** The files of `body`, opened, in its order: the bot held them when it started, and does not fetch them again (5.12, point 7). */
  files: Bytes[];
}

/** Where in the relay's sequence a message is read: the bot's epoch, key and owner's log as they stood there (SD 5.8, conditions 1 to 3). */
export interface Place {
  /** The epoch the bot holds as current. */
  epoch: Bytes;
  /** Whether the bot is a recipient of it. */
  member: boolean;
  /** That epoch's key, when the bot holds it: no other epoch's. */
  key: Bytes | undefined;
  /** The owner's device log as the bot holds it, every entry checked (the model's `deviceLog`); it must name the bot. */
  log: readonly LoggedEntry[];
  /** How many entries of `log` the sequence has reached here (the model's `pass.logLen`). */
  length: number;
}

/**
 * A message the bot writes, for the caller to queue in `channel`: a `started` or a `not-run` that names the prompt, in the
 * thread the prompt is in (none for a root's), the `closing` or `ended` that names the turn's start (messages design 8), or
 * the `outcome` or `line-change` that ends a request or a line of its own.
 */
export type Notice = Draft & { re: Reference; name: Bytes; channel: Bytes };

/** Why a turn that did not end by itself is closed (messages design 6). */
type Cut = "restart" | "removed" | "stopped";

/** How a turn ended: `ended` when not by itself; `session`: false for a thread that holds no session. */
export type TurnEnding = Pick<Content<"closing">, "ended" | "session">;

/**
 * The item that ends a turn (messages design 5): a `closing` message that holds its texts, or `ended` for one that wrote
 * none. The message is whole here: its writer cuts it to the size of one.
 */
export function turnEnd(
  texts: readonly string[],
  { ended, session }: TurnEnding = {},
): ItemHead & { content: string } {
  return texts.length > 0
    ? { ...head("closing"), content: writeItem("closing", { texts: [...texts], ended, session }) }
    : { ...head("ended"), content: writeItem("ended", { ended, session }) };
}

/** The `line-change` that ends a line (messages design 5): `fields` are those that change with it. */
export const closingChange = (
  fields: Content<"line-change"> = {},
): ItemHead & { content: string } => ({
  ...head("line-change", true),
  content: writeItem("line-change", fields),
});

/** What the app reads on a line the bot closed after its own restart. */
const STOPPED = "Stopped: the bot restarted";

/** The answer of a control the bot started and cannot say the end of (messages design 6). */
const UNKNOWN = "Not known whether it was done.";

/** What the caller holds open in this process, which the end of a reading leaves as it is. */
export interface Running {
  /** A prompt handed on, taken up again or left for the next start: its turn is not closed. */
  prompt(ref: Reference): boolean;
  /** A turn no prompt opened that is at work. */
  report(start: Reference): boolean;
  /** A line or a request this process wrote: it gets no end here. */
  item(name: Bytes): boolean;
}

const still = () => false;
const NOTHING: Running = { prompt: still, report: still, item: still };

/** What reading one message asks of the caller: run `run`, then `answered`; `wait` leaves the message to be read again. */
export interface Step {
  run?: Prompt | undefined;
  wait?: boolean | undefined;
}

/** What the end of a reading asks of the caller: queue the notices; take each decision to the request it answers, if that still waits. */
export interface Settled {
  notices: Notice[];
  decisions: Prompt[];
}

/** A turn of the bot's: its start, the thread its closing item takes and the texts of its pieces. */
export interface TurnRead {
  start: Reference;
  thread: Reference | undefined;
  texts: string[];
  /** It has a piece the bot cannot open, so `texts` is not the whole of it. */
  partial: boolean;
}

/** A turn of the bot's as its start was read back. */
interface Turn {
  start: Reference;
  /** The prompt it answers; none for a turn with no prompt. */
  prompt: Reference | undefined;
  /** The thread the start's header names. */
  thread: Reference | undefined;
  channel: Bytes;
}

/** A prompt read and still with nothing of the bot's in the sequence, judged at the end of the reading. */
interface Met {
  re: Reference;
  thread: Reference | undefined;
  channel: Bytes;
  /** Why it is not run; none for one to start. */
  why?: NotRun | undefined;
}

type NotRun = "unreadable" | "relay-restarted" | "removed" | "newer-bot";

/** A line or a request of the bot's own, read back and not closed; `running`: a line that has not ended. */
interface Open {
  row: "line" | "request";
  channel: Bytes;
  ref: Reference;
  thread: Reference;
  running: boolean;
}

const unended = (status: string) => status === "pending" || status === "in_progress";
/** The keys of what the items of `queued` close. */
const closedBy = (queued: readonly OutboxItem[]) =>
  new Set(queued.flatMap((i) => (i.closes && i.re ? [refKey(i.re)] : [])));

/** The ciphertext of the blob a body's file names, `"gone"` when the relay says so, or `"wait"` when it does not answer; the entry says the size to fetch it by. */
export type Blobs = (file: MessageFile) => Bytes | "gone" | "wait";

const NONE: Step = {};

/**
 * What a bot acts on (security design 5.8), for the messages the caller accepted under 5.6 (the
 * check and the seen-set) and passes in the relay's order, each at its `Place`. `decided` is what the
 * store gave, which the reader goes on with: the caller stores `changes` after every call. The rest is in memory and starts again with a run.
 * A restart builds the reader again on the same store: what was started and not answered is a cut
 * and never run again. The caller drops the starts of prompts from its outbox (`dropStarts`), takes a new
 * seen-set, reads the sequence again from its start, and calls `caughtUp` only after a complete
 * pass, never after a `wait`. Nothing is written before that: `read` only takes in, and what the bot
 * owes (a start, a `not-run`, the end of a turn nothing closed) comes from `caughtUp`.
 */
export class BotReader {
  readonly decided: Map<string, Decision>;
  /** The decisions made and not yet handed to the store, which empties this when it takes them. */
  readonly changes = new Map<string, Decision>();
  #platform: Platform;
  #self: Bytes;
  #incarnation: Bytes;
  #run: Run;
  #warning: (control: Content<"control">) => string | undefined;
  #pending = new Map<string, Prompt>(); // prompts whose start is not read back
  #met = new Map<string, Met>(); // the prompts read since the last end of a reading, which `caughtUp` judges
  #wrote = new Set<string>(); // the prompts whose start or `not-run` the caller was given
  #decisions: Prompt[] = []; // the decisions read since the last end of a reading
  #gone = new Set<string>(); // the devices the log removed, `idKey` of their ids: memory, the reading says it again from position 0, and a rewind does not clear it
  #turns = new Map<string, Turn>(); // by the start's `refKey`
  #starts = new Map<string, string>(); // by the prompt's `refKey`, the start of its turn: the first one read
  #over = new Set<string>(); // the prompts said not run, or whose turn a tombstone says is over
  #closed = new Set<string>(); // the turns closed: as read, or by what the caller was given
  #pieces = new Map<string, Map<string, { at: number; markdown: string }>>(); // by the start's `refKey`, then by the piece's name
  // The controls read, by `refKey`: their turns end with a `control-answer`. With each, what the caller adds to `UNKNOWN`.
  #controls = new Map<string, string | undefined>();
  #partial = new Set<string>(); // the turns with a piece the bot cannot open
  #unended = new Map<string, Open>(); // the lines and requests nothing closed, by `refKey`
  #said = new Set<string>(); // those whose end the caller was given

  constructor(
    platform: Platform,
    self: Bytes,
    incarnation: Bytes,
    run: Run,
    decided: Map<string, Decision> = new Map(),
    warning: (control: Content<"control">) => string | undefined = () => undefined,
  ) {
    this.#platform = platform;
    this.#self = self;
    this.#incarnation = incarnation;
    this.#run = run;
    this.decided = decided;
    this.#warning = warning;
    for (const [key, state] of decided) if (state === "started") this.#decide(key, "cut"); // a run that died between its start and its answer
  }

  #decide(key: string, decision: Decision): void {
    if (this.decided.get(key) === decision) return;
    this.decided.set(key, decision);
    this.changes.set(key, decision);
  }

  /**
   * Reads the next message of the sequence: the bot's own (what it acted on) or one for it.
   * A second message with an earlier one's `slotKey` never comes here; one whose step is `wait` comes
   * again.
   */
  read(m: Message, place: Place, blobs: Blobs): Step {
    return bytesEqual(m.header.sender, this.#self)
      ? this.#own(m, place)
      : this.#act(m, place, blobs);
  }

  /** What a bot reads of its own in the sequence: there, and not in its store, is what it acted on. */
  #own(m: Message, place: Place): Step {
    const { re, run, thread, closes, channel, name } = m.header;
    const row = rowOf(m.header);
    const own = { device: this.#self, name };
    // A turn with no prompt has a start with no `re`. The caller says which are at work: the run in the header is the
    // one that sent the start, which may be a later one than the one that opened the turn.
    if (row === "started" && !re)
      this.#turns.set(refKey(own), { start: own, prompt: undefined, thread, channel });
    if (row === "line" || row === "line-change" || row === "request") this.#item(m, row, place);
    if (!re) return NONE;
    const key = refKey(re);
    if (row === "piece") this.#piece(key, m, place);
    else if (row === "not-run") {
      this.#over.add(key);
      this.#pending.delete(key);
      if (!this.decided.has(key)) this.#decide(key, "unread");
    } else if (closes) {
      // What ends a turn names its start.
      this.#close(key);
      this.#unended.delete(key);
      const prompt = row === "closing" ? this.#turns.get(key)?.prompt : undefined;
      // A run of an earlier life that did end: a message that says how it was cut leaves it cut.
      if (prompt && this.decided.get(refKey(prompt)) === "cut") {
        const read = this.#ownContent("closing", m, place);
        if (read?.is === "read" && read.value.ended === undefined)
          this.#decide(refKey(prompt), "done");
      }
    }
    if (row !== "started") return NONE;
    if (!this.#starts.has(key)) {
      this.#starts.set(key, refKey(own));
      this.#turns.set(refKey(own), { start: own, prompt: re, thread, channel });
    }
    const prompt = this.#pending.get(key);
    this.#pending.delete(key);
    // SD 5.8 has a start of the current run under an earlier incarnation, read back after "not run",
    // said cut; the model does not, and neither does this: it goes to the maintainer. Nothing runs either way.
    if (this.decided.has(key)) return NONE; // the first start in the sequence decided
    if (!prompt || !bytesEqual(run, this.#run.id)) {
      this.#decide(key, "cut"); // a start of an earlier run: it was cut, or its closing comes next
      return NONE;
    }
    if (this.#gone.has(idKey(prompt.ref.device))) {
      this.#decide(key, "removed"); // its sender was removed after the bot read it: not handed on
      return NONE;
    }
    this.#decide(key, "started");
    return { run: prompt };
  }

  /** What an item of the bot's own of the row `row` holds, with the key of its epoch. */
  #ownContent<N extends RowName>(
    row: N,
    m: Message,
    place: Place,
  ): ItemReading<Content<N>> | undefined {
    const opened =
      place.key && bytesEqual(place.epoch, m.header.epoch)
        ? openMessage(this.#platform, place.key, m)
        : undefined;
    return opened?.ok ? readItem(row, opened.value.content, "bot") : undefined;
  }

  /** A line or a request stays among the open ones until an item closes it; a change says whether a line still runs. */
  #item(m: Message, row: "line" | "line-change" | "request", place: Place): void {
    const h = m.header;
    const name = row === "line-change" ? h.re?.name : h.name;
    if (!name) return;
    const read = row === "request" ? undefined : this.#ownContent(row, m, place);
    const status = read?.is === "read" ? read.value.status : undefined;
    const ref = { device: this.#self, name };
    if (row === "line-change") {
      const held = this.#unended.get(refKey(ref));
      if (held && !h.closes && status !== undefined) held.running = unended(status);
      return;
    }
    this.#unended.set(refKey(ref), {
      row,
      channel: h.channel,
      ref,
      thread: h.thread ?? h.re ?? ref,
      running: status === undefined || unended(status), // one that cannot be read is taken as still running
    });
  }

  /** Keeps the text of a piece of the turn started by `key`, until something closes the turn. */
  #piece(key: string, m: Message, place: Place): void {
    if (this.#closed.has(key)) return;
    const h = m.header;
    const read = this.#ownContent("piece", m, place);
    if (read?.is !== "read") {
      this.#partial.add(key);
      return;
    }
    const pieces = this.#pieces.get(key) ?? new Map();
    this.#pieces.set(key, pieces.set(idKey(h.name), read.value));
  }

  #close(start: string): void {
    this.#closed.add(start);
    this.#pieces.delete(start);
    this.#partial.delete(start);
  }

  /**
   * A tombstone of the bot's own: its `re` says that the prompt it names was started and is over, or
   * that the turn it names needs no end, since a deletion takes a whole turn (messages design 8).
   */
  tombstone(h: Pick<MessageHeader, "sender" | "re">): void {
    if (!h.re || !bytesEqual(h.sender, this.#self)) return;
    if (bytesEqual(h.re.device, this.#self)) this.#close(refKey(h.re));
    else this.#over.add(refKey(h.re));
  }

  /**
   * A prompt, or a decision on a request of its own, the bot may act on, judged at its place in the
   * sequence. One from a device the owner's log does not show active gets nothing, as in the model.
   * The incarnation rule is a prompt's alone: a decision is taken only for a request that still waits
   * in this process, so it cannot be handed on twice.
   */
  #act(m: Message, place: Place, blobs: Blobs): Step {
    const h = m.header;
    const row = rowOf(h);
    if (!h.to || !bytesEqual(h.to, this.#self)) return NONE; // condition 4
    // Before any condition: a start of an earlier run is closed as what it answers, whoever sends now.
    const control = row === "control" ? this.#body(m, place) : undefined;
    if (row === "control") {
      const read = control && readItem("control", control.content, "bot");
      const warning = read?.is === "read" ? this.#warning(read.value) : undefined;
      this.#controls.set(refKey({ device: h.sender, name: h.name }), warning);
    }
    // An item of no row may be a later version's prompt or control: said, so that its sender knows (design 11).
    if (row !== "prompt" && row !== "control" && row !== "decision" && row !== undefined)
      return NONE;
    if (!bytesEqual(h.epoch, place.epoch)) return NONE; // condition 2
    // Condition 3, on the log as far as the sequence has read it. A log that does not name this bot
    // is not its owner's: the bot obeys its owner alone (invariant 1).
    const log = place.log.slice(0, place.length);
    if (!namedDevices(this.#platform, log).has(idKey(this.#self))) return NONE;
    if (!activeDevices(this.#platform, log).has(idKey(h.sender))) return NONE;
    const ref = { device: h.sender, name: h.name };
    const found = { channel: h.channel, ref, thread: h.thread };
    if (row === "decision") {
      if (!h.re) return NONE;
      const opened = this.#open(this.#body(m, place), blobs);
      if (opened === "wait") return { wait: true };
      // One the bot cannot read does nothing: the request stays open.
      if (opened && readItem("decision", opened.body.content, "bot").is === "read")
        this.#decisions.push({ ...found, answers: h.re, ...opened });
      return NONE;
    }
    const key = refKey(ref);
    // One an earlier run decided not to run is still met: its `not-run` may never have been written.
    const held = this.decided.get(key);
    if (held !== undefined && held !== "unread" && held !== "removed") return NONE;
    if (this.#pending.has(key) || this.#met.has(key)) return NONE;
    const met: Met = { re: ref, thread: h.thread, channel: h.channel };
    if (held === "removed") {
      this.#met.set(key, { ...met, why: "removed" });
      return NONE;
    }
    if (row === undefined) {
      this.#refuseMet(key, met, "unread", "newer-bot");
      return NONE;
    }
    if (!bytesEqual(h.incarnation, this.#incarnation)) {
      this.#met.set(key, { ...met, why: "relay-restarted" }); // taken before the relay last started: perhaps run under it
      return NONE;
    }
    // One decided `unread` is never acted on: its files are not fetched again.
    const body = row === "control" ? control : this.#body(m, place);
    const opened = this.#open(body, held ? () => "gone" : blobs);
    if (opened === "wait") return { wait: true }; // no answer: read again later, never "not read"
    const read =
      opened && readItem(row === "control" ? "control" : "prompt", opened.body.content, "bot");
    if (held || !opened || read?.is !== "read") {
      // Never acted on later, when a key arrives.
      this.#refuseMet(key, met, "unread", read?.is === "unknown" ? "newer-bot" : "unreadable");
      return NONE;
    }
    this.#pending.set(key, { ...found, ...opened, ...(row === "control" && { control: true }) });
    this.#met.set(key, met);
    return NONE;
  }

  /** The body of `m`, for a recipient that holds the key. */
  #body(m: Message, place: Place): MessageBody | undefined {
    const opened =
      place.member && place.key ? openMessage(this.#platform, place.key, m) : undefined;
    return opened?.ok ? opened.value : undefined;
  }

  /** `body` and the files of `m`: every file named is held and opens (5.12, point 7). */
  #open(
    body: MessageBody | undefined,
    blobs: Blobs,
  ): { body: MessageBody; files: Bytes[] } | "wait" | undefined {
    if (!body) return undefined;
    const files: Bytes[] = [];
    for (const f of body.files) {
      const blob = blobs(f);
      if (blob === "wait") return "wait";
      const file = blob === "gone" ? undefined : openBlob(this.#platform, f.blob, f.fileKey, blob);
      if (!file?.ok) return undefined; // the first file that fails decides
      files.push(file.value);
    }
    return { body, files };
  }

  #refuseMet(key: string, met: Met, decision: Decision, why: NotRun): void {
    this.#decide(key, decision);
    this.#pending.delete(key);
    this.#met.set(key, { ...met, why });
  }

  /** Whether a decision on the bot's request `request` is read and not yet given to the caller. */
  replying(request: Reference): boolean {
    const key = refKey(request);
    return this.#decisions.some(({ answers }) => answers && refKey(answers) === key);
  }

  /**
   * The log removed `devices` (a `remove`, or a `reset` that drops them), read at its place in the sequence. Returns the devices not removed before, which
   * the caller stops the work of once (a pass read again from 0 says the removal again). A prompt of theirs the bot has read and not handed on is decided
   * `removed`, and said at the end of the reading; one the store already decided is left (a deletion's `cutNow` can leave a key pending).
   * A prompt past its hand-on is the caller's, `refuse` and its stop.
   */
  removed(devices: Bytes[]): Bytes[] {
    const fresh = devices.filter((d) => !this.#gone.has(idKey(d)));
    for (const d of fresh) this.#gone.add(idKey(d));
    for (const [key, { ref, thread, channel }] of this.#pending) {
      if (!this.#gone.has(idKey(ref.device)) || this.decided.has(key)) continue;
      this.#refuseMet(key, { re: ref, thread, channel }, "removed", "removed");
    }
    for (const [key, met] of this.#met) {
      if (!this.#gone.has(idKey(met.re.device)) || this.decided.has(key)) continue;
      this.#refuseMet(key, met, "removed", "removed");
    }
    return fresh;
  }

  /**
   * The caller's hand-on of `run`: `undefined` when its sender is not removed, so the caller goes on; otherwise the notices to queue
   * (empty for a decision, and when the store already decided the prompt another way, a cut by a deletion), and the caller does not hand it on.
   * `queued` is the outbox.
   */
  refuse(run: Prompt, queued: readonly OutboxItem[] = []): Notice[] | undefined {
    if (!this.#gone.has(idKey(run.ref.device))) return undefined;
    const key = refKey(run.ref);
    if (run.answers || this.decided.get(key) !== "started") return [];
    this.#decide(key, "removed");
    const start = this.#starts.get(key);
    return start
      ? this.#cut(start, "removed", queued)
      : [this.#notRun({ re: run.ref, thread: run.thread, channel: run.channel }, "removed")];
  }

  /**
   * The bot's own close ended the run of `re` before its answer (a removal's, which is said `removed`, or another,
   * `stopped`): its turn is said ended and never answered. A turn whose start is not read back has none to name.
   * `queued` is the outbox, whose pieces count.
   */
  cutNow(
    re: Reference,
    why: "removed" | "stopped" = "stopped",
    queued: readonly OutboxItem[] = [],
  ): Notice[] {
    this.#decide(refKey(re), "cut");
    const start = this.#starts.get(refKey(re));
    return start ? this.#cut(start, why, queued) : [];
  }

  /**
   * The one end of the turn started by `key`, said once: nothing when it is closed, or when an item of `queued` closes
   * it. A turn that wrote texts ends with a message that holds them, any other with `ended` (messages design 5).
   */
  #cut(key: string, why: Cut, queued: readonly OutboxItem[]): Notice[] {
    const turn = this.#turns.get(key);
    if (!turn || this.#closed.has(key)) return [];
    if (closedBy(queued).has(key)) return [];
    // With a piece it cannot open the bot has not the whole text, and a closing message would hide that piece.
    const texts = this.#partial.has(key) ? [] : this.#texts(key, queued);
    this.#close(key);
    // It names the start, which is no root: it carries the thread also where that is the prompt's own.
    const thread = turn.thread ?? turn.prompt;
    const name = this.#platform.random(16);
    const control = turn.prompt && refKey(turn.prompt);
    const end =
      control === undefined || !this.#controls.has(control)
        ? turnEnd(texts, { ended: why })
        : {
            ...head("control-answer"),
            content: writeItem("control-answer", {
              markdown: [UNKNOWN, this.#controls.get(control)].filter(Boolean).join(" "),
              unknown: true,
            }),
          };
    return [{ ...end, re: turn.start, thread, channel: turn.channel, name }];
  }

  #notRun(prompt: Met, why: NotRun): Notice {
    return this.#notice("not-run", prompt, { why });
  }

  #notice<N extends "started" | "not-run">(
    row: N,
    { re, thread, channel }: Pick<Met, "re" | "thread" | "channel">,
    content: Content<N>,
  ): Notice {
    const name = this.#platform.random(16);
    return { ...head(row), re, thread, channel, name, content: writeItem(row, content) };
  }

  /**
   * The end of a reading: the bot has read to the relay's end. It gives what is owed and nothing in
   * the sequence or in `queued` (the outbox, which holds what the bot wrote and has not read back)
   * answers: the start of a prompt, the `not-run` of one it does not run, the closing item of each
   * turn that has none, and the end of each request and line that has none, `running` saying what the
   * caller holds open. With it come the decisions read, for the requests the caller still waits on.
   */
  caughtUp(queued: readonly OutboxItem[] = [], running: Partial<Running> = {}): Settled {
    const held = { ...NOTHING, ...running };
    const over = new Set(this.#over);
    for (const item of queued) {
      const row = item.re && rowOf(item);
      if (item.re && (row === "started" || row === "not-run")) over.add(refKey(item.re));
    }
    const notices: Notice[] = [];
    for (const [key, met] of this.#met) {
      // A turn read is closed below; one over, or already given to the caller, is owed nothing more.
      if (this.#starts.has(key) || over.has(key) || this.#wrote.has(key)) continue;
      if (met.why === "relay-restarted") {
        // Said at the end, so that a start of an earlier run, later in the sequence, is read first.
        if (this.decided.has(key) && this.decided.get(key) !== "unread") continue;
        this.#decide(key, "unread");
      }
      if (met.why) notices.push(this.#notRun(met, met.why));
      else if (this.#pending.has(key)) notices.push(this.#notice("started", met, {}));
      else continue;
      this.#wrote.add(key);
    }
    this.#met.clear();
    for (const [key, turn] of this.#turns) {
      if (this.#atWork(turn, held)) continue;
      const removed = turn.prompt !== undefined && this.#gone.has(idKey(turn.prompt.device));
      notices.push(...this.#cut(key, removed ? "removed" : "restart", queued));
    }
    notices.push(...this.#endOpen(queued, held));
    const decisions = this.#decisions.filter((d) => !this.#gone.has(idKey(d.ref.device)));
    this.#decisions = [];
    return { notices, decisions };
  }

  /** Whether `turn` goes on in this process: a turn taken up again is at work though its prompt was decided cut. */
  #atWork({ start, prompt }: Turn, running: Running): boolean {
    if (!prompt) return running.report(start);
    return this.decided.get(refKey(prompt)) === "started" || running.prompt(prompt);
  }

  /** The end of each request and line no item closes: a request is withdrawn, a line stopped, or ended with nothing changed. */
  #endOpen(queued: readonly OutboxItem[], running: Running): Notice[] {
    const closing = closedBy(queued);
    return [...this.#unended].flatMap(([key, { row, channel, ref, thread, running: runs }]) => {
      if (closing.has(key) || this.#said.has(key) || running.item(ref.name)) return [];
      this.#said.add(key);
      const end =
        row === "request"
          ? { ...head("outcome"), content: writeItem("outcome", { withdrawn: true }) }
          : closingChange(runs ? { status: "error", output: STOPPED, details: null } : {});
      return [{ ...end, re: ref, thread, channel, name: this.#platform.random(16) }];
    });
  }

  /** The caller could not queue the end of the request or line `re`: the next end of a reading gives it again. */
  unwritten(re: Reference): void {
    this.#said.delete(refKey(re));
  }

  /** Whether the turn of `prompt` needs nothing more: closed, as read or by an item of `queued`, or over with no start read. */
  done(prompt: Reference, queued: readonly OutboxItem[]): boolean {
    const key = refKey(prompt);
    const start = this.#starts.get(key);
    if (start === undefined) return this.#over.has(key);
    return this.#closed.has(start) || closedBy(queued).has(start);
  }

  /** The texts of the turn started by `key`, in order: its pieces read, then those in `queued`, the ones of one `at` joined. */
  #texts(key: string, queued: readonly OutboxItem[]): string[] {
    const pieces = new Map(this.#pieces.get(key));
    for (const item of queued) {
      if (!item.re || rowOf(item) !== "piece" || refKey(item.re) !== key) continue;
      const read = readItem("piece", item.content, "bot");
      if (read.is === "read") pieces.set(idKey(item.name), read.value);
    }
    const texts = new Map<number, string>();
    for (const { at, markdown } of pieces.values()) texts.set(at, (texts.get(at) ?? "") + markdown);
    return [...texts.values()];
  }

  /** The turn of `prompt`, once its start is read back; `queued` is the outbox, whose pieces count. */
  turn(prompt: Reference, queued: readonly OutboxItem[] = []): TurnRead | undefined {
    const key = this.#starts.get(refKey(prompt));
    const turn = key === undefined ? undefined : this.#turns.get(key);
    if (key === undefined || !turn) return undefined;
    const texts = this.#texts(key, queued);
    return {
      start: turn.start,
      thread: turn.thread ?? prompt,
      texts,
      partial: this.#partial.has(key),
    };
  }

  /**
   * Served under a new incarnation: it forgets every start it decided and did not read back (SD 5.8), what it read of
   * closings, lines and requests, and what it knows of the turns but those at work, `running` saying what the caller
   * holds open. The caller reads the sequence again from the start.
   */
  newIncarnation(incarnation: Bytes, running: Partial<Running> = {}): void {
    const held = { ...NOTHING, ...running };
    this.#incarnation = incarnation;
    this.#closed.clear(); // the new sequence may lack a closing item the old one held
    this.#unended.clear();
    this.#said.clear();
    this.#pending.clear();
    this.#wrote.clear();
    this.#decisions = [];
    this.#over.clear();
    for (const [key, { why }] of this.#met)
      if (!why || why === "relay-restarted") this.#met.delete(key);
    for (const [key, turn] of this.#turns) {
      if (this.#atWork(turn, held)) continue;
      const { prompt } = turn;
      this.#turns.delete(key);
      this.#pieces.delete(key);
      this.#partial.delete(key);
      if (prompt) this.#starts.delete(refKey(prompt));
    }
  }

  /** Forgets the pending prompts `covered` names, files included: their start never lands. */
  forgetIf(covered: (prompt: Prompt) => boolean): void {
    for (const [key, prompt] of this.#pending) if (covered(prompt)) this.#pending.delete(key);
  }

  /** The run has answered `ref`: the caller has queued the closing item of its turn. */
  answered(ref: Reference): void {
    this.#decide(refKey(ref), "done");
    this.#pending.delete(refKey(ref));
    const start = this.#starts.get(refKey(ref));
    if (start !== undefined) this.#close(start);
  }
}
