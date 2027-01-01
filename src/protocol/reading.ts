/**
 * The device's reading of the relay's sequence (relay continuity design 4, security design 5.10),
 * written once for the bot and the app. Pure: the caller hands in each frame of a read or a follow
 * and gets back what to do, and keeps `kept` in its store. It never sends, and builds nothing.
 */

import type { Place } from "./bot-reader.ts";
import { bytesEqual, Writer } from "./bytes.ts";
import { Deleted, type Fed } from "./deleted.ts";
import {
  checkDeletion,
  type Deletion,
  type DeletionWorld,
  decodeDeletion,
  ownDevices,
  type Tombstone,
  writeKeptHeader,
} from "./deletion.ts";
import {
  activeDevices,
  checkDeviceEntry,
  generationAt,
  generationOf,
  idKey,
  type LoggedEntry,
  writersOf,
} from "./device-log.ts";
import { refKey, slotKey } from "./device-reader.ts";
import {
  atGenerations,
  checkEpochEntry,
  decodeEpochEntry,
  type LoggedEpoch,
  openEpochSeal,
  sealOf,
} from "./epochs.ts";
import { type Frame, GET_MAX } from "./frames.ts";
import { owesRenew, type Secrets, secretsOf } from "./generations.ts";
import { deviceId, signedId } from "./ids.ts";
import { ITEM } from "./kinds.ts";
import { labelBytes } from "./labels.ts";
import { checkMemberEntry, decodeMemberEntry, type LoggedMember } from "./member-log.ts";
import {
  decodeHeader,
  decodeMessage,
  encodeHeader,
  type Message,
  type MessageHeader,
  messageChecker,
  refusedAsOwn,
} from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { chainLink, type RelayHead } from "./proofs.ts";
import { ID_SIZE, ITEM_SIZE, itemOf, itemRecord, type KeptItem, Records } from "./records.ts";
import { fail, ok, type Result } from "./result.ts";
import { SharedValues } from "./shared-values.ts";

/**
 * What a device keeps of the relay between runs: the id read at each position, what it read there (`items`, from position 0;
 * a store that lost records holds fewer and fills them as it reads again), the last head the relay
 * signed, whether it must be recreated, and the names covered outside the sequence (deletion design 3.2).
 */
export interface Kept {
  /** Records of `ID_SIZE`. */
  ids: Records;
  /** Records of `ITEM_SIZE` (`itemRecord`). */
  items: Records;
  head: { head: RelayHead; mark: Bytes } | undefined;
  putBack: boolean;
  fed: Fed[];
}

/** What a device that read nothing keeps, with what `held` says of it. */
export const newKept = (held: Partial<Kept> = {}): Kept => ({
  ids: new Records(ID_SIZE),
  items: new Records(ITEM_SIZE),
  head: undefined,
  putBack: false,
  fed: [],
  ...held,
});

/** A recovery key the reading learns reading secrets with: its id and the name its receiving key is held under (security design 5.3). */
export interface Identity {
  id: Bytes;
  receiving: string;
}

/**
 * Who reads: the person it was paired for, its own id, the name of its receiving key, and the pinned id of the relay's key; `recoveries` are the second identities, tried after the device's own.
 * `light` reads the first pass as stubs of the messages and takes each message by `ask` and its `got` (design 4.3).
 */
export interface Who {
  platform: Platform;
  relay: Bytes;
  person: Bytes;
  self: Bytes;
  receiving: string;
  recoveries?: readonly Identity[];
  light?: true;
}

export type State =
  "reading" | "rest" | "giving-back" | "refused" | "update-needed" | "put-back" | "fault";

/** What the caller does next. `read` and `give-back` are for it to send; the rest it acts on. */
export type Out =
  | { do: "read"; from: number; light?: true }
  | { do: "incarnation"; incarnation: Bytes; first: boolean; changed: boolean }
  /** `request`: the `get` a light reading took the message from, absent for one read in a pass (message search design 3.2: the caller routes by it). */
  | { do: "message"; message: Message; place: Place; position: number; request?: number }
  | { do: "deletion"; channel: Bytes; deletion: Deletion; position: number }
  /** What stays of an erased message, unsigned: a bot's own says that what it names was started and is over (messages design 3). */
  | { do: "tombstone"; header: NonNullable<Tombstone["header"]> }
  /** The entry at `position` makes these devices inactive: a `remove` names one, a `reset` drops every device it does not keep. Said again by every pass from 0. */
  | { do: "removed"; devices: Bytes[]; position: number }
  | { do: "rest"; first: boolean }
  /** The bots of the person the relay says are connected, as it says it (bot lights design 3.4): an app's alone, a bot's link never reaches it. */
  | { do: "present"; bots: Bytes[] }
  /** The version the relay reported (relay version design 6): an app's alone, taken only on a connection that asked for it. */
  | { do: "about"; version: string }
  /** The oldest app the relay says it works with (#705): an app's alone, taken only on a connection that asked. */
  | { do: "min-app"; version: string }
  | { do: "give-back"; head: RelayHead; mark: Bytes }
  | { do: "refused"; reason: 1 | 2 | 3 | 5 | 7 }
  /** A log entry this version cannot read: the device goes on only once updated (messages design 11). */
  | { do: "update-needed" }
  | { do: "put-back" }
  | { do: "fault"; why: string };

