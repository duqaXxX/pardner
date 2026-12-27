/**
 * What the bot sends (design 3.6): the stored outbox of each channel, built once in an open epoch
 * whose key the bot holds and sent again as the same bytes until the bot reads the message back
 * (SD 5.6, 5.9), the relay's results, and the epochs the bot starts when a channel is closed, aged or
 * out of counters (SD 5.4, 5.7). The run and its counters live in memory alone: a new start is a new
 * run, so no sender key and counter is used twice (crypto.md 1). A reply's parts are split at 64 KiB by the provider (3.8).
 */
import { join } from "node:path";
import { fill, texts } from "../../core/port.ts";
import { bytesEqual, jsonObject } from "../../protocol/bytes.ts";
import { buildDeletion, type Held } from "../../protocol/deletion.ts";
import { refKey } from "../../protocol/device-reader.ts";
import { buildEpoch, type HistorySeal, tickEpoch } from "../../protocol/epochs.ts";
import { deviceId, signedId } from "../../protocol/ids.ts";
import { makeSeal, sealKey, seals, startOf } from "../../protocol/keeper.ts";
import {
  ITEM,
  KIND_PROFILE,
  KIND_START,
  KIND_STATE,
  KIND_USAGE,
  type SubmitKind,
} from "../../protocol/kinds.ts";
import { buildEntryZero, spaceNonce } from "../../protocol/member-log.ts";
import { messageChecker, type Reference } from "../../protocol/messages.ts";
import {
  append,
  build,
  chainedTo,
  type Draft,
  deletionItem,
  dropCovered,
  dropStarts,
  KIND_DELETION,
  type OutboxItem,
  putAccepted,
  putAgain,
  queue,
  type Run,
  readBack,
  rebuild,
  stillOwed,
  toPut,
} from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import type { Out, Reading } from "../../protocol/reading.ts";
import { BlobFiles } from "./blob-files.ts";
import { toHex } from "./hex.ts";
import { codeSpan } from "./markup.ts";
import { type Pairing, SIGN } from "./pairing.ts";
import type { Appending, Store } from "./store.ts";

const DELETED = 12; // the relay's result for a message or a deletion a deletion covers
const BUILT = "relay: a message could not be built, nothing is sent until the next read";
const MISSING = 7; // the relay's result for a message that names a blob it lacks
const EMPTY = new Uint8Array(0); // the `blob` of a file in the outbox: its bytes are a blob file

/** What `queueFile` says: the message is in the outbox, or why the file did not get there (design G 3.5). */
export type FileSent = "queued" | "too-large" | "refused" | "not-queued";

const lostText = (name: string) => fill(texts.FILE_LOST, { file: codeSpan(name) });
/** Why the relay did not take a file, as the owner reads it in `SHARE_REFUSED`. */
export const TOO_LARGE_FOR_RELAY = "it is too large for the relay";
export const NOT_TAKEN_BY_RELAY = "the relay did not take it";
/** The bot's own failure: the copy could not be kept or the store did not write. */
export const NOT_SENT = "the bot could not send it";
const reasonOf = (code: number | undefined) =>
  code === 8 ? TOO_LARGE_FOR_RELAY : code === undefined ? NOT_SENT : NOT_TAKEN_BY_RELAY;
export const refusedText = (name: string, code: number | undefined) =>
  fill(texts.SHARE_REFUSED, { path: codeSpan(name), error: reasonOf(code) });
/** The panels whose answer is a list or a result, not a file the owner knows by name. */
type ListPanel =
  | "files"
  | "agent"
  | "github"
  | "issue-templates"
  | "issue"
  | "commit"
  | "github-item"
  | "updates"
  | "update"
  | "usage";
const LIST_REFUSED = {
  files: texts.PANEL_LIST_REFUSED,
  agent: texts.AGENT_ANSWER_REFUSED,
  github: texts.PANEL_HOST_LIST_REFUSED,
  commit: texts.COMMIT_ANSWER_REFUSED,
  "github-item": texts.PANEL_ITEM_ANSWER_REFUSED,
  issue: texts.ISSUE_ANSWER_REFUSED,
  updates: texts.UPDATES_ANSWER_REFUSED,
  update: texts.UPDATE_ANSWER_REFUSED,
  usage: texts.USAGE_ANSWER_REFUSED,
  // Nothing was created, so the issue's texts would be false.
  "issue-templates": texts.PANEL_HOST_LIST_REFUSED,
} as const;
const LIST_LOST = {
  files: texts.PANEL_LIST_LOST,
  agent: texts.AGENT_ANSWER_LOST,
  github: texts.PANEL_HOST_LIST_LOST,
  commit: texts.COMMIT_ANSWER_LOST,
  "github-item": texts.PANEL_ITEM_ANSWER_LOST,
  issue: texts.ISSUE_ANSWER_LOST,
  updates: texts.UPDATES_ANSWER_LOST,
  update: texts.UPDATE_ANSWER_LOST,
  usage: texts.USAGE_ANSWER_LOST,
  "issue-templates": texts.PANEL_HOST_LIST_LOST,
} as const;
/**
 * The name of the blob of a `github` answer whose repository is on no known code host. It holds the commits alone, and the sentences
 * that take its place name no host: the name is all a stored answer says of it.
 */
