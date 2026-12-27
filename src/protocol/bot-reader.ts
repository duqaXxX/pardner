import { bytesEqual } from "./bytes.ts";
import { activeDevices, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { openBlob } from "./files.ts";
import {
  KIND_ANSWER,
  KIND_CUT,
  KIND_PROMPT,
  KIND_REPLY,
  KIND_REQUEST,
  KIND_START,
  KIND_UNREAD,
} from "./kinds.ts";
import {
  cutName,
  type Message,
  type MessageBody,
  type MessageFile,
  openMessage,
  type Reference,
  unreadName,
} from "./messages.ts";
import type { Run } from "./outbox.ts";
import type { Bytes, Platform } from "./platform.ts";

/**
 * What the bot's store holds of a prompt, by `refKey`: it survives a restart (SD 5.8, "a bot set up again keeps what it decided").
 * `removed` is a prompt whose sender the log removed before the bot acted: said not read, and unlike `unread` never turned into a cut by the start of an earlier run.
 */
export type Decision = "started" | "done" | "cut" | "unread" | "removed";

/** A prompt, or a reply, the bot may act on: its sender and name, and its opened body. */
export interface Prompt {
  /** The channel the message is in. */
  channel: Bytes;
  ref: Reference;
  /** The request of the bot's own that this message answers: a reply (kind 10), where a prompt has none. */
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

/** A message the bot writes, for the caller to queue with its content: a start (3), a cut (6) or a not-read notice (7), naming the prompt, in the thread the prompt is in (none for a root's). */
export interface Notice {
  kind: typeof KIND_START | typeof KIND_CUT | typeof KIND_UNREAD;
  re: Reference;
  thread?: Reference | undefined;
  name: Bytes;
  /** A kind 6 or 7 only: the prompt was stopped or refused because its sender was removed. The caller writes it as `{"why":"removed"}`, and `{}` without it. */
  why?: "removed";
}

/** The notices for one prompt a removal stopped before it ran, with the channel the prompt is in (the caller's own map of channels is cleared at every rest). */
export interface Refused {
  channel: Bytes;
  notices: Notice[];
}

/** What reading one message asks of the caller: queue the notices; run `run`, then `answered`; `wait` leaves the message to be read again. */
export interface Step {
  notices: Notice[];
  run?: Prompt | undefined;
  wait?: boolean | undefined;
}

/** The ciphertext of the blob a body's file names, `"gone"` when the relay says so, or `"wait"` when it does not answer; the entry says the size to fetch it by. */
export type Blobs = (file: MessageFile) => Bytes | "gone" | "wait";

const NONE: Step = { notices: [] };

/**
 * What a bot acts on (security design 5.8), for the messages the caller accepted under 5.6 (the
 * check and the seen-set) and passes in the relay's order, each at its `Place`. `decided` is what the
 * store gave, which the reader goes on with: the caller stores `changes` after every call. The rest is in memory and starts again with a run.
 * A restart builds the reader again on the same store: what was started and not answered is a cut
 * and never run again. The caller drops the starts of its outbox (`dropStarts`), takes a new
 * seen-set, reads the sequence again from its start, and calls `caughtUp` only after a complete
 * pass, never after a `wait`.
 */
export class BotReader {
  readonly decided: Map<string, Decision>;
  /** The decisions made and not yet handed to the store, which empties this when it takes them. */
  readonly changes = new Map<string, Decision>();
  #platform: Platform;
  #self: Bytes;
  #incarnation: Bytes;
  #run: Run;
  #pending = new Map<string, Prompt>(); // prompts whose start the bot has written
  #late = new Map<string, { re: Reference; thread: Reference | undefined; channel: Bytes }>(); // prompts of another incarnation, which it does not run
  #gone = new Set<string>(); // the devices the log removed, `idKey` of their ids: memory, the reading says it again from position 0, and a rewind does not clear it
  #requests = new Set<string>(); // the requests (kind 9) it wrote and has read in this pass: what a reply may name
  #said = new Set<string>(); // the cuts said in this run

  constructor(
    platform: Platform,
    self: Bytes,
    incarnation: Bytes,
    run: Run,
    decided: Map<string, Decision> = new Map(),
  ) {
    this.#platform = platform;
    this.#self = self;
    this.#incarnation = incarnation;
    this.#run = run;
    this.decided = decided;
    for (const [key, state] of decided) if (state === "started") this.#decide(key, "cut"); // a run that died between its start and its answer
  }

  #decide(key: string, decision: Decision): void {
    if (this.decided.get(key) === decision) return;
    this.decided.set(key, decision);
    this.changes.set(key, decision);
  }

  /**
   * Reads the next message of the sequence: the bot's own (what it acted on) or a prompt for it.
   * A second message with an earlier one's `slotKey` never comes here; one whose step is `wait` comes
   * again.
   */
  read(m: Message, place: Place, blobs: Blobs): Step {
    return bytesEqual(m.header.sender, this.#self) ? this.#own(m) : this.#act(m, place, blobs);
  }

  /** What a bot reads of its own in the sequence: there, and not in its store, is what it acted on. */
  #own(m: Message): Step {
    const { kind, re, run, thread } = m.header;
    if (!re) return NONE;
    const key = refKey(re);
    if (kind === KIND_REQUEST)
      this.#requests.add(refKey({ device: this.#self, name: m.header.name }));
    const state = this.decided.get(key);
    if (kind === KIND_UNREAD) {
      if (!state) this.#decide(key, "unread");
      this.#pending.delete(key);
    }
    if (kind === KIND_ANSWER && state === "cut") this.#decide(key, "done"); // a run of an earlier life that did end
    if (kind !== KIND_START) return NONE;
    if (state) this.#pending.delete(key);
    // SD 5.8 has a start of the current run under an earlier incarnation, read back after "not run",
    // said cut; the model does not, and neither does this: it goes to the maintainer. Nothing runs either way.
    // A prompt it said it does not run, whose start of an earlier run comes later: that run was cut.
    if (state === "cut" || (state === "unread" && !bytesEqual(run, this.#run.id)))
      return this.#cut(re, thread);
    if (state) return NONE; // the first start in the sequence decided
    const prompt = this.#pending.get(key);
    if (!prompt || !bytesEqual(run, this.#run.id)) {
      this.#decide(key, "cut"); // a start of an earlier run: it was cut, or its answer comes next
      return this.#cut(re, thread);
    }
    if (this.#gone.has(idKey(prompt.ref.device))) {
      this.#pending.delete(key); // its sender was removed after the bot read it: not handed on (a pass read again meets the removal before the start)
      return { notices: this.#removed(prompt.ref, prompt.thread) };
    }
    this.#decide(key, "started");
    this.#pending.delete(key); // handed on: `decided` holds the key now
    return { notices: [], run: prompt };
  }

  /**
   * A prompt, or a reply to a request of its own, the bot may act on, judged at its place in the
   * sequence: the bot writes its start. One from a device the owner's log does not show active gets
   * no notice, as in the model. The incarnation rule is a prompt's alone: a reply handed on twice is
   * harmless, since the core answers false for a request no longer waiting (ledger, "The model's reply rule").
   */
  #act(m: Message, place: Place, blobs: Blobs): Step {
    const h = m.header;
    if ((h.kind !== KIND_PROMPT && h.kind !== KIND_REPLY) || !h.to || !bytesEqual(h.to, this.#self))
      return NONE; // condition 4
    if (!bytesEqual(h.epoch, place.epoch)) return NONE; // condition 2
    // Condition 3, on the log as far as the sequence has read it. A log that does not name this bot
    // is not its owner's: the bot obeys its owner alone (invariant 1).
    const log = place.log.slice(0, place.length);
    if (!namedDevices(this.#platform, log).has(idKey(this.#self))) return NONE;
    if (!activeDevices(this.#platform, log).has(idKey(h.sender))) return NONE;
    if (h.kind === KIND_REPLY && !(h.re && this.#requests.has(refKey(h.re)))) return NONE; // answers no request of this bot's, read earlier
    const re = { device: h.sender, name: h.name };
    const key = refKey(re);
    if (this.decided.get(key) === "cut") return this.#cut(re, h.thread); // its store holds the cut, whose start a relay that went back may lack
    if (this.decided.has(key) || this.#pending.has(key) || this.#late.has(key)) return NONE;
    if (h.kind === KIND_PROMPT && !bytesEqual(h.incarnation, this.#incarnation)) {
      this.#late.set(key, { re, thread: h.thread, channel: h.channel }); // taken before the relay last started: perhaps run under it
      return NONE;
    }
    // Readable: a recipient that holds the key, and every file named is held and opens (5.12, point 7).
    const opened =
      place.member && place.key ? openMessage(this.#platform, place.key, m) : undefined;
    let body = opened?.ok ? opened.value : undefined;
    const files: Bytes[] = [];
    for (const f of body?.files ?? []) {
      const blob = blobs(f);
      if (blob === "wait") return { notices: [], wait: true }; // no answer: read again later, never "not read"
      const file = blob === "gone" ? undefined : openBlob(this.#platform, f.blob, f.fileKey, blob);
      if (!file?.ok) {
        body = undefined; // the first file that fails decides
        break;
      }
      files.push(file.value);
    }
    if (!body) {
      this.#decide(key, "unread"); // never acted on later, when a key arrives
      return {
        notices: [
          { kind: KIND_UNREAD, re, thread: h.thread, name: unreadName(this.#platform, re) },
        ],
      };
    }
    this.#pending.set(key, {
      channel: h.channel,
      ref: re,
      answers: h.kind === KIND_REPLY ? h.re : undefined,
      thread: h.thread,
      body,
      files,
    });
    return {
      notices: [{ kind: KIND_START, re, thread: h.thread, name: this.#platform.random(16) }],
    }; // it acts when it reads this back
  }

  /** Whether a reply to the bot's request `request` is read and not yet handed on or refused: its start is not read back. */
  replying(request: Reference): boolean {
    const key = refKey(request);
    return [...this.#pending.values()].some(({ answers }) => answers && refKey(answers) === key);
  }

  /**
   * The log removed `devices` (a `remove`, or a `reset` that drops them), read at its place in the sequence. Returns the devices not removed before, which
   * the caller stops the work of once (a pass read again from 0 says the removal again), and a notice for each prompt of theirs the bot has read and not
   * handed on: the start is written and not read back, or it was taken under another incarnation. Each is decided `removed`; one the store already decided
   * is left (a deletion's `cutNow` can leave a key pending). A prompt past its hand-on is the caller's, `refuse` and its stop.
   */
  removed(devices: Bytes[]): { devices: Bytes[]; refused: Refused[] } {
    const fresh = devices.filter((d) => !this.#gone.has(idKey(d)));
    for (const d of fresh) this.#gone.add(idKey(d));
    const refused: Refused[] = [];
    for (const [key, prompt] of this.#pending) {
      if (!this.#gone.has(idKey(prompt.ref.device)) || this.decided.has(key)) continue;
      this.#pending.delete(key);
      refused.push({ channel: prompt.channel, notices: this.#removed(prompt.ref, prompt.thread) });
    }
    for (const [key, { re, thread, channel }] of this.#late) {
      if (!this.#gone.has(idKey(re.device)) || this.decided.has(key)) continue;
      this.#late.delete(key);
      refused.push({ channel, notices: this.#removed(re, thread) });
    }
    return { devices: fresh, refused };
  }

  /**
   * The caller's hand-on of `run` (it was decided started): `undefined` when its sender is not removed, so the caller goes on; otherwise the notices to queue
   * (empty when the store already decided it another way, a cut by a deletion), and the caller does not hand it on.
   */
  refuse(run: Prompt): Notice[] | undefined {
    if (!this.#gone.has(idKey(run.ref.device))) return undefined;
    if (this.decided.get(refKey(run.ref)) !== "started") return [];
    return this.#removed(run.ref, run.thread);
  }

  #removed(re: Reference, thread: Reference | undefined): Notice[] {
    this.#decide(refKey(re), "removed");
    return [
      { kind: KIND_UNREAD, re, thread, name: unreadName(this.#platform, re), why: "removed" },
    ];
  }

  /**
   * The bot's own close ended the run of `re` (in `thread`, if it is in one) before its answer (a deletion's, or a removal's, which says `why`): it is said
   * cut, as a restart's would, and never answered.
   */
  cutNow(re: Reference, thread?: Reference, why?: "removed"): Notice[] {
    this.#decide(refKey(re), "cut");
    return this.#cut(re, thread, why).notices;
  }

  /** The bot says a run was cut, in a message named after the prompt, once in a run. */
  #cut(re: Reference, thread: Reference | undefined, why?: "removed"): Step {
    const key = refKey(re);
    if (this.#said.has(key)) return NONE;
    this.#said.add(key);
    return {
      notices: [
        { kind: KIND_CUT, re, thread, name: cutName(this.#platform, re), ...(why && { why }) },
      ],
    };
  }

  /**
   * Once the bot has read to the relay's end, the prompts of another incarnation it did not act on
   * are said not run, each in a message named after the prompt. Said at the end, so that a start of
   * its own of an earlier run, later in the sequence, is read first and the prompt is shown cut.
   */
  caughtUp(): Notice[] {
    const notices: Notice[] = [];
    for (const [key, { re, thread }] of this.#late) {
      if (this.decided.has(key)) continue;
      this.#decide(key, "unread");
      notices.push({ kind: KIND_UNREAD, re, thread, name: unreadName(this.#platform, re) });
    }
    this.#late.clear();
    return notices;
  }

  /**
   * Served under a new incarnation: it forgets every start it decided and did not read back (SD 5.8).
   * The caller reads the sequence again from the start.
   */
  newIncarnation(incarnation: Bytes): void {
    this.#incarnation = incarnation;
    this.#pending.clear();
    this.#requests.clear(); // read again from the start: a reply names a request read earlier in that pass
  }

  /** Forgets the pending prompts `covered` names, files included: their start never lands. */
  forgetIf(covered: (prompt: Prompt) => boolean): void {
    for (const [key, prompt] of this.#pending) if (covered(prompt)) this.#pending.delete(key);
  }

  /** The run has answered `ref`: the caller has queued the answer. */
  answered(ref: Reference): void {
    this.#decide(refKey(ref), "done");
    this.#pending.delete(refKey(ref));
  }
}