/** A channel as the reading folded it: its logs, the keys it holds, and whether its current epoch is open. */
export interface ChannelView {
  members: readonly LoggedMember[];
  epochs: readonly LoggedEpoch[];
  /** The key of the current epoch, when this device holds it. */
  key: Bytes | undefined;
  /** `openAt` the current epoch. */
  open: boolean;
  /** Whether it is of the space class (design 2.3): a person's space, or a spare of it. */
  space: boolean;
}

interface Channel {
  members: LoggedMember[];
  epochs: LoggedEpoch[];
  keys: Map<string, Bytes>;
  check?: ReturnType<typeof messageChecker> | undefined;
  deleted?: true;
  /** Its deletions read, by `refKey`: what a deletion of it may not target. A deletion is judged inside its channel (#641). */
  deletions?: Set<string>;
}

/**
 * A message read as a stub, or whole by a light reading: its place, its header, and the
 * channel's epochs and the device log as far as they were read at its position, which its `got` is placed by.
 */
export interface Stub {
  position: number;
  h: MessageHeader;
  epochs: number;
  length: number;
}

const ZERO = new Uint8Array(32);

/** The label each item kind's structure opens with (package design 5), by kind. */
const LABELS: Partial<Record<number, Bytes>> = {
  [ITEM.device]: labelBytes("device-entry"),
  [ITEM.member]: labelBytes("member-entry"),
  [ITEM.epoch]: labelBytes("epoch-entry"),
  [ITEM.message]: labelBytes("message"),
  [ITEM.deletion]: labelBytes("deletion"),
};

/** The digest of a message header's sender, name, `re` and thread: what a tombstone of the message and a stub of it carry too. */
export function headerDigest(platform: Platform, h: NonNullable<Tombstone["header"]>): Bytes {
  return platform.sha256(writeKeptHeader(new Writer().label("kept-header"), h).bytes());
}

/** What a device keeps of an item it read whole at a position: its id binds the rest, so it is only ever filled from it. */
function wholeItem(platform: Platform, kind: number, signed: Bytes): KeptItem {
  if (kind === ITEM.epoch) {
    const d = decodeEpochEntry(signed);
    return d.ok ? { kind, channel: d.value.channel } : { kind };
  }
  if (kind === ITEM.message) {
    const d = decodeMessage(signed);
    return d.ok
      ? { kind, channel: d.value.header.channel, header: headerDigest(platform, d.value.header) }
      : { kind };
  }
  return { kind };
}

/** Whether what a tombstone or a stub says a position holds is what was read there: a value one of them lacks is not compared. */
const agrees = (was: KeptItem, said: KeptItem): boolean =>
  was.kind === said.kind &&
  (!was.channel || !said.channel || bytesEqual(was.channel, said.channel)) &&
  (!was.header || !said.header || bytesEqual(was.header, said.header));

/**
 * Design 3.4, the model's `open()`: the epoch names each member's current generation, and no entry
 * that changes the member set came after its member head (keys design 5). An `add` changes neither.
 */
export function openAt(
  epoch: LoggedEpoch | undefined,
  members: readonly LoggedMember[],
  devices: readonly (readonly LoggedEntry[])[],
): boolean {
  return epoch
    ? atGenerations(epoch.entry, devices) &&
        members.slice(epoch.entry.memberHead.length).every((m) => !m.changesMembers)
    : false;
}

export class Reading {
  readonly kept: Kept;
  /** What the deletions read cover (design 3.6): the caller asks it of its own copies and writes. The same object across a rewind. */
  readonly deleted: Deleted;
  #r: Who;
  #state: State = "reading";
  #served = false;
  #incarnation: Bytes | undefined;
  #first = true; // the next complete pass is the first under this incarnation
  #origin: "read" | "refused" = "read";
  #refusal: 1 | 2 = 1; // the reason a give-back on a refusal answers for
  #gave = false; // gave back on this refusal already
  #asked = false; // a read is asked for, and its `position` not yet here
  #inRead = false; // between a read's `position` and its head: the answer, not a push
  #cursor = 0;
  #chain: Bytes = ZERO; // the running hash of the items up to the cursor
  #shared = new SharedValues(); // what the stubs' headers say again and again
  #log: LoggedEntry[] = [];
  #channels = new Map<string, Channel>();
  #space: string | undefined; // the key of the first placed channel of the space class
  // Condition 4 by position (design 4.3 point 2): each triple's first position, from the messages that passed, by a `got` or whole, in the
  // order they passed; a stub's header claims nothing (stub headers design 2.6)
  #claims = new Map<string, number>();
  #noted = new Set<number>(); // the positions whose message the closures took, once in a reading
  #stubs = new Map<number, Stub>(); // every message read as a stub: what a `got` is checked and placed against
  #heads = new Map<string, Stub[]>(); // the same by channel, in position order: what the start set and the pages are chosen from
  #asks = new Map<number, Set<number>>(); // per `get` in flight, the positions asked and not yet answered
  #tombs = new Map<string, Tombstone>(); // read and not judged: a deletion that covers one may come after it
  #recoveries: Identity[];
  #secrets: Secrets = new Map(); // the reading secrets learned from the log, in memory alone
  // The secrets are asked for only when one is needed, or at a rest, not at each entry read (keys design 3).
  // `#stale`: the logs or the openers grew since they were. `#unasked`: the key store failed then, which is not a seal
  // that does not open; the next rest asks again.
  #stale = false;
  #unasked = false;
  #light: boolean;