export const COMMITS_BLOB = "commits.json";
/** Whether `panel` (the `panel` of an answer's body) is one whose answer is a list or a result, with its own refusal texts. */
export const isListPanel = (panel: unknown): panel is ListPanel =>
  panel === "files" ||
  panel === "agent" ||
  panel === "github" ||
  panel === "issue-templates" ||
  panel === "issue" ||
  panel === "commit" ||
  panel === "github-item" ||
  panel === "updates" ||
  panel === "update" ||
  panel === "usage";
/**
 * `refusedText` for a panel's answer in the blob `file`, which has no file name the owner knows; `hosts` names the code hosts.
 */
export const listRefusedText = (
  hosts: string,
  code: number | undefined,
  panel: ListPanel,
  file: string,
) =>
  fill(file === COMMITS_BLOB ? texts.PANEL_COMMITS_LIST_REFUSED : LIST_REFUSED[panel], {
    error: reasonOf(code),
    host: hosts,
  });

/** Why a message goes without its file: the copy is gone (`lost`, the file's name), or the relay refused it (`refused`). */
type Without =
  | { readonly lost: string }
  | { readonly refused: { readonly name: string; readonly code: number } };

/**
 * `item` as the owner gets it when its file cannot be sent (design G 3.5): the same message under its
 * name, with no file and `text` in `markdown`; a file row (`say: "file"`) is said as a `tell`. An image
 * text (`say: "image"`, step E2 3.1) is nothing without its images: it becomes nothing. A panel's answer
 * becomes a refusal of a panel: no `panel`, and `session: false`, as `#finish` writes it. The text says
 * why (`why`); for a panel's list or result it speaks of that, as `#finish` does, never of `files.json`.
 */
function withoutFile(item: OutboxItem, why: Without, hosts: string): OutboxItem | undefined {
  // A body that is no JSON object is replaced by the text alone.
  const body = jsonObject(item.content) ?? {};
  if (body.say === "image") return undefined;
  const { panel, ...rest } = body;
  const text =
    "lost" in why
      ? isListPanel(panel)
        ? fill(why.lost === COMMITS_BLOB ? texts.PANEL_COMMITS_LIST_LOST : LIST_LOST[panel], {
            host: hosts,
          })
        : lostText(why.lost)
      : isListPanel(panel)
        ? listRefusedText(hosts, why.refused.code, panel, why.refused.name)
        : refusedText(why.refused.name, why.refused.code);
  const content = JSON.stringify({
    ...rest,
    ...(body.say === "file" ? { say: "tell" } : {}),
    markdown: text,
    ...(panel === undefined ? {} : { session: false }),
  });
  return { ...item, files: [], content, built: undefined };
}

/** The kinds the bot's writers make (the profile, a channel's state, the usage), and what the log calls each. */
const WRITTEN = [KIND_PROFILE, KIND_STATE, KIND_USAGE];
const WRITTEN_WORDS: Record<number, string> = {
  [KIND_PROFILE]: "the bot's profile",
  [KIND_STATE]: "a channel's state",
  [KIND_USAGE]: "the bot's usage",
};

export interface OutboxOptions {
  platform: Platform;
  pairing: Pairing;
  store: Store;
  reading: Reading;
  /** `Connection.submit`: the relay's result code, or `undefined` when none came. */
  submit: (
    kind: Exclude<SubmitKind, typeof ITEM.device>,
    signed: Bytes,
    sig: Bytes,
  ) => Promise<number | undefined>;
  /** `Connection.giveSeal`: the relay's result code, or `undefined` when none came. */
  giveSeal: (seal: HistorySeal, sig: Bytes) => Promise<number | undefined>;
  /** `Connection.putBlob`: the relay's result code, or `undefined` when none came. */
  put: (id: Bytes, bytes: Bytes) => Promise<number | undefined>;
  /** The blob files; the store's `blobs/` folder by default. */
  blobs?: BlobFiles;
  log: (line: string) => void;
  /** `ChatContext.hosts`, which the sentences about the hosts' lists name. */
  hosts: string;
  /** The run of the bot, shared with its `BotReader`: a start read back is of this run (SD 5.8). */
  run: Run;
}

export class Outbox {
  /**
   * A profile of the bot's left the outbox in this run without landing (refused, too large or
   * unwanted): no other is written before the next start (bot-profile design 3.2, condition 5).
   */
  profileDropped = false;
  /** A usage of the bot's left the outbox in this run without landing: no other is written before the next start (paged-history design 4.8). */
  usageDropped = false;
  /** The channels (hex) where a state of the bot's left the outbox in this run without landing: none more there, the other channels' go on. */
  readonly stateDropped = new Set<string>();
  /**
   * Set by `Inbound` while a message waits for a blob: no start (kind 3) goes meanwhile, since it would be read back
   * behind the waiting message, which the model's bot reads first (design 3.3, rule 1). Every other item goes.
   */
  holdStarts = false;
  #o: OutboxOptions;
  #self: Bytes;
  #sent = new Map<string, Set<string>>(); // names given result 0 since the last rest, by channel
  #waiting = new Map<string, number>(); // channel -> its epochs when a start was accepted, until read
  #busy = new Set<string>();
  #dirty = new Set<string>();
  #durable = new Map<string, string>(); // by item name: the id of its built bytes a write of the store is known to hold (crypto.md 4: ids, never signatures)
  #unbuildable = new Set<string>(); // channels whose epoch build failed, logged once
  #unsealable = new Set<string>(); // `sealKey` of each seal whose make failed, logged once
  #sealing = false;
  #said = new Set<string>(); // the refusals of a space epoch entry already logged, by channel and epoch count
  #spaceAsked = false; // the person's space was asked for in this run, and the relay answered
  #again = false; // a rest came while seals were given
  #released = false;
  #reput = new Set<string>(); // names put again after a missing since the last rest: a second one waits for the next
  #dropped = new Set<string>(); // names that left the outbox without being read back: refused, too large, unwanted or covered by a deletion
  #asked = new Set<string>(); // the messages a deletion of this run was written for
  #landing = new Set<{ names: Bytes[]; done: (landed: boolean) => void }>();
  #flushing = new Set<{ names: string[]; done: () => void }>();
  #blobs: BlobFiles;

  constructor(options: OutboxOptions) {
    this.#o = options;
    this.#blobs = options.blobs ?? new BlobFiles(join(options.store.directory, "blobs"));
    const { platform, pairing, store } = options;
    this.#self = deviceId(platform, pairing.device.signing, pairing.device.receiving);
    this.#dropStarts(); // a start belongs to the run that wrote it (SD 5.8)
    this.#dropProfiles();
    this.#reconcileBlobs();
  }

  /**
   * Puts a message in the outbox of `channel`, stored before it is built; false for a draft the
   * package refuses. A draft with files resolves once its blobs are put and it is appended, which
   * waits through reconnects; false then also means the relay refused a blob or found it too large.
   * A write into a thread or channel a deletion covers is dropped, and said queued: nothing is
   * written there from the moment the deletion is read (deletion design 3.6 point 4), and no caller
   * has a failure to report.
   */
  async queue(channel: Bytes, draft: Draft, also?: (lists: Appending) => void): Promise<boolean> {
    const key = toHex(channel);
    if (draft.files?.length) return (await this.queueFile(channel, draft, also)) === "queued";
    const next = queue(this.#o.platform, this.#o.store.saved.outboxes.get(key) ?? [], draft);
    if (!next.ok) return false;
    if (this.#gone(channel, next.value.at(-1) as OutboxItem)) return true;
    try {
      await this.#o.store.change((s, lists) => {
        s.outboxes.set(key, next.value);
        also?.(lists); // in the same write as the message
      });
    } catch (error) {
      // A write that failed may have left the change in memory, and the next good write stores it: the
      // message is then queued, as in `queueFile`.
      const name = next.value.at(-1)?.name as Bytes;
      const inMemory = (this.#o.store.saved.outboxes.get(key) ?? []).some((i) =>
        bytesEqual(i.name, name),
      );
      if (!inMemory) throw error;
      this.#o.log(`relay: the store did not write: ${(error as Error).message}`);
    }
    this.pump();
    return true;
  }