  /**
   * `stored` is what the caller's store holds: the incarnation last read under (a full pass is still owed
   * after a restart, so `rest.first` stays true) and a fault, which ends the reading at once.
   */
  constructor(
    reader: Who,
    kept: Kept = newKept(),
    stored: { incarnation?: Bytes; fault?: boolean } = {},
  ) {
    this.#r = reader;
    this.#recoveries = [...(reader.recoveries ?? [])];
    this.#light = reader.light === true;
    this.#incarnation = stored.incarnation;
    this.kept = kept;
    this.deleted = new Deleted(kept.fed);
    if (kept.putBack) this.#state = "put-back";
    else if (stored.fault) this.#state = "fault";
  }

  get state(): State {
    return this.#state;
  }

  get cursor(): number {
    return this.#cursor;
  }

  /** Whether the caller may build and send: a pass under the served incarnation reached its head (PD 6.7). */
  get sendable(): boolean {
    return this.#state === "rest";
  }

  /** The conversation channels and the person's space, never a spare (personal space design 2.3): what a device writes into and keeps. */
  channels(): Bytes[] {
    return [...this.#channels]
      .filter(([key, c]) => c.members[0] && !c.deleted && !this.#spare(key, c))
      .map(([, c]) => (c.members[0] as LoggedMember).id);
  }

  /** The person's space: the first placed channel of the space class, or `undefined` while none is read (design 2.3). */
  space(): Bytes | undefined {
    return this.#space === undefined ? undefined : this.#channels.get(this.#space)?.members[0]?.id;
  }

  /** Whether `id` is a spare, which nothing is written into (personal space design 2.3); `false` for a channel not read. */
  isSpare(id: Bytes): boolean {
    const key = idKey(id);
    const c = this.#channels.get(key);
    return !!c && this.#spare(key, c);
  }

  // Of the space class and not the person's space. Such a channel is never deleted (`checkDeletion` refuses it).
  #spare(key: string, c: Channel): boolean {
    return c.members[0]?.space === true && key !== this.#space;
  }

  /** The folded channel, or `undefined` while no entry of it is read. */
  channel(id: Bytes): ChannelView | undefined {
    const c = this.#channels.get(idKey(id));
    const last = c?.epochs.at(-1);
    if (!c || c.deleted) return undefined;
    const key = () => {
      this.#learn();
      return last && c.keys.get(idKey(last.id));
    };
    return {
      members: c.members,
      epochs: c.epochs,
      // A getter, so that reading a channel's logs asks the key store nothing.
      get key() {
        return key();
      },
      open: openAt(last, c.members, [this.#log]),
      space: c.members[0]?.space === true,
    };
  }

  /** Holds one more recovery key as a second identity, learns what it opens and opens at once those epochs. */
  hold(identity: Identity): void {
    this.#recoveries.push(identity);
    this.#stale = true;
    this.#learn();
  }

  /** The reading secrets learned, by `idKey` of the entry that made each generation: what a new generation's block holds. */
  get secrets(): ReadonlyMap<string, Bytes> {
    this.#learn();
    return this.#secrets;
  }

  /** The secret of the person's current generation, when held: what an `add` seals, and what a device needs to start an epoch. */
  get secret(): Bytes | undefined {
    const current = generationOf(this.#log);
    return current && this.secrets.get(idKey(current.id));
  }

  /** Whether the current generation lacks what this app holds (`owesRenew`). */
  get renewOwed(): boolean {
    this.#learn();
    return owesRenew(this.#r.platform, this.#log, this.#secrets);
  }

  /** Whether the key store failed at the last ask: what it would have opened is not known, and nothing is owed for it. */
  get unlearned(): boolean {
    this.#learn();
    return this.#unasked;
  }

  /** Every epoch read: whether this device holds its key, and whom the generation it is sealed to was sealed to. */
  epochStates(): { channel: Bytes; epoch: Bytes; open: boolean; sealedTo: Bytes[] }[] {
    this.#learn();
    return [...this.#channels.values()].flatMap((c) =>
      c.epochs.map((e) => ({
        channel: e.entry.channel,
        epoch: e.id,
        open: c.keys.has(idKey(e.id)),
        sealedTo: this.#openersOf(e),
      })),
    );
  }

  /** Who the secret of the generation that `epoch` is sealed to was sealed to: the devices and the recovery key of that entry. */
  #openersOf(epoch: LoggedEpoch): Bytes[] {
    const seal = sealOf(epoch.entry, this.#r.person);
    const made = seal && generationAt(this.#log, seal.generation);
    return made ? made.reading.seals.map((s) => s.to) : [];
  }

  /**
   * Every message of `channel` a light reading holds the header of (a stub, or a whole message that passed 5.6), in position order: the start set and the pages are chosen from it (design 4.3 point 4, 5.2).
   * A channel's list is only added to, and a rewind gives another: `threadsOf` keeps the threads it found in one while it holds as many headers.
   */
  headers(channel: Bytes): readonly Stub[] {
    return this.#heads.get(idKey(channel)) ?? [];
  }

  /** The key of `epoch` in `channel`, when this device holds it: a message opens with its own epoch's key. */
  key(channel: Bytes, epoch: Bytes): Bytes | undefined {
    this.#learn();
    return this.#channels.get(idKey(channel))?.keys.get(idKey(epoch));
  }

  /** The device's own log of its person, every entry checked. */
  get devices(): readonly LoggedEntry[] {
    return this.#log;
  }

  /** Whether the next `read` goes as `read-light`: a light reader's first pass under an incarnation, until it reaches rest (design 4.3 point 1). */
  get lightRead(): boolean {
    return this.#light && this.#first;
  }

  /** The connection ended: what was being read is read again from the cursor at the next one. */
  dropped(): void {
    this.#served = false;
    if (this.#state === "rest") this.#state = "reading";
    if (this.#state === "giving-back") {
      if (this.#origin === "refused") this.#gave = false; // no answer: owed again at the next refusal
      this.#state = this.#origin === "refused" ? "refused" : "reading";
    }
  }

  /** The answer to a give-back: a result code, or the reason of the `refused` that answered it, or neither when none came. */
  gaveBack(code: number | undefined, refused?: number): Out[] {
    if (this.#state !== "giving-back") return [];
    if (code === 11 || refused === 6) return this.#putBack();
    if (this.#origin === "refused") {
      this.#state = "refused";
      if (code === undefined) this.#gave = false; // no answer: owed again at the next refusal
      return [{ do: "refused", reason: this.#refusal }];
    }
    // Result 0 or 1: the relay holds the head, or takes no head of this key; the difference lies past
    // what this device can prove (RC L9), and the model puts the relay back for it on any answer but 'accepted'.
    if (code !== undefined) return this.#putBack();
    this.#state = "reading"; // no answer: the next read finds the difference again
    return [];
  }

  /** Whether the reading can take a `get` now: a light one, served, past its first pass and not faulted or giving back (design 4.3 point 2). */
  get asking(): boolean {
    return this.#light && this.#served && !this.#first && ["reading", "rest"].includes(this.#state);
  }

  /** Whether `positions` can be asked of any `get`: 1 to 256, ascending, each a message read as a stub; one that cannot is asked by no one. */
  listed(positions: readonly number[]): boolean {
    return (
      positions.length > 0 &&
      positions.length <= GET_MAX &&
      positions.every((p, i) => this.#stubs.has(p) && (i === 0 || p > (positions[i - 1] as number)))
    );
  }

  /**
   * Records a `get` the caller is about to send as `request` for `positions`, which must be `listed`; the `got` that answers one is taken
   * only for these (design 4.3 point 2). Refused when the reading is not `asking` and for a request in flight; nothing is recorded then.
   */
  ask(request: number, positions: readonly number[]): Result<undefined> {
    if (!this.asking || this.#asks.has(request) || !this.listed(positions))
      return fail("bad-input");
    this.#asks.set(request, new Set(positions));
    return ok(undefined);
  }

  take(f: Frame): Out[] {
    if (["put-back", "fault", "giving-back"].includes(this.#state)) return [];
    // Like an item, what answers a read is taken once the relay has answered the proof: a `head` (and `position`) before `served` is dropped with no output, unchecked, and a relay at fault is faulted on its first head after `served`.
    if (!this.#served && ["position", "head", "present", "about-is", "min-app-is"].includes(f.type))
      return [];
    switch (f.type) {
      case "served":
        return this.#serve(f.incarnation);
      case "refused":
        return this.#refused(f.reason);
      case "position":
        this.#asked = false;
        this.#inRead = true;
        return [];
      case "item": {
        const { platform } = this.#r;
        // A tombstone counts in the running hash by its stored id (deletion design 4).
        if (f.kind === ITEM.tombstone) {
          const t = f.tombstone;
          const said = {
            kind: t.kind,
            channel: t.channel,
            header: t.header && headerDigest(platform, t.header),
          };
          return this.#item(
            f.position,
            t.id,
            () => said,
            () => this.#tomb(t),
            true,
          );
        }
        return this.#item(
          f.position,
          signedId(platform, f.signed),
          () => wholeItem(platform, f.kind, f.signed),
          () => this.#fold(f.kind, f.signed, f.sig, f.position),
        );
      }
      case "stub": {
        // Past the first rest a stub answers no read of this reading (a `read-light` probe crossed the head): a whole read from the cursor brings the message.
        if (this.#light && !this.#first && f.position >= this.#cursor)
          return this.#served ? this.#ask() : [];
        const h = decodeHeader(f.header);
        const said: KeptItem = h.ok
          ? {
              kind: ITEM.message,
              channel: h.value.channel,
              header: headerDigest(this.#r.platform, h.value),
            }
          : { kind: ITEM.message };
        return this.#item(
          f.position,
          f.id,
          () => said,
          () => this.#stub(f.position, f.header),
          true,
        );
      }
      case "got":
        return this.#got(f);
      case "result":
        return this.#answered(f.request, f.code);
      case "head":
        return this.#head(f.n, f.chain, f.mark);
      case "present":
        return [{ do: "present", bots: f.bots }];
      case "about-is":
        return [{ do: "about", version: f.version }];
      case "min-app-is":
        return [{ do: "min-app", version: f.version }];
      default:
        return [];
    }
  }

  #serve(incarnation: Bytes): Out[] {
    this.#inRead = false;
    const first = this.#incarnation === undefined;
    const changed = !first && !bytesEqual(this.#incarnation as Bytes, incarnation);
    if (changed) this.#rewind(); // another incarnation: read again from the start (5.10)
    this.#incarnation = incarnation;
    this.#served = true;
    this.#state = "reading";
    this.#gave = false;
    if (first || changed) this.#first = true; // the first pass under an incarnation
    this.#asked = true;
    this.#asks.clear(); // a `get` dies with its connection: what it asked is asked again by the caller
    return [{ do: "incarnation", incarnation, first, changed }, this.#read()];
  }

  #rewind(): void {
    this.#cursor = 0;
    this.#chain = ZERO;
    this.#shared = new SharedValues();
    this.#log = [];
    this.#secrets.clear();
    this.#stale = false;
    this.#unasked = false;
    this.#channels = new Map();
    this.#space = undefined;
    this.#claims.clear();
    this.#noted.clear();
    this.#stubs.clear();
    this.#heads.clear();
    this.#tombs.clear();
    this.deleted.reset();
  }

  #refused(reason: 1 | 2 | 3 | 5 | 6 | 7): Out[] {
    if (reason === 6) return this.#putBack();
    this.#served = false;
    this.#state = "refused";
    if ((reason === 1 || reason === 2) && this.kept.head && !this.#gave) {
      // A relay put back by hand may lack the add, and fails closed on a head it does not hold.
      this.#gave = true;
      return this.#giveBack("refused", reason);
    }
    return [{ do: "refused", reason }];
  }

  #giveBack(origin: "read" | "refused", reason?: 1 | 2): Out[] {
    const held = this.kept.head;
    if (!held) return this.#putBack(); // no head: the difference lies past it, for this device alone
    this.#origin = origin;
    this.#state = "giving-back";
    if (reason) this.#refusal = reason;
    return [{ do: "give-back", head: held.head, mark: held.mark }];
  }

  #putBack(): Out[] {
    this.#state = "put-back";
    this.kept.putBack = true;
    return [{ do: "put-back" }];
  }

  // Nothing is kept and the cursor stays before the entry: the next connection reads it again, and a version that knows it goes on.
  #updateNeeded(): Out[] {
    this.#served = false;
    this.#state = "update-needed";
    return [{ do: "update-needed" }];
  }

  #fault(why: string): Out[] {
    this.#state = "fault";
    return [{ do: "fault", why }];
  }

  /**
   * The item at `position`, which is `id` and is said to be `said`: a tombstone's or a stub's (`relayed`) is the relay's word beside the
   * id, and must agree with what this device read there. Once folded, the position keeps its id and, the first time, what it holds.
   */
  #item(
    position: number,
    id: Bytes,
    said: () => KeptItem,
    fold: () => Out[],
    relayed = false,
  ): Out[] {
    if (!this.#served) return [];
    if (position > this.#cursor) return this.#ask(); // a gap: items are never skipped
    const { ids, items } = this.kept;
    if (position < ids.length && !bytesEqual(ids.at(position), id)) return this.#giveBack("read"); // 5.11: not what it read here
    if (position < this.#cursor) return [];
    const was = position < items.length ? itemOf(items.at(position)) : undefined;
    // An honest relay erases only messages and a deleted channel's epoch entries, and copies a message's header into its tombstone; an epoch's is judged at the head.
    if (relayed && was && !agrees(was, said()))
      return this.#fault("a tombstone or a stub that is not what was read there");
    this.#state = "reading";
    const out = fold();
    if (this.#state !== "reading") return out;
    if (position === ids.length) ids.push(id);
    // Filled in position order, as every pass reads from 0: a store with fewer items than ids fills them from its next read.
    if (position === items.length) items.push(itemRecord(said()));
    this.#chain = chainLink(this.#r.platform, this.#chain, id);
    this.#cursor += 1;
    return out;
  }

  #ask(): Out[] {
    if (this.#asked) return [];
    this.#asked = true;
    return [this.#read()];
  }

  #read(): Out {
    return this.lightRead
      ? { do: "read", from: this.#cursor, light: true }
      : { do: "read", from: this.#cursor };
  }

  // The mark is the relay's to check (keys design 6): a device checks the length and the running hash.
  #head(n: number, chain: Bytes, mark: Bytes): Out[] {
    const head = { relay: this.#r.relay, n, chain };
    const answer = this.#inRead;
    this.#inRead = false;
    if (!this.#served) return [];
    // A push older than what is held never lowers it; a read that ends before the cursor is a relay behind.
    if (n < this.#cursor) return answer ? this.#giveBack("read") : [];
    if (n > this.#cursor) return this.#ask();
    if (this.kept.ids.length > n) return this.#giveBack("read"); // the relay ends before what was read
    if (n > 0 && !bytesEqual(this.#chain, chain))
      return this.#fault("a head that is not the running hash of the items given");
    const uncovered = this.#judge();
    if (uncovered) return this.#fault(uncovered);
    if (!this.kept.head || n >= this.kept.head.head.n) this.kept.head = { head, mark };
    this.#stale ||= this.#unasked;
    this.#learn();
    this.#state = "rest";
    const first = this.#first;
    this.#first = false;
    return [{ do: "rest", first }];
  }

  #fold(kind: number, signed: Bytes, sig: Bytes, position: number): Out[] {
    const { platform, person } = this.#r;
    const bad = (what: string) => this.#fault(`${what} refused`);
    // The kind is the relay's word, outside the id and the running hash: bytes that do not open with its structure's label are not of it,
    // and an honest relay places nothing it did not take as that kind. Bytes of the kind this reader cannot decode are a newer
    // form's: a message or a deletion is skipped below, and an entry of who is in, which devices or which keys stops the reading.
    // So a newer log entry keeps its log's label and item kind and takes a new kind of entry: under a new label it would be a
    // fault, which no update clears.
    const label = LABELS[kind];
    if (!label || !bytesEqual(signed.subarray(0, label.length), label))
      return this.#fault("an item that is not of its kind");
    if (kind === ITEM.device) {
      const v = checkDeviceEntry(platform, this.#log, signed, sig);
      if (!v.ok) return v.rule === "decode" ? this.#updateNeeded() : bad("a device entry");
      if (this.#log.length === 0 && !bytesEqual(v.value.id, person))
        return this.#fault("not the person I was given");
      const before = activeDevices(platform, this.#log);
      this.#log.push(v.value);
      const after = activeDevices(platform, this.#log);
      const devices = [...before]
        .filter(([id]) => !after.has(id))
        .map(([, d]) => deviceId(platform, d));
      this.#stale = true;
      if (devices.length) return [{ do: "removed", devices, position }];
    } else if (kind === ITEM.member) {
      const d = decodeMemberEntry(signed);
      if (!d.ok) return this.#updateNeeded();
      const id = d.value.channel ?? signedId(platform, signed);
      const c: Channel = this.#channels.get(idKey(id)) ?? {
        members: [],
        epochs: [],
        keys: new Map(),
      };
      const v = checkMemberEntry(platform, c.members, signed, sig, this.#log);
      if (!v.ok || !bytesEqual(d.value.signerPerson, person)) return bad("a member entry");
      c.members.push(v.value);
      this.#channels.set(idKey(id), c);
      if (v.value.space) this.#space ??= idKey(id);
    } else if (kind === ITEM.epoch) {
      const d = decodeEpochEntry(signed);
      if (!d.ok) return this.#updateNeeded();
      const c = this.#channels.get(idKey(d.value.channel));
      if (!c) return bad("an epoch entry");
      const v = checkEpochEntry(platform, c.epochs, c.members, [this.#log], signed, sig);
      if (!v.ok) return bad("an epoch entry");
      // The relay places one only at the current member head and generations (SD 5.7, keys design 5): under older ones, a
      // device removed since could start an epoch. Its signer is then active in the log as read, which the check above holds.
      const e = v.value.entry;
      if (e.memberHead.length !== c.members.length || !atGenerations(e, [this.#log]))
        return bad("an epoch entry");
      c.epochs.push(v.value);
      c.check = undefined;
      this.#stale = true; // its key is opened when one is needed, or at the rest
    } else if (kind === ITEM.deletion) return this.#deletion(signed, sig, position);
    else return this.#message(signed, sig, position);
    return [];
  }

  #world(c: Channel): DeletionWorld {
    return {
      devices: this.#log,
      members: c.members,
      deletion: (device, name) => c.deletions?.has(refKey({ device, name })) === true,
    };
  }

  /** Whether the message at `position` passed in this reading, by its `got` or whole: its header is then its signer's word, not the relay's. */
  passed(position: number): boolean {
    return this.#noted.has(position);
  }

  /** What `buildDeletion` checks a deletion of `channel` against, as this reading stands; `undefined` while no entry of the channel is read. */
  deletionWorld(channel: Bytes): DeletionWorld | undefined {
    const c = this.#channels.get(idKey(channel));
    return c && !c.deleted ? this.#world(c) : undefined;
  }

  /**
   * A message read as a stub: its header is the relay's word until its `got` passes the checks (design 4.3 point 1), so it grows the judge's
   * and the relay's closures and what the device hides, as a tombstone's does, and decides nothing the device refuses, drops or signs (stub
   * headers design 2.1). The epochs and the log read at its position are kept for its `got`.
   */
  #stub(position: number, header: Bytes): Out[] {
    const decoded = decodeHeader(header);
    if (!this.#light || !decoded.ok)
      return this.#fault("a stub nobody asked for or one that does not read");
    const h = decoded.value;
    this.#keep(position, h);
    this.deleted.noteStub(h.channel, {
      sender: h.sender,
      name: h.name,
      re: h.re,
      thread: h.thread,
    });
    return [];
  }

  /** What a `got` of `position` is checked and placed against, and what the pages are chosen from. */
  #keep(position: number, said: MessageHeader): void {
    const h = this.#shared.header(said);
    const stub: Stub = {
      position,
      h,
      epochs: this.#channels.get(idKey(h.channel))?.epochs.length ?? 0,
      length: this.#log.length,
    };
    this.#stubs.set(position, stub);
    const heads = this.#heads.get(idKey(h.channel));
    if (heads) heads.push(stub);
    else this.#heads.set(idKey(h.channel), [stub]);
  }

  /** What a message that passed says to the deletions' closures; once a reading per position, as a page asked again brings the same row. */
  #note(h: MessageHeader, position: number): void {
    if (this.#noted.has(position)) return;
    this.#noted.add(position);
    const held = { sender: h.sender, name: h.name, re: h.re };
    this.deleted.note(h.channel, held, bytesEqual(h.sender, this.#r.self), h.thread);
  }

  /**
   * A `got`: taken for a position asked and not yet answered while served; its id must be the one held at the position and its
   * channel, for a message its whole header and for a tombstone its sender, name, `re` and thread, the stub's. Anything else is a fault (security design 4: the relay gave what its own head does not hold).
   */
  #got(f: Extract<Frame, { type: "got" }>): Out[] {
    if (!this.#served) return [];
    const stub = this.#stubs.get(f.position);
    if (!this.#asks.get(f.request)?.delete(f.position) || !stub)
      return this.#fault("a got that was not asked for");
    const id = this.kept.ids.at(f.position);
    const wrong = () => this.#fault("a got that is not what the position holds");
    if (f.kind === ITEM.tombstone) {
      const t = f.tombstone;
      const { platform } = this.#r;
      // Its header judges it at head: one that is not the stub's could pass under another message's deletion.
      return t.kind === ITEM.message &&
        bytesEqual(t.id, id) &&
        bytesEqual(t.channel, stub.h.channel) &&
        t.header !== undefined &&
        bytesEqual(headerDigest(platform, t.header), headerDigest(platform, stub.h))
        ? this.#tomb(t, true)
        : wrong();
    }
    const decoded = f.kind === ITEM.message && decodeMessage(f.signed);
    if (
      !decoded ||
      !bytesEqual(signedId(this.#r.platform, f.signed), id) ||
      !decoded.ok ||
      !bytesEqual(encodeHeader(decoded.value.header), encodeHeader(stub.h))
    )
      return wrong();
    return this.#message(f.signed, f.sig, f.position, stub).map((o) =>
      o.do === "message" ? { ...o, request: f.request } : o,
    );
  }

  /** The answer to a `get`: a position left unanswered under result 0 is a fault; any other result ends the request, asked again by no one here. */
  #answered(request: number, code: number): Out[] {
    const left = this.#asks.get(request);
    this.#asks.delete(request);
    return code === 0 && left !== undefined && left.size > 0
      ? this.#fault("a get that left a position unanswered")
      : [];
  }

  /** A tombstone: its header judges tombstones and, beside the closure, what the screens hide, and drops nothing; it is judged at the relay's end (design 3.6 point 2). One a `got` brings skips the check of order: a channel deleted while the `get` waited gives an honest one. */
  #tomb(t: Tombstone, got = false): Out[] {
    // An honest relay places only member entries after a channel's deletion: a tombstone of the channel here hides an entry (design 3.6).
    if (!got && this.deleted.deleted(t.channel))
      return this.#fault("a tombstone placed after its channel's deletion");
    const h = t.header;
    if (h) this.deleted.noteTombstone(t.channel, h);
    this.#tombs.set(idKey(t.id), t);
    // A `got` is a light reading's, which closes no turn: it is told of none.
    return h && !got ? [{ do: "tombstone", header: h }] : [];
  }

  /** The fault of the first tombstone no deletion covers: a relay cannot make a device lose a message it holds without a signed reason. Its header decides nothing else. */
  #judge(): string | undefined {
    const tombs = [...this.#tombs.values()];
    this.#tombs.clear();
    const covered = (t: Tombstone) =>
      this.deleted.deleted(t.channel) ||
      (t.header !== undefined &&
        this.deleted.covers(
          t.channel,
          t.header,
          undefined,
          true, // a deletion held and not read is no signed reason from the sequence
        ));
    return tombs.some((t) => !covered(t)) ? "a tombstone no deletion covers" : undefined;
  }

  /**
   * A deletion: checked as the relay checked it, at its place, and what the relay would have refused is
   * not applied (a relay at fault cannot make this device drop it). A channel's own is the end of its
   * epochs and keys here.
   */
  #deletion(signed: Bytes, sig: Bytes, position: number): Out[] {
    const { platform } = this.#r;
    const decoded = decodeDeletion(signed);
    if (!decoded.ok) return []; // a deletion's label and a form this reader does not know: a newer one's
    const c = this.#channels.get(idKey(decoded.value.channel));
    // A channel not read has no member log: the check still verifies the signer and the signature first.
    const world: DeletionWorld = c
      ? this.#world(c)
      : { devices: this.#log, members: [], deletion: () => false };
    const verdict = checkDeletion(platform, world, signed, sig);
    if (!verdict.ok)
      return !c && verdict.rule === "channel"
        ? this.#fault("a deletion of a channel it does not know")
        : [];
    if (!c || c.deleted) return []; // the relay refuses a deletion in a channel already deleted
    const { deletion } = verdict.value;
    c.deletions ??= new Set();
    c.deletions.add(refKey({ device: deletion.signer, name: deletion.name }));
    this.deleted.add(deletion.channel, deletion, ownDevices(platform, this.#log));
    if (deletion.scope === "channel") {
      Object.assign(c, { deleted: true, epochs: [], check: undefined });
      c.keys.clear();
    }
    return [{ do: "deletion", channel: deletion.channel, deletion, position }];
  }

  // `position` is the message's place in the relay's sequence, one order across channels: a bot's
  // profile is read by it (bot-profile design 3.3).
  // A `got` is a message whose stub noted its header already: it is checked and placed as a whole read does, by the epochs and the log read at its position, and shown unless a deletion covers it.
  #message(signed: Bytes, sig: Bytes, position: number, stub?: Stub): Out[] {
    const d = decodeMessage(signed);
    const c = d.ok && this.#channels.get(idKey(d.value.header.channel));
    if (!c) return [];
    c.check ??= messageChecker(
      this.#r.platform,
      c.epochs,
      [this.#log],
      c.members[0]?.space === true,
    );
    // At its place: a device removed before writes nothing, and one removed later keeps what it sent while active. Checked before
    // the claim, so that a copy placed after the removal claims nothing its original needs (stub headers design 2.6).
    const length = stub ? stub.length : this.#log.length;
    const v = c.check(signed, sig, length);
    const last = stub ? c.epochs[stub.epochs - 1] : c.epochs.at(-1);
    if (!v.ok) {
      // The table refuses it after its signature verified, and no reader acts on it (messages design 8). The relay reads no row, so a
      // deletion reaches through it there: the closures take it, or the tombstone of what names it would be a fault here.
      if (refusedAsOwn(v)) this.#note(d.value.header, position);
      return [];
    }
    if (!last) return [];
    const h = v.value.message.header;
    // An epoch entered after the stub's position is none a whole read holds there.
    if (stub && c.epochs.findIndex((e) => bytesEqual(e.id, h.epoch)) >= stub.epochs) return [];
    // Condition 4 by position: the first message that passed with the triple holds it, in the order they pass; a covered one too.
    const first = this.#claims.get(slotKey(h)) ?? position;
    this.#claims.set(slotKey(h), first);
    if (first !== position) return [];
    this.#note(h, position);
    // A light reading keeps a whole message's header as a stub's, so that a page asks it again once it is dropped.
    if (!stub && this.#light) this.#keep(position, h);
    const held = { sender: h.sender, name: h.name, re: h.re };
    if (this.deleted.hides(h.channel, held, h.thread)) return []; // never shown, never run
    const own = sealOf(last.entry, this.#r.person);
    const writers = own && writersOf(this.#r.platform, this.#log, own.generation, length);
    this.#learn();
    const place: Place = {
      epoch: last.id,
      member: writers?.has(idKey(this.#r.self)) === true,
      key: c.keys.get(idKey(last.id)),
      log: this.#log,
      length,
    };
    return [{ do: "message", message: v.value.message, place, position }];
  }

  /**
   * Learns, when `#stale`, what the device's own seals, and those of the recovery keys it holds, give of the log's secrets,
   * and opens what they open. It throws nothing: a fold runs it before the position counts as read, and a throw there
   * would leave the entry folded and the cursor behind.
   */
  #learn(): void {
    if (!this.#stale) return;
    this.#stale = false;
    this.#unasked = false;
    const { platform, self, receiving } = this.#r;
    try {
      const openers = [{ id: self, receiving }, ...this.#recoveries];
      secretsOf(platform, this.#log, openers, this.#secrets);
    } catch {
      this.#unasked = true;
    }
    this.#unlock();
  }

  /** The key of each epoch whose generation's secret is held (keys design 5): a seal that fails its commitment leaves the epoch closed to this device (5.3). */
  #unlock(): void {
    const { platform, person } = this.#r;
    const secretOf = (generation: Bytes) => this.#secrets.get(idKey(generation));
    for (const c of this.#channels.values())
      for (const e of c.epochs) {
        if (c.keys.has(idKey(e.id))) continue;
        const key = openEpochSeal(platform, secretOf, e, person);
        if (key.ok) c.keys.set(idKey(e.id), key.value);
      }
  }
}