  /**
   * Sends a message with files (design G 3.5): sealed once, its blob files kept, its blobs put, and
   * only then appended to the channel's outbox as it stands, in one write with `also`. The upload
   * waits for no other line of the channel, and the call resolves once the message is appended.
   */
  async queueFile(
    channel: Bytes,
    draft: Draft,
    also?: (lists: Appending) => void,
  ): Promise<FileSent> {
    const { store, put } = this.#o;
    const key = toHex(channel);
    const made = queue(this.#o.platform, store.saved.outboxes.get(key) ?? [], draft);
    if (!made.ok) return "not-queued";
    const item = made.value.at(-1) as OutboxItem; // the message `queue` made, kept aside
    if (this.#gone(channel, item)) return "queued";
    let sent: FileSent = "queued";
    try {
      for (const f of item.files) this.#blobs.write(f.id, f.blob); // before the store names it
    } catch (error) {
      this.#o.log(`relay: a file copy could not be kept: ${(error as Error).message}`);
      sent = "not-queued";
    }
    if (sent === "queued") {
      try {
        for (const f of item.files) {
          const code = await put(f.id, f.blob);
          if (code === 0) continue;
          sent = code === 8 ? "too-large" : code === undefined ? "not-queued" : "refused";
          break;
        }
      } catch (error) {
        this.#o.log(`relay: a file could not be put: ${(error as Error).message}`);
        sent = "not-queued";
      }
    }
    if (sent !== "queued") {
      this.#unfile(item.files);
      return sent;
    }
    // A deletion read while the blobs were put covers it as well.
    if (this.#gone(channel, item)) {
      this.#unfile(item.files);
      return "queued";
    }
    const accepted = item.files.reduce((it, f) => putAccepted(it, f.id), item);
    const held = { ...accepted, files: accepted.files.map((f) => ({ ...f, blob: EMPTY })) };
    try {
      await store.change((s, lists) => {
        s.outboxes.set(key, append(s.outboxes.get(key) ?? [], held));
        also?.(lists);
      });
    } catch (error) {
      this.#o.log(`relay: the store did not write: ${(error as Error).message}`);
      // A write that failed may have left the change in memory, and the next good write stores it:
      // the message is then queued, and its blob files stay.
      const inMemory = (store.saved.outboxes.get(key) ?? []).some((i) =>
        bytesEqual(i.name, item.name),
      );
      if (!inMemory) {
        this.#unfile(item.files);
        return "not-queued";
      }
    }
    this.pump();
    return "queued";
  }

  /** Whether a deletion read covers `held` of `channel`, by its place in a closure or in the thread rooted at `thread` (see `Deleted.covers`). */
  covers(channel: Bytes, held: Held, thread?: Reference): boolean {
    return this.#o.reading.deleted.covers(channel, held, thread);
  }

  /**
   * Whether `item` is dropped: a deletion read covers it (its channel, its `re`, its thread), which then never
   * lands and keeps its name with the store for what names it after a restart.
   */
  #gone(channel: Bytes, item: OutboxItem): boolean {
    if (!this.covers(channel, { sender: this.#self, name: item.name, re: item.re }, item.thread))
      return false;
    this.#dropped.add(toHex(item.name));
    this.#o.reading.deleted.keep(channel, { device: this.#self, name: item.name });
    return true;
  }

  #unfile(files: readonly { id: Bytes }[]): void {
    for (const { id } of files) {
      try {
        this.#blobs.remove(id);
      } catch (error) {
        this.#o.log(`relay: a file copy was not removed: ${(error as Error).message}`);
      }
    }
  }

  /** `refusedText` for a panel's answer, which has no file name the owner knows. */
  listRefusedText(code: number | undefined, panel: ListPanel, file: string): string {
    return listRefusedText(this.#o.hosts, code, panel, file);
  }

  /** `withoutFile`, logging an image text it drops (no content: the file's count says enough). */
  #without(item: OutboxItem, why: Without): OutboxItem | undefined {
    const next = withoutFile(item, why, this.#o.hosts);
    if (!next) this.#o.log("relay: an image was dropped, its file is lost or was refused");
    return next;
  }

  /**
   * At a start (design G 3.5): a message whose blob file is gone goes without its file and says so,
   * and a blob file no message names is removed.
   */
  #reconcileBlobs(): void {
    const items = [...this.#o.store.saved.outboxes.values()].flat();
    const lost = new Map<string, string>(); // message name -> its first file that is gone
    for (const i of items) {
      const gone = i.files.find((f) => !this.#blobs.has(f.id));
      if (gone) lost.set(toHex(i.name), gone.name);
    }
    if (lost.size > 0)
      this.#save((s) => {
        for (const [key, list] of s.outboxes)
          s.outboxes.set(
            key,
            list.flatMap((i) => {
              if (!lost.has(toHex(i.name))) return [i];
              return this.#without(i, { lost: lost.get(toHex(i.name)) as string }) ?? [];
            }),
          );
      });
    const kept = new Set(
      [...this.#o.store.saved.outboxes.values()]
        .flat()
        .flatMap((i) => i.files.map((f) => toHex(f.id))),
    );
    try {
      this.#blobs.sweep(kept);
    } catch (error) {
      this.#o.log(`relay: the blob files were not swept: ${(error as Error).message}`);
    }
  }

  /** Told of each `Out` of the connection: a message of the bot's own read back, a new incarnation, a rest. */
  take(out: Out): void {
    if (out.do === "incarnation") {
      if (out.changed) {
        this.#dropStarts();
        this.#spaceAsked = false; // a relay gone back may lack the space it placed
      }
    } else if (out.do === "message" && bytesEqual(out.message.header.sender, this.#self)) {
      const key = toHex(out.message.header.channel);
      const held = this.#o.store.saved.outboxes.get(key) ?? [];
      const rest = readBack(held, this.#self, out.message.header);
      if (rest.length !== held.length)
        void this.#save((s) => s.outboxes.set(key, rest)).then((written) => {
          if (written) for (const i of held) if (!rest.includes(i)) this.#unfile(i.files);
          this.#land();
        });
    } else if (out.do === "deletion") {
      this.#covered(out);
    } else if (out.do === "rest") {
      this.#reput.clear();
      this.#sent.clear(); // what the pass did not read back is sent again, as the same bytes
      const held = this.#heldNames();
      for (const name of this.#durable.keys()) if (!held.has(name)) this.#durable.delete(name);
      this.#waiting.clear();
      this.#spaceAtRest();
      this.pump();
      void this.#seal();
      void this.#sweep();
    }
  }

  /**
   * A deletion read (design 3.6 point 3): the bot's own deletion read back leaves the outbox, and so does
   * everything the deletions cover, a deletion of its own after a channel's too, with its files. A
   * message dropped here never lands, as one refused.
   */
  #covered({ channel, deletion }: Extract<Out, { do: "deletion" }>): void {
    const key = toHex(channel);
    const held = this.#o.store.saved.outboxes.get(key) ?? [];
    const { reading } = this.#o;
    const { kept, dropped } = dropCovered(reading.deleted, channel, this.#self, held, deletion);
    if (kept.length === held.length) return;
    for (const i of dropped) this.#dropped.add(toHex(i.name));
    void this.#save((s) => s.outboxes.set(key, kept)).then((written) => {
      if (written) for (const i of dropped) this.#unfile(i.files);
      this.#land();
    });
  }

  /**
   * Once the reading is at rest, the messages of its own in a deleted thread that the relay's closure did
   * not take are deleted with a deletion of the bot's own (design 3.6 point 4): its authority is plain, and
   * no other device need be online. A message already in a deletion of the outbox is not asked again, nor
   * one this run asked and the relay refused.
   * Where the app's sweep differs: a deletion whose write failed stays in the outbox in memory, and a later
   * write stores it before it is sent (the app writes nothing after a failed one); one that could not be built
   * is signed again at the next rest, where the app waits for the set to change; and a stopped channel is not
   * passed over: `#step` sends nothing in it, so the deletion waits in the outbox.
   */
  async #sweep(): Promise<void> {
    const { reading } = this.#o;
    for (const channel of reading.channels()) {
      const items = this.#o.store.saved.outboxes.get(toHex(channel)) ?? [];
      const owed = stillOwed(reading.deleted, channel, items, this.#asked);
      if (owed.length === 0) continue;
      for (const m of owed) this.#asked.add(refKey(m)); // before the write: a rest that comes meanwhile asks again
      if (!(await this.#delete(channel, owed))) for (const m of owed) this.#asked.delete(refKey(m));
    }
  }

  /**
   * A deletion of `targets`, messages of this device, in the outbox of `channel`: signed once and kept, sent
   * as the same bytes until it is read back (deletion design 3.1). False when the reading cannot build it.
   */
  async #delete(channel: Bytes, targets: Reference[]): Promise<boolean> {
    const { platform, pairing, reading } = this.#o;
    const world = reading.deletionWorld(channel);
    const name = platform.random(16);
    const built =
      world &&
      buildDeletion(platform, SIGN, world, {
        channel,
        signerPerson: pairing.person,
        signer: this.#self,
        name,
        scope: "messages",
        targets,
      });
    if (!built?.ok) return false;
    const item = deletionItem(name, built.value.signed, built.value.sig);
    const key = toHex(channel);
    const written = await this.#save((s) =>
      s.outboxes.set(key, [...(s.outboxes.get(key) ?? []), item]),
    );
    this.pump();
    return written;
  }

  /** Whether the message `name` left the outbox without being read back (refused, too large, unwanted or covered by a deletion). */
  dropped(name: Bytes): boolean {
    return this.#dropped.has(toHex(name));
  }

  /** Whether every message in `names` was read back: false while one is still held and for one that was dropped. */
  holds(names: Bytes[]): boolean {
    return this.#state(names) === "landed";
  }

  #state(names: Bytes[], held = this.#heldNames()): "landed" | "pending" | "failed" {
    if (names.some((n) => this.#dropped.has(toHex(n)))) return "failed";
    return names.some((n) => held.has(toHex(n))) ? "pending" : "landed";
  }

  /** The names of every message an outbox holds, indexed once for all the waiters of a pass. */
  #heldNames(): Set<string> {
    return new Set([...this.#o.store.saved.outboxes.values()].flat().map((i) => toHex(i.name)));
  }

  /**
   * Resolves true once every message in `names` is read back, false when one was dropped (refused,
   * too large or unwanted: it never landed), when `signal` aborts or after `release`.
   */
  landed(names: Bytes[], signal?: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const abort = () => end(false);
      const waiter = { names, done: (landed: boolean) => end(landed) };
      const end = (landed: boolean) => {
        this.#landing.delete(waiter);
        signal?.removeEventListener("abort", abort);
        resolve(landed);
      };
      if (signal?.aborted || this.#released) return end(false);
      signal?.addEventListener("abort", abort, { once: true });
      this.#landing.add(waiter);
      this.#land();
    });
  }

  /**
   * Resolves once the relay took every message the outboxes hold now (answered, read back or
   * dropped), when `signal` aborts or after `release`.
   */
  flushed(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted || this.#released) return resolve();
      const end = () => {
        this.#flushing.delete(waiter);
        signal.removeEventListener("abort", end);
        resolve();
      };
      const waiter = { names: [...this.#heldNames()], done: end };
      signal.addEventListener("abort", end, { once: true });
      this.#flushing.add(waiter);
      this.#took();
    });
  }

  /** Resolves the waiters of `flushed` none of whose messages is still to be taken. */
  #took(): void {
    if (this.#flushing.size === 0) return;
    const held = this.#heldNames();
    const sent = new Set([...this.#sent.values()].flatMap((names) => [...names]));
    for (const waiter of this.#flushing)
      if (waiter.names.every((n) => !held.has(n) || sent.has(n))) waiter.done();
  }

  /** Resolves the waiters of `landed` whose messages are read back or dropped. */
  #land(): void {
    this.#took();
    if (this.#landing.size === 0) return;
    const held = this.#heldNames();
    for (const waiter of this.#landing) {
      const state = this.#state(waiter.names, held);
      if (state !== "pending") waiter.done(state === "landed");
    }
  }

  /** The bot is stopping: nothing more is read back, so every wait on landing, now or later, ends false. */
  release(): void {
    this.#released = true;
    for (const waiter of [...this.#landing]) waiter.done(false);
    for (const waiter of [...this.#flushing]) waiter.done();
  }

  /** Sends what each channel's outbox holds, once the reading is at rest. */
  pump(): void {
    if (!this.#o.reading.sendable) return;
    for (const channel of this.#o.reading.channels()) {
      const key = toHex(channel);
      if (this.#busy.has(key)) this.#dirty.add(key);
      else void this.#drain(channel, key);
    }
  }

  /**
   * At a rest (personal space design 3): a fault stored on the space is dropped, since only now is its
   * id known (2.6), and a person with no space gets one. Entry 0 is a function of the person and this
   * device, so asking again after a lost answer places the same bytes; a relay that answers 2 has
   * another device's space, which the next read brings.
   */
  #spaceAtRest(): void {
    const { reading, store, pairing, platform, submit, log } = this.#o;
    // Every fault stored on a channel of the space class: the space's and a spare's, which is never stepped (2.6).
    const stale = [...store.saved.faults].filter(
      (k) => reading.channel(Uint8Array.from(Buffer.from(k, "hex")))?.space,
    );
    if (stale.length > 0)
      void this.#save((s) => {
        for (const k of stale) s.faults.delete(k);
      });
    if (reading.space() || this.#spaceAsked) return;
    const built = buildEntryZero(platform, SIGN, {
      nonce: spaceNonce(platform, pairing.person),
      signerPerson: pairing.person,
      signerDevice: this.#self,
    });
    if (!built.ok) return;
    void submit(ITEM.member, built.value.signed, built.value.sig).then((code) => {
      if (code === undefined) return;
      this.#spaceAsked = true;
      if (code !== 0 && code !== 2) log(`relay: the person's space was answered with ${code}`);
    });
  }

  /**
   * A profile, a usage or a channel's state not built yet holds what an earlier run would have
   * written: built now, it would count as this run's newest of its kind (session settings design 3.9)
   * and land beside the one this run's state asks for. Dropped at start, the writers decide again
   * at rest; a built one carries its own run and stays.
   */
  #dropProfiles(): void {
    const stale = (i: OutboxItem) => WRITTEN.includes(i.kind) && !i.built;
    if (![...this.#o.store.saved.outboxes.values()].some((l) => l.some(stale))) return;
    this.#save((s) => {
      for (const [key, list] of s.outboxes)
        s.outboxes.set(
          key,
          list.filter((i) => !stale(i)),
        );
    });
  }

  #dropStarts(): void {
    const { outboxes } = this.#o.store.saved;
    if (![...outboxes.values()].some((l) => dropStarts(l).length !== l.length)) return;
    this.#save((s) => {
      for (const [key, list] of s.outboxes) s.outboxes.set(key, dropStarts(list));
    });
  }

  /** Whether the store wrote the change; a write that failed is logged. */
  #save(edit: (s: Store["saved"]) => void): Promise<boolean> {
    return this.#o.store.change(edit).then(
      () => true,
      (e: Error) => {
        this.#o.log(`relay: the store did not write: ${e.message}`);
        return false;
      },
    );
  }

  /** `item` replaced by `next` in its channel's outbox, or removed when `next` is `undefined`; rejects when the write fails. */
  #put(key: string, item: OutboxItem, next?: OutboxItem, ofRun = true): Promise<void> {
    if (!next) this.#dropped.add(toHex(item.name));
    if (!next && ofRun) this.#noMore(key, item);
    return this.#o.store
      .change((s) =>
        s.outboxes.set(
          key,
          (s.outboxes.get(key) ?? []).flatMap((i) =>
            bytesEqual(i.name, item.name) ? (next ? [next] : []) : [i],
          ),
        ),
      )
      .then(() => {
        // What the item no longer holds goes with it: its message was read back or dropped, or lost its file.
        for (const f of item.files)
          if (!next?.files.some((n) => bytesEqual(n.id, f.id))) this.#unfile([f]);
        this.#land();
      });
  }

  /** An item the bot's writers made left the outbox without landing: its writer writes no more of its kind (there, for a state). */
  #noMore(key: string, item: OutboxItem): void {
    if (item.kind === KIND_PROFILE) this.profileDropped = true;
    else if (item.kind === KIND_USAGE) this.usageDropped = true;
    else if (item.kind === KIND_STATE) this.stateDropped.add(key);
  }

  /** The `items` of one channel's outbox removed in one write, with their files; rejects when the write fails. */
  #putAway(key: string, items: readonly OutboxItem[]): Promise<void> {
    const names = new Set(items.map((i) => toHex(i.name)));
    for (const name of names) this.#dropped.add(name);
    for (const item of items) this.#noMore(key, item);
    return this.#o.store
      .change((s) =>
        s.outboxes.set(
          key,
          (s.outboxes.get(key) ?? []).filter((i) => !names.has(toHex(i.name))),
        ),
      )
      .then(() => {
        for (const i of items) this.#unfile(i.files);
        this.#land();
      });
  }

  /** Puts the first blob of `item` the relay has not accepted in this run; true when the next step may follow at once. */
  async #putFile(
    key: string,
    item: OutboxItem,
    file: OutboxItem["files"][number],
  ): Promise<boolean> {
    const bytes = this.#blobs.read(file.id);
    if (!bytes) {
      await this.#put(key, item, this.#without(item, { lost: file.name })); // gone since the start
      return true;
    }
    const code = await this.#o.put(file.id, bytes);
    if (code === undefined) return false;
    // Read back while the blob was put: nothing is left to act on.
    if (!(this.#o.store.saved.outboxes.get(key) ?? []).some((i) => bytesEqual(i.name, item.name)))
      return true;
    if (code === 0) await this.#put(key, item, putAccepted(item, file.id));
    else {
      this.#o.log(`relay: the relay did not take a file (${code}), its message goes without it`);
      await this.#put(key, item, this.#without(item, { refused: { name: file.name, code } }));
    }
    return true;
  }

  async #drain(channel: Bytes, key: string): Promise<void> {
    this.#busy.add(key);
    try {
      do {
        this.#dirty.delete(key);
        while (await this.#step(channel, key));
      } while (this.#dirty.has(key));
    } catch (error) {
      this.#o.log(`relay: sending stopped: ${(error as Error).message}`);
    } finally {
      this.#busy.delete(key);
    }
  }

  /** One item or one epoch start; true when the next may follow at once. */
  async #step(channel: Bytes, key: string): Promise<boolean> {
    const { platform, store, reading, submit, log } = this.#o;
    const view = reading.channel(channel);
    const incarnation = store.saved.incarnation;
    if (!view || !incarnation || !reading.sendable || store.saved.faults.has(key)) return false;
    const now = platform.now();
    const had = store.saved.clocks.get(key);
    const clock = tickEpoch(had, view.epochs, now, true);
    if (clock && clock !== had) {
      await store.change((s) => s.clocks.set(key, clock));
      return true; // the reading may have moved during the write: start again on a fresh view
    }
    const why = startOf(reading, channel, store.saved.clocks.get(key), now);
    if (why) return this.#start(channel, key, why);
    const sent = this.#sent.get(key) ?? new Set<string>();
    const item = (store.saved.outboxes.get(key) ?? []).find(
      (i) => !sent.has(toHex(i.name)) && !(this.holdStarts && i.kind === KIND_START),
    );
    if (!item) return false;
    // An item loaded at a start, or answered missing, puts its blobs before it is submitted (design G 3.5).
    const unput = toPut(item)[0];
    if (unput) return this.#putFile(key, item, unput);
    const last = view.epochs.at(-1);
    const at = {
      channel,
      epoch: last?.id as Bytes,
      epochKey: view.key as Bytes,
      sender: this.#self,
      incarnation,
    };
    const made = build(platform, this.#o.run, item, at, SIGN);
    if (!made.ok) {
      log(BUILT);
      return false;
    }
    const ready = made.value;
    if (ready === "rollover") return this.#start(channel, key, "rollover");
    const built = ready.built as NonNullable<OutboxItem["built"]>; // `build` always returns an item built
    const name = toHex(item.name);
    const written = toHex(signedId(this.#o.platform, built.signed));
    if (this.#durable.get(name) !== written) {
      // Stored before it is sent (SD 5.9), and a failed write stops here: a write that failed may
      // have left the bytes in memory, so each build is sent only once a write is known to hold it.
      await store.change((s) => {
        if (!item.built)
          s.outboxes.set(
            key,
            (s.outboxes.get(key) ?? []).map((i) => (bytesEqual(i.name, item.name) ? ready : i)),
          );
      });
      this.#durable.set(name, written);
    }
    let code: number | undefined;
    try {
      code = await submit(
        item.kind === KIND_DELETION ? ITEM.deletion : ITEM.message,
        built.signed,
        built.signature,
      );
    } catch {
      code = 8; // a frame the protocol cannot encode: it is too large, whatever the relay would say
    }
    if (code === MISSING && ready.files.length > 0) {
      if (this.#reput.has(name)) return false; // a relay that says it again waits for the next rest
      this.#reput.add(name);
      await this.#put(key, item, putAgain(ready)); // the relay dropped an unnamed blob: put again, then submit
      return true;
    }
    if (item.kind === KIND_DELETION && code === 1) {
      // Built against the logs as read, so a refusal is a race (a target erased and forgotten): not delivered, not a fault.
      log("relay: a deletion was refused, not delivered");
      await this.#put(key, item);
      return true;
    }
    switch (code) {
      case undefined:
        return false;
      case 0:
      case DELETED:
        if (code === DELETED) {
          const holds = () =>
            (store.saved.outboxes.get(key) ?? []).some((i) => bytesEqual(i.name, item.name));
          // Dropped by a deletion read while the submit waited: nothing is left to act on.
          if (!holds()) return true;
          // A deletion the reading holds and the outbox has not applied: what the closure that decides what is hidden covers leaves first, fed and silent, as at a deletion read (design 3.6 point 3).
          const { kept, dropped } = dropCovered(
            reading.deleted,
            channel,
            this.#self,
            store.saved.outboxes.get(key) ?? [],
          );
          if (dropped.length) {
            for (const i of dropped) this.#dropped.add(toHex(i.name));
            if (await this.#save((s) => s.outboxes.set(key, kept)))
              for (const i of dropped) this.#unfile(i.files);
            this.#land();
            if (!holds()) return true;
          }
          // Only the judge's closure covers it: its chain to a deleted message runs through tombstones, which the closure that drops items does not grow over (design 3.6 point 2). It leaves as not delivered, with its files and the items that name it, in one write, so that no stop leaves a part of the chain without the link it runs through. Nothing is kept (fed): the relay's answer decides nothing the device hides, so a start would not find their chain. The line follows the write and holds no content, and says `item`: what is dropped may be a line's edit or a notice as well as a message.
          if (
            reading.deleted.covers(
              channel,
              { sender: this.#self, name: item.name, re: item.re },
              item.thread,
              true,
            )
          ) {
            const chained = chainedTo(store.saved.outboxes.get(key) ?? [], this.#self, item);
            await this.#putAway(key, [item, ...chained]);
            log(
              `relay: an item answered deleted, linked to a deletion only through tombstones, not delivered${chained.length ? `, with ${chained.length} that name it` : ""}`,
            );
            return true;
          }
        }
        // Otherwise it stays until the deletion that covers it is read, and goes then without a fault (design 3.6 point 3).
        this.#sent.set(key, (this.#sent.get(key) ?? new Set<string>()).add(name));
        this.#took();
        return true;
      case 3: // closed
      case 4: // ended: the same message is built again in the next epoch, with a counter of its own
        await this.#put(key, item, rebuild(ready));
        // A newer epoch already read: build in it at once, not at the next rest.
        return !bytesEqual(reading.channel(channel)?.epochs.at(-1)?.id ?? at.epoch, at.epoch);
      case 1: {
        const verdict = messageChecker(
          platform,
          view.epochs,
          [reading.devices],
          view.space,
        )(built.signed, built.signature);
        // A profile a version before the space built for a conversation channel: dropped for its class, and no reason to write no more (review K2).
        if (!verdict.ok && verdict.rule === "class") {
          log("relay: a message was refused for its class, not delivered");
          await this.#put(key, item, undefined, false); // a stale profile is no profile of this run that failed to land
          return true;
        }
        // A relay of an earlier version does not know the kind: not a fault (design 3.2, S2). What the bot's writers make is never a fault.
        if (WRITTEN.includes(item.kind)) {
          log(`relay: the relay refused ${WRITTEN_WORDS[item.kind]}`);
          await this.#put(key, item);
          return true;
        }
        // Kind, class, `to` and `re` depend on the draft and its channel alone: a refusal by them is the bot's own, not the relay's.
        if (!verdict.ok && ["kind", "to", "re"].includes(verdict.rule)) {
          log(
            "relay: a message was refused for its kind, its class or its recipient, not delivered",
          );
          await this.#put(key, item);
          return true;
        }
        if (view.space) {
          // The space is never a fault target (design 2.6): the item is dropped, the channel stays open.
          log("relay: a message was refused in the person's space, not delivered");
          await this.#put(key, item);
          return true;
        }
        return this.#fault(key, "a message");
      }
      case 8:
        log("relay: a message was too large, not delivered");
        await this.#put(key, item);
        return true;
      case 9:
        log("relay: a message names a file the relay no longer wants, not delivered");
        await this.#put(key, item);
        return true;
      default:
        log(`relay: a message was answered with ${code}, nothing more is sent until the next read`);
        return false;
    }
  }

  /** The next epoch of a channel, built at the heads the bot read; its result is read back, not acted on. */
  async #start(channel: Bytes, key: string, why: string): Promise<false> {
    const { platform, pairing, reading, submit, log } = this.#o;
    const view = reading.channel(channel);
    if (!view || this.#waiting.get(key) === view.epochs.length) return false;
    const built = buildEpoch(platform, view.members, view.epochs, [reading.devices], {
      person: pairing.person,
      device: this.#self,
      sign: SIGN,
    });
    if (!built.ok) {
      if (!this.#unbuildable.has(key)) log(`relay: an epoch could not be built (${built.error})`);
      this.#unbuildable.add(key);
      return false;
    }
    this.#unbuildable.delete(key);
    const code = await submit(ITEM.epoch, built.value.signed, built.value.sig);
    if (code === 0) {
      this.#waiting.set(key, view.epochs.length);
      log(`relay: an epoch was started (${why})`);
    } else if (code === 1 && view.space) {
      // Owed again at the next rest (2.6); said once for each epoch count.
      const said = `${key} ${view.epochs.length}`;
      if (!this.#said.has(said))
        log("relay: an epoch entry was refused in the space, nothing is stopped");
      this.#said.add(said);
    } else if (code === 1) await this.#fault(key, "an epoch entry");
    else if (code !== undefined && code !== 2)
      log(`relay: an epoch entry was answered with ${code}`); // 2: the heads moved, the push that follows is read
    return false;
  }

  /**
   * The history seals the keeper says the bot owes (design 3.11), given one at a time at each rest,
   * what is owed read again after every answer: a removal read while one is given stops the rest
   * (SD 5.10). The relay's list is what says a seal is given, so a seal answered is not sent again
   * until the next rest; a rest that comes while this runs makes it run once more.
   */
  async #seal(): Promise<void> {
    const { platform, reading, giveSeal, log } = this.#o;
    if (this.#sealing) this.#again = true;
    if (this.#sealing || !reading.sendable) return;
    this.#sealing = true;
    try {
      do {
        this.#again = false;
        const tried = new Set<string>();
        while (reading.sendable) {
          const owed = seals(platform, reading, this.#self).find((o) => !tried.has(sealKey(o)));
          if (!owed) break;
          tried.add(sealKey(owed));
          const made = makeSeal(platform, reading, owed, SIGN, this.#self);
          if (!made.ok) {
            if (!this.#unsealable.has(sealKey(owed)))
              log(`relay: a history seal could not be made (${made.error})`);
            this.#unsealable.add(sealKey(owed));
            continue;
          }
          this.#unsealable.delete(sealKey(owed));
          const code = await giveSeal(made.value.seal, made.value.sig);
          if (code !== undefined && code !== 0)
            log(`relay: a history seal was answered with ${code}`);
        }
      } while (this.#again);
    } catch (error) {
      log(`relay: giving seals stopped: ${(error as Error).message}`);
    } finally {
      this.#sealing = false;
    }
  }

  /** The relay refused what the bot built at the heads it read: the channel stops, across restarts (row N2). */
  async #fault(key: string, what: string): Promise<false> {
    await this.#save((s) => s.faults.add(key));
    this.#o.log(`relay: ${what} was refused, the relay is at fault, this channel sends no more`);
    return false;
  }
}
