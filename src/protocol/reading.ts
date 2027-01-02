/**
 * The device's reading of the relay's sequence (relay continuity design 4, security design 5.10),
 * written once for the bot and the app. Pure: the caller hands in each frame of a read or a follow
 * and gets back what to do, and keeps `kept` in its store. It never sends, and builds nothing.
 */

import type { Place } from "./bot-reader.ts";
import { bytesEqual, fromHex, toHex, Writer } from "./bytes.ts";
import { Deleted, type Fed } from "./deleted.ts";
import {
  checkDeletion,
  type Deletion,
  type DeletionWorld,
  decodeDeletion,
  type Held,
  ownDevices,
  type Tombstone,
  threadOf,
  writeKeptHeader,
} from "./deletion.ts";
import {
  activeAt,
  activeDevices,
  checkDeviceEntry,
  generationAt,
  generationOf,
  idKey,
  type LoggedEntry,
  namedAt,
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
import { fieldSlot } from "./fields.ts";
import { ascending, type Frame, GET_MAX } from "./frames.ts";
import { owesRenew, type Secrets, secretsOf } from "./generations.ts";
import { deviceId, signedId } from "./ids.ts";
import { isInfo, markOf, ofNoThread, rowRule } from "./items.ts";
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
  senderKind,
} from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { chainLink, type RelayHead } from "./proofs.ts";
import { ID_SIZE, ITEM_SIZE, itemOf, itemRecord, type KeptItem, Records } from "./records.ts";
import { fail, ok, type Result } from "./result.ts";
import { SharedValues } from "./shared-values.ts";
import {
  chained,
  type Erased,
  isStub,
  keyIn,
  keyOf,
  recordKey,
  type ThreadRecord,
  ThreadRecords,
  trimTo,
} from "./thread-records.ts";

/**
 * What a device keeps of the relay between runs: the last head the relay signed, whether it must be recreated, and the names covered
 * outside the sequence (deletion design 3.2). The bot keeps an index too: the id read at each position and what it read there (`items`, from
 * position 0; a store that lost records holds fewer and fills them as it reads again). A light reading's stays empty: its records stand in
 * place of it (local copy design 4).
 */
export interface Kept {
  /** Records of `ID_SIZE`, the bot's alone. */
  ids: Records;
  /** Records of `ITEM_SIZE` (`itemRecord`), the bot's alone. */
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
  /** `changed`: another start of the relay, and the reading starts from 0 again; `restarted`: it went on instead, and the new head is still to come. */
  | { do: "incarnation"; incarnation: Bytes; first: boolean; changed: boolean; restarted?: true }
  /** `request`: the `get` a light reading took the message from, absent for one read in a pass (message search design 3.2: the caller routes by it). */
  | { do: "message"; message: Message; place: Place; position: number; request?: number }
  | { do: "deletion"; channel: Bytes; deletion: Deletion; position: number }
  /** What stays of an erased message, unsigned: a bot's own says that what it names was started and is over (messages design 3). */
  | { do: "tombstone"; header: NonNullable<Tombstone["header"]> }
  /** The entry at `position` makes these devices inactive: a `remove` names one, a `reset` drops every device it does not keep. Said again by every pass from 0. */
  | { do: "removed"; devices: Bytes[]; position: number }
  /** `fetch`: the records whose thread is to be asked whole (`fetchThread`), a light reading's alone. */
  | { do: "rest"; first: boolean; fetch?: string[] }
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

/** A signed entry of devices, members, epochs or deletions, as the relay gave it at `position`. */
export interface PointLog {
  position: number;
  kind: number;
  signed: Bytes;
  sig: Bytes;
}

/** What is left of an erased item at `position`. */
export interface PointTombstone {
  position: number;
  tombstone: Tombstone;
}

/** A message held by its header, which its `got` is checked against; or one a device's files hold (`pointStub`, `restore`). */
export interface PointStub {
  position: number;
  id: Bytes;
  h: MessageHeader;
}

/**
 * What a light reading gives a device to go on from (local copy design 4 and 6): how far it read and the running hash
 * there, the logs, the tombstones, the records, the positions of the newest items, what is still to fetch (positions, and
 * the records whose thread is to be asked whole), and the headers of those positions. `unfiled` are those of
 * `toFetchWhole` no file of the copy holds anything of (the model's `rec.fetch`): neither `toFetch` nor `stubs` has a
 * position of theirs, which the thread brings. The last signed head is not here: it is `Kept.head`, and it all goes back
 * beside it.
 */
export interface Point {
  position: number;
  chain: Bytes;
  logs: PointLog[];
  tombstones: PointTombstone[];
  stubs: PointStub[];
  newest: [key: string, positions: number[]][];
  toFetch: number[];
  toFetchWhole: string[];
  unfiled: string[];
  records: ThreadRecord[];
}

/** A thread asked whole: the record's positions and hash when it was asked, and what answered them so far. */
interface Fetch {
  positions: ReadonlySet<number>;
  hash: Bytes;
  got: Map<number, Extract<Frame, { type: "got" }>>;
}

const erasedOf = (channel: Bytes, { sender, name, re, thread }: Held): Erased => ({
  channel,
  sender,
  name,
  re,
  thread,
});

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

/** What a tombstone says its position held. */
const saidOf = (platform: Platform, t: Tombstone): KeptItem => ({
  kind: t.kind,
  channel: t.channel,
  header: t.header && headerDigest(platform, t.header),
});

/** What a point keeps of a message the deletions take: what its tombstone does (local copy design 9). */
function buried({ position, id, h }: PointStub): PointTombstone {
  const { channel, sender, name, re, thread } = h;
  const header = { sender, name, re, thread };
  return { position, tombstone: { id, kind: ITEM.message, channel, header } };
}

/** The order of things by their place in the relay's sequence. */
export const byPosition = (a: { position: number }, b: { position: number }): number =>
  a.position - b.position;

const sameHeader = (a: MessageHeader, b: MessageHeader): boolean =>
  bytesEqual(encodeHeader(a), encodeHeader(b));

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
  #first = true; // the next complete pass is the first of a read from 0
  #wentOn = false; // the relay started again and the reading went on: no head of that start has matched what it read
  #why: string | undefined; // what a relay that takes the head being given back is at fault for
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
  // order they passed; a stub's header claims nothing (stub headers design 2.6). `restore` claims for those given before its point
  #claims = new Map<string, number>();
  #noted = new Set<number>(); // the positions whose message the closures took, once in a reading
  #stubs = new Map<number, Stub>(); // every message read as a stub: what a `got` is checked and placed against
  #byChannel: Map<string, Stub[]> | undefined; // the same by channel, in position order, made when asked and until more is read
  #unjudged = new Set<string>(); // by record key, the threads a header came for since `letGo` last judged every header held
  // per `get` in flight, the positions asked and not yet answered, and the threads it asks whole, by their record's key
  #asks = new Map<number, { left: Set<number>; fetches?: [key: string, fetch: Fetch][] }>();
  // A light reading's alone (local copy design 3, 4 and 7): a record for each thread, and what a point gives beside them.
  #records: ThreadRecords;
  #logged = new Map<number, PointLog | PointTombstone>(); // its log entries and tombstones, by position
  #unkept = new Map<number, Stub>(); // its whole messages that no stub holds, which their records still read
  // Its whole messages held by their header while their thread is awaited, by position, each with the record's key.
  #waiting = new Map<number, { key: string; signed: Bytes; sig: Bytes }>();
  #ids = new Map<number, string>(); // in hex, the id of each message whose header is held: a view of a frame would hold all that came with it
  #fetches = new Map<string, Fetch>(); // by record key, the threads being asked whole
  #whole = new Set<string>(); // the records whose thread is to be asked whole
  #unfiled = new Set<string>(); // those of `#whole` no file of the copy holds anything of, until they are given
  #resumed = false; // it went on from a point, and no head has matched what it read since
  #lists = new Map<string, Stub[]>(); // by record key, the headers held of a thread, until more is read
  #mayWrite = new WeakMap<Stub, boolean>(); // whether a message's writer may send its row, once the log says who wrote it
  #tombs = new Map<string, Tombstone>(); // read and not judged: a deletion that covers one may come after it
  #tombsRead = 0; // every tombstone read, never counted down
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
    this.#records = new ThreadRecords(
      reader.platform,
      (s) => this.written(s),
      (device) => activeAt(reader.platform, this.#log, this.#log.length).has(idKey(device)),
      (device) =>
        namedAt(reader.platform, this.#log, this.#log.length).get(idKey(device))?.kind === "bot",
    );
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
   * The messages of `channel` a light reading holds the header of (a stub, or a whole message that passed 5.6), in position order: what the
   * start set is chosen from. Not every message of it: see `letGo`.
   */
  stubsOf(channel: Bytes): readonly Stub[] {
    if (!this.#byChannel) {
      this.#byChannel = new Map();
      for (const stub of [...this.#stubs.values()].sort(byPosition)) {
        const key = idKey(stub.h.channel);
        const list = this.#byChannel.get(key);
        if (list) list.push(stub);
        else this.#byChannel.set(key, [stub]);
      }
    }
    return this.#byChannel.get(idKey(channel)) ?? [];
  }

  /** The messages this device wrote, in any channel, that the reading holds the header of and whose name `of` takes. */
  own(of: (name: Bytes) => boolean): Stub[] {
    return [...this.#stubs.values()].filter(({ h }) => this.wrote(h, of));
  }

  /** Whether the message of a header is this device's own and `of` takes its name. */
  wrote(
    { sender, name }: Pick<MessageHeader, "sender" | "name">,
    of: (name: Bytes) => boolean,
  ): boolean {
    return bytesEqual(sender, this.#r.self) && of(name);
  }

  /** The place of the last item read of `channel`, log entries and deletions apart; `undefined` with none. */
  lastPosition(channel: Bytes): number | undefined {
    return this.#records.lastPosition(channel);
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

  /** Whether the next `read` goes as `read-light`: a light reader's first pass of a read from 0, until it reaches rest (design 4.3 point 1). */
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
      // A relay put back by hand can refuse a device it lacks: an app, which erases its copy on a removal, is told of none
      // while its give-back has no answer (local copy design 6 and 9).
      if (code === undefined && refused === undefined && this.#light) return [];
      return [{ do: "refused", reason: this.#refusal }];
    }
    // Result 0 or 1: the relay holds the head, or takes no head of this key; the difference lies past
    // what this device can prove (RC L9), and the model puts the relay back for it on any answer but 'accepted'.
    if (code !== undefined) return this.#why ? this.#fault(this.#why) : this.#putBack();
    this.#state = "reading"; // no answer: the next read finds the difference again
    return [];
  }

  /** Whether the reading can take a `get` now: a light one, served, past its first pass, not one that went on and has no head yet, and not faulted or giving back (design 4.3 point 2). */
  get asking(): boolean {
    const verified = !this.#first && !this.#wentOn;
    return this.#light && this.#served && verified && ["reading", "rest"].includes(this.#state);
  }

  /**
   * The key of the thread the message at `position` is held for: one held by its header (`#awaits`), or one read before its
   * thread was to be asked whole or being asked, never a newest item. With no `thread`, no `get` takes it.
   */
  heldFor(position: number): string | undefined {
    const waiting = this.#waiting.get(position);
    if (waiting) return waiting.key;
    const h = this.#headerAt(position)?.h;
    if (!h || ofNoThread(h)) return undefined;
    const key = keyOf(h);
    return this.#away(key) ? key : undefined;
  }

  /** Whether a message that came whole is held for the thread `key` until that is given (`heldFor`): no field, which asks for no thread, and none a deletion hides. */
  holdsLive(key: string): boolean {
    return [...this.#waiting].some(([position, w]) => {
      const stub = w.key === key && this.#headerAt(position);
      return !!stub && fieldSlot(stub.h) === undefined && !this.hides(stub);
    });
  }

  // The thread `key` is to be asked whole, and nothing of it is filed until it is given.
  #askUnfiled(key: string): void {
    this.#whole.add(key);
    this.#unfiled.add(key);
  }

  // Whether the thread `key` is to be asked whole or being asked.
  #away(key: string): boolean {
    return this.#whole.has(key) || this.#fetches.has(key);
  }

  /**
   * Whether `positions` can be asked of any `get`: 1 to 256, ascending, each a message read, as a stub or whole, and not held
   * for its thread, or with `threads` a position of the fetch of one of them; one that cannot is asked by no one.
   */
  listed(positions: readonly number[], threads?: readonly string[]): boolean {
    const fetches = threads?.map((key) => this.#fetches.get(key));
    const held = fetches
      ? (p: number) => fetches.some((fetch) => fetch?.positions.has(p))
      : (p: number) => this.#headerAt(p) !== undefined;
    return (
      positions.length > 0 &&
      positions.length <= GET_MAX &&
      ascending(positions) &&
      positions.every(
        (p) =>
          held(p) &&
          // Its `got` would claim its name before what was there first in its thread is judged.
          (threads !== undefined || this.heldFor(p) === undefined),
      )
    );
  }

  /**
   * Records a `get` the caller is about to send as `request` for `positions`, which must be `listed`; the `got` that answers one is taken
   * only for these (design 4.3 point 2). Refused when the reading is not `asking` and for a request in flight; nothing is recorded then.
   * `threads` are the keys given to `fetchThread`, for a `get` of those threads.
   */
  ask(
    request: number,
    positions: readonly number[],
    threads?: readonly string[],
  ): Result<undefined> {
    if (!this.asking || this.#asks.has(request) || !this.listed(positions, threads))
      return fail("bad-input");
    const fetches = threads?.flatMap((key): [string, Fetch][] => {
      const fetch = this.#fetches.get(key);
      return fetch ? [[key, fetch]] : [];
    });
    this.#asks.set(request, { left: new Set(positions), ...(fetches && { fetches }) });
    return ok(undefined);
  }

  /**
   * The copy lost its file of the thread of the record `key`: it is to be asked whole, and nothing of it is filed until it
   * is given (`Point.unfiled`). Nothing for a thread that left or has no record.
   */
  unfile(key: string): void {
    const record = this.#records.records.get(key);
    if (!record || record.left) return;
    this.#askUnfiled(key);
  }

  /**
   * The positions of the thread of the record `key` (`recordKey`), for the caller to `ask` with `key`, beside other threads'. Its
   * messages are given once all of them are answered, and only if they are what the record says was read when this was
   * called (local copy design 7); one that comes whole in the meantime is held by its header and given after them.
   * None for a thread with no record; `undefined` while the reading is not `asking`: no `get` could end the fetch.
   */
  fetchThread(key: string): number[] | undefined {
    if (!this.asking) return undefined;
    const record = this.#records.records.get(key);
    if (!record) return [];
    const positions = new Set(record.positions);
    this.#fetches.set(key, { positions, hash: record.hash, got: new Map() });
    return [...positions];
  }

  /** The records of `channel`'s threads, what is open in each worked out; none for a reading that is not light. */
  records(channel: Bytes): ThreadRecord[] {
    this.#settle(channel);
    return this.#records.of(channel);
  }

  /** The record `key`, whose positions are as read; what is open in it, and its state after a deletion, are `records`' to work out. */
  record(key: string): ThreadRecord | undefined {
    return this.#records.records.get(key);
  }

  /** The records changed since the last call; one that a deleted channel took is not among them. */
  changedRecords(): ThreadRecord[] {
    this.#settle();
    return this.#records.changed();
  }

  /** Whether the writer of `s` may send its row into a channel of its class (`rowRule`), once the log says who wrote it: only what it may opens, ends and counts (messages design 8). */
  written(s: Stub): boolean {
    let may = this.#mayWrite.get(s);
    if (may === undefined) {
      const c = this.#channels.get(idKey(s.h.channel));
      const epoch = c?.epochs.find((e) => bytesEqual(e.id, s.h.epoch));
      const kind = epoch && senderKind(this.#r.platform, epoch, [this.#log], s.h.sender);
      if (!kind) return false; // the log may name its sender later
      may = !rowRule(s.h, kind, c?.members[0]?.space === true);
      this.#mayWrite.set(s, may);
    }
    return may;
  }

  /** The header of the message held at `position`, which the copy's files keep beside it; none of a message erased or deleted. */
  pointStub(position: number): PointStub | undefined {
    const s = this.#at(position);
    return s && isStub(s) ? { position, id: this.#id(position), h: s.h } : undefined;
  }

  /**
   * Whether the copy keeps the message held at `position` (local copy design 3): of a thread it holds, one of a topic not
   * marked `relay`, the title of a line and a piece no closing message holds; of a channel or the space, the newest items.
   * Nothing of a thread no file holds (`Point.unfiled`), until it is given whole.
   */
  copies(position: number): boolean {
    const s = this.#at(position);
    if (!s || !isStub(s) || this.#unfiled.has(keyOf(s.h))) return false;
    return this.#records.wants(s, this.#held(s.h));
  }

  /** Whether the message held at `position` is erased: a tombstone stands there, or the deletions read take it. */
  erased(position: number): boolean {
    const s = this.#at(position);
    return s !== undefined && !isStub(s);
  }

  /** Goes up whenever a message held may have been `erased`, and never back: who found none erased looks again once it moved. */
  get erasures(): number {
    return this.#tombsRead + this.deleted.taken;
  }

  /** Whether the deletions read take the message of a header held: the relay's word may be all there is of it. */
  drops({ h }: Pick<Stub, "h">): boolean {
    const { channel, sender, name, re, thread } = h;
    return this.deleted.drops(channel, { sender, name, re }, thread);
  }

  /** Whether a deletion hides the message of a header from the screens (`Deleted.hides`): one read, or one made here. */
  hides({
    h,
  }: {
    h: Pick<MessageHeader, "channel" | "sender" | "name" | "re" | "thread">;
  }): boolean {
    const { channel, sender, name, re, thread } = h;
    return this.deleted.hides(channel, { sender, name, re }, thread);
  }

  // The headers held of the thread `h` is of, which `wants` asks for.
  #held(h: MessageHeader): Stub[] {
    const key = keyOf(h);
    let list = this.#lists.get(key);
    if (!list) {
      const record = this.#records.records.get(key);
      list = record ? this.#memory(record).filter(isStub) : [];
      this.#lists.set(key, list);
    }
    return list;
  }

  /**
   * What a device keeps to go on from (local copy design 6). `owed` says of an own message whether the caller waits to read
   * it back: that one is still to fetch whatever its topic. `has` says whether the copy's files hold the message at a
   * position, opened: then it is not to fetch, and else it is, though given before.
   * `undefined` when there is nothing to keep: no light reading, not past the relay's end under its present start, or a
   * tombstone not judged yet (design 9).
   */
  point({
    owed,
    has,
  }: {
    owed?: ((name: Bytes) => boolean) | undefined;
    has: (position: number) => boolean;
  }): Point | undefined {
    if (!this.#pointable()) return undefined;
    this.#settle();
    const { logs, tombstones } = this.#kept(this.#logged.values());
    const saved = this.#records.saved();
    const newest = new Set(saved.newest.flatMap(([, positions]) => positions));
    const stubs: PointStub[] = [];
    const toFetch: number[] = [];
    for (const stub of [...this.#stubs.values(), ...this.#unkept.values()].sort(byPosition)) {
      const { position, h } = stub;
      const erased = this.#logged.has(position);
      if (erased || this.deleted.deleted(h.channel)) continue;
      // Design 9: of what the deletions take, only what a tombstone keeps.
      const left = this.#leftOf(stub);
      if (left) {
        tombstones.push(left);
        continue;
      }
      if (this.#unfiled.has(keyOf(h))) continue; // its thread brings it
      const own = owed !== undefined && this.wrote(h, owed);
      const wanted = !has(position) && (own || this.#records.wants(stub, this.#held(h)));
      if (wanted) toFetch.push(position);
      if (wanted || newest.has(position)) stubs.push({ position, id: this.#id(position), h });
    }
    return {
      position: this.#cursor,
      chain: this.#chain,
      logs: logs.sort(byPosition),
      tombstones: tombstones.sort(byPosition),
      stubs,
      toFetch,
      toFetchWhole: [...this.#whole].sort(),
      unfiled: [...this.#unfiled].sort(),
      ...saved,
    };
  }

  /**
   * Takes out of `point`, one saved earlier, what the deletions read take of `channel` (local copy design 9), leaving of
   * each message what its tombstone keeps: of its headers, and of `taken`, those the caller took out of its own files. A
   * record holds open no more than this reading's does. A deleted channel keeps what `point` keeps of one.
   */
  scrubPoint(point: Point, channel: Bytes, taken: readonly PointStub[]): void {
    this.#settle();
    const of = (other: Bytes) => bytesEqual(other, channel);
    const out = new Map(taken.map((x) => [x.position, x]));
    point.stubs = point.stubs.filter((x) => {
      if (!of(x.h.channel) || !this.drops(x)) return true;
      out.set(x.position, x);
      return false;
    });
    point.toFetch = point.toFetch.filter((p) => !out.has(p));
    Object.assign(point, this.#kept([...point.logs, ...point.tombstones]));
    if (this.deleted.deleted(channel)) {
      const other = (key: string) => !keyIn(channel, key);
      point.records = point.records.filter((r) => !of(r.channel));
      point.toFetchWhole = point.toFetchWhole.filter(other);
      point.unfiled = point.unfiled.filter(other);
      point.newest = point.newest.filter(([key]) => other(key));
    } else {
      for (const x of out.values()) point.tombstones.push(buried(x));
      for (const record of point.records) {
        const now = of(record.channel) && this.#records.records.get(recordKey(record));
        if (now) trimTo(record, now);
      }
    }
    point.tombstones.sort(byPosition);
  }

  // What a point keeps of log entries and tombstones: a deleted channel keeps its member entries and the deletion, and its
  // epoch entries as tombstones alone (design 9).
  #kept(logged: Iterable<PointLog | PointTombstone>): Pick<Point, "logs" | "tombstones"> {
    const logs: PointLog[] = [];
    const tombstones: PointTombstone[] = [];
    for (const x of logged) {
      if ("tombstone" in x) {
        const { kind, channel } = x.tombstone;
        if (kind !== ITEM.message || !this.deleted.deleted(channel)) tombstones.push(x);
        continue;
      }
      const epoch = x.kind === ITEM.epoch ? decodeEpochEntry(x.signed) : undefined;
      if (epoch?.ok && this.deleted.deleted(epoch.value.channel)) {
        const id = signedId(this.#r.platform, x.signed);
        const tombstone = { id, kind: ITEM.epoch, channel: epoch.value.channel };
        tombstones.push({ position: x.position, tombstone });
      } else logs.push(x);
    }
    return { logs, tombstones };
  }

  // Whether there is something to keep (`point`).
  #pointable(): boolean {
    const behind = this.#first || this.#wentOn || this.#tombs.size > 0;
    return this.#light && !behind && ["reading", "rest"].includes(this.#state);
  }

  /**
   * Marks as left each thread with no `copy` item since `before`, nothing open and not to be asked whole nor being asked,
   * that is `Done` by `done`, asked of its record's key, or that no bot takes part in, which nothing sets `Done` (local
   * copy design 4): nothing of it is wanted until an item joins it. `false` when the reading has no point now, and
   * nothing is judged.
   */
  leave(before: number, done: (key: string) => boolean): boolean {
    if (!this.#pointable()) return false;
    this.#settle();
    for (const [key, record] of this.#records.records) {
      if (record.last >= before || record.open.length > 0 || this.#away(key)) continue;
      if (!record.withBot || done(key)) record.left = true;
    }
    return true;
  }

  /**
   * Whether the thread of the record `key` got a header since `letGo` last judged every one held. One that got none, and that
   * the screens do not have, has nothing more to let go of.
   */
  unjudged(key: string): boolean {
    return this.#unjudged.has(key);
  }

  /**
   * Lets go of each header held that the device needs no more, as a launch from its copy holds none of them (local copy design 4): all but
   * those of what the copy keeps (`copies`), of the state of each thread that did not leave, of what `stays` takes, and of what is asked or
   * held for its thread. Of a message the deletions read take, what its tombstone keeps stays. The records say the rest of a thread, and
   * the thread asked whole brings its headers back. Nothing goes while the reading has no point. With `threads`, only headers of these go.
   */
  letGo(stays: (stub: Stub) => boolean, threads?: Iterable<string>): void {
    if (!this.#pointable()) return;
    this.#settle(); // the last time all that is held says what is open
    const asked = new Set([...this.#asks.values()].flatMap(({ left }) => [...left]));
    const kept = (stub: Stub): boolean => {
      const key = keyOf(stub.h);
      const record = this.#records.records.get(key);
      return (
        this.#away(key) ||
        this.copies(stub.position) ||
        (record?.state === stub.position && !record.left) ||
        stays(stub)
      );
    };
    const held = threads
      ? [...threads]
          .flatMap((key) => this.#records.records.get(key)?.positions ?? [])
          .flatMap((p) => this.#headerAt(p) ?? [])
      : [...this.#stubs.values(), ...this.#unkept.values()];
    if (!threads) this.#unjudged.clear();
    for (const stub of held) {
      const { position, h } = stub;
      if (asked.has(position) || this.#waiting.has(position)) continue;
      if (!this.#logged.has(position) && !this.deleted.deleted(h.channel)) {
        const left = this.#leftOf(stub);
        if (left) this.#logged.set(position, left);
        else if (kept(stub)) continue;
      }
      this.#stubs.delete(position);
      this.#unkept.delete(position);
      this.#ids.delete(position);
    }
    this.#byChannel = undefined;
    this.#lists.clear();
  }

  /**
   * Takes back what `point` gave, in a light reading not served yet, whose `kept` holds the head of that device: it reads
   * from there on, and one of a relay put back or at fault keeps what it takes to show it. `held` is what the device's files
   * hold of the messages given before the saved point; they, and the newest items `point` no longer asks for, are claimed
   * and noted as given (local copy design 10, the model's `launch`). A thread whose file is missing or altered is one of
   * both `point.toFetchWhole` and `point.unfiled`. The logs are checked again as when they were read, and what they make
   * the caller do is given back. An entry refused, or not known to this version, takes nothing: the reading is as before it,
   * and that alone is given back, for the caller to erase the copy.
   */
  restore(point: Point, held: readonly PointStub[] = []): Out[] {
    const state = this.#state;
    if (!this.#light || this.#served || !["reading", "put-back", "fault"].includes(state))
      return [];
    this.#rewind();
    this.#first = true;
    const out: Out[] = [];
    const toFetch = new Set(point.toFetch);
    const given = new Set([
      ...held.map((x) => x.position),
      ...point.stubs.map((x) => x.position).filter((p) => !toFetch.has(p)),
    ]);
    const stubs = new Map([...point.stubs, ...held].map((x) => [x.position, x]));
    // In the order of the sequence: what is read at a position is placed by the logs as far as it.
    for (const x of [...point.logs, ...point.tombstones, ...stubs.values()].sort(byPosition)) {
      if ("signed" in x) {
        const said = this.#fold(x.kind, x.signed, x.sig, x.position);
        // A copy is never repaired (design 5): nothing of it stays beside an entry that is not taken.
        if (said.some((o) => o.do === "fault" || o.do === "update-needed")) {
          this.#rewind();
          this.#state = state; // the word is of the copy, and the relay may serve an entry that is taken
          return said;
        }
        out.push(...said);
        this.#logged.set(x.position, x);
      } else if ("tombstone" in x) {
        this.#logged.set(x.position, x);
        this.#tomb(x.tombstone, true); // judged at the next head, as when it was read
      } else {
        this.#ids.set(x.position, toHex(x.id));
        this.#stubbed(x.position, x.h);
        if (given.has(x.position) && this.#claim(x.h, x.position)) this.#note(x.h, x.position);
      }
    }
    this.#records.restore(point);
    const unfiled = new Set(point.unfiled);
    for (const key of point.toFetchWhole) {
      // With no record there is nothing to ask, and what is held for it would wait for no `get`.
      if (!this.#records.records.has(key)) continue;
      if (unfiled.has(key)) this.#askUnfiled(key);
      else this.#whole.add(key);
    }
    this.#cursor = point.position;
    this.#chain = point.chain;
    this.#resumed = true;
    this.#unjudged.clear(); // a point holds what the `letGo` before its save kept
    return out;
  }

  take(f: Frame): Out[] {
    this.#lists.clear();
    this.#byChannel = undefined;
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
        const from = this.#cursor;
        // A tombstone counts in the running hash by its stored id (deletion design 4).
        const id = f.kind === ITEM.tombstone ? f.tombstone.id : signedId(platform, f.signed);
        let kept: KeptItem | undefined;
        const said = () => {
          kept ??=
            f.kind === ITEM.tombstone
              ? saidOf(platform, f.tombstone)
              : wholeItem(platform, f.kind, f.signed);
          return kept;
        };
        const fold = () =>
          f.kind === ITEM.tombstone
            ? this.#tomb(f.tombstone)
            : this.#fold(f.kind, f.signed, f.sig, f.position);
        const out = this.#item(f.position, id, said, fold, f.kind === ITEM.tombstone);
        if (this.#light && this.#cursor > from) this.#file(f, id, said());
        return out;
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
        const from = this.#cursor;
        const out = this.#item(
          f.position,
          f.id,
          () => said,
          () => this.#stub(f.position, f.header),
          true,
        );
        if (this.#light && this.#cursor > from) this.#file(f, f.id, said);
        return out;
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
    const other = !first && !bytesEqual(this.#incarnation as Bytes, incarnation);
    // A light reading goes on across a start of the relay (local copy design 6): the running hash at the next head says whether
    // its past is the one this device read, once there is a head to give back. A bot reads again: what it reads decides what it runs.
    if (other && this.#light && this.#cursor > 0 && this.kept.head) this.#wentOn = true;
    else if (other) this.#rewind(); // another incarnation: read again from the start (5.10)
    const changed = other && !this.#wentOn;
    this.#incarnation = incarnation;
    this.#served = true;
    this.#state = "reading";
    this.#gave = false;
    if (first || changed) this.#first = true; // a read from 0: its first pass
    this.#asked = true;
    this.#asks.clear(); // a `get` dies with its connection: what it asked is asked again by the caller
    this.#fetches.clear(); // and so does a thread being asked whole
    const restarted = this.#wentOn && { restarted: true as const };
    return [{ do: "incarnation", incarnation, first, changed, ...restarted }, this.#read()];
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
    this.#byChannel = undefined;
    this.#unjudged.clear();
    this.#tombs.clear();
    this.deleted.reset();
    this.#records.clear();
    const held = [this.#logged, this.#unkept, this.#waiting, this.#ids, this.#fetches, this.#lists];
    for (const map of held) map.clear();
    this.#whole.clear();
    this.#unfiled.clear();
    this.#resumed = false;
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

  // `why` is the fault a relay that takes the head back is at.
  #giveBack(origin: "read" | "refused", reason?: 1 | 2, why?: string): Out[] {
    const held = this.kept.head;
    if (!held) return this.#putBack(); // no head: the difference lies past it, for this device alone
    this.#origin = origin;
    this.#why = why;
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
   * id, and must agree with what this device read there. Once folded, the position keeps its id and, the first time, what it holds: the bot's in its index, a light reading's in the records (`#file`).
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
    const had = this.#idAt(position);
    if (had && !bytesEqual(had, id)) return this.#giveBack("read"); // 5.11: not what it read here
    if (position < this.#cursor) return [];
    // Local copy design 6 point 4: a light reading reaches the last head it was given through what it reads.
    const last = this.#light ? this.kept.head?.head : undefined;
    const reached = () => chainLink(this.#r.platform, this.#chain, id);
    if (last?.n === position + 1 && !bytesEqual(last.chain, reached()))
      return this.#giveBack("read");
    const was = position < items.length ? itemOf(items.at(position)) : undefined;
    // An honest relay erases only messages and a deleted channel's epoch entries, and copies a message's header into its tombstone; an epoch's is judged at the head.
    if (relayed && was && !agrees(was, said()))
      return this.#fault("a tombstone or a stub that is not what was read there");
    this.#state = "reading";
    const out = fold();
    // Before the first head under another start, or after a point, an entry may be refused because the relay was put back by
    // hand: the head it signed is what tells the two apart (local copy design 6).
    const refused = (this.#wentOn || this.#resumed) && out.find((o) => o.do === "fault");
    if (refused) return this.#giveBack("read", undefined, refused.why);
    if (this.#state !== "reading") return out;
    if (!this.#light) {
      if (position === ids.length) ids.push(id);
      // Filled in position order, as every pass reads from 0: a store with fewer items than ids fills them from its next read.
      if (position === items.length) items.push(itemRecord(said()));
    }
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
    // A reading that went on from a point starts short of the last head it was given, and the relay cannot end before it.
    if (this.#light && this.kept.head && n < this.kept.head.head.n)
      return answer ? this.#giveBack("read") : [];
    if (n > 0 && !bytesEqual(this.#chain, chain)) {
      // A light reading gives the head it holds back: what differs may be its past, read under an earlier start.
      if (this.#light && this.kept.head) return this.#giveBack("read");
      return this.#fault("a head that is not the running hash of the items given");
    }
    const uncovered = this.#judge();
    if (uncovered) return this.#fault(uncovered);
    // Only now has what came since the saved point, or under the relay's new start, closed what it closes.
    if (this.#resumed || this.#wentOn) this.#askOpen();
    // What is held for a thread that no one asks and that is not to be asked whole: its `get` went with a connection.
    const freed = [...new Set([...this.#waiting.values()].map((w) => w.key))]
      .filter((key) => !this.#whole.has(key) && !this.#fetches.has(key))
      .flatMap((key) => this.#release(key));
    if (!this.kept.head || n >= this.kept.head.head.n) this.kept.head = { head, mark };
    this.#stale ||= this.#unasked;
    this.#learn();
    this.#state = "rest";
    const first = this.#first;
    this.#first = false;
    this.#wentOn = false;
    this.#resumed = false;
    const fetch = this.#whole.size > 0 && { fetch: [...this.#whole] };
    return [...freed, { do: "rest", first, ...fetch }];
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
      if (devices.length) {
        // What a removed bot left open is over (messages design 6).
        for (const record of this.#records.records.values()) this.#records.touch(record, false);
        return [{ do: "removed", devices, position }];
      }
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
    else return this.#awaits(signed, sig, position) ? [] : this.#message(signed, sig, position);
    return [];
  }

  // Local copy design 6 point 1, the model's `copyStart`: a thread the copy holds in part with something open is asked
  // whole, for its steps.
  #askOpen(): void {
    this.#settle();
    for (const record of this.#records.records.values())
      if (record.open.length > 0 && this.#partly(record)) this.#whole.add(recordKey(record));
  }

  // Local copy design 10, the model's `awaited`: a message of a thread to be asked whole, being asked or gone from the copy
  // is held by its header until the thread is given, so that what was there first is judged first. Not one of the newest
  // items, of no thread.
  #awaits(signed: Bytes, sig: Bytes, position: number): boolean {
    if (!this.#light) return false;
    const d = decodeMessage(signed);
    if (!d.ok || ofNoThread(d.value.header)) return false;
    const key = keyOf(d.value.header);
    if (!this.#away(key) && !this.#records.records.get(key)?.left) return false;
    this.#stubbed(position, d.value.header);
    // Copied, as a log entry is in `#file`.
    this.#waiting.set(position, {
      key,
      signed: Uint8Array.from(signed),
      sig: Uint8Array.from(sig),
    });
    return true;
  }

  // The messages held for the thread `key`, in the order they came; one given or erased since is left.
  #release(key: string): Out[] {
    const out: Out[] = [];
    for (const [position, w] of this.#waiting) {
      if (w.key !== key) continue;
      this.#waiting.delete(position);
      if (this.passed(position) || this.#logged.has(position)) continue;
      out.push(...this.#message(w.signed, w.sig, position, this.#stubs.get(position)));
    }
    return out;
  }

  #world(c: Channel): DeletionWorld {
    return {
      devices: this.#log,
      members: c.members,
      deletion: (device, name) => c.deletions?.has(refKey({ device, name })) === true,
    };
  }

  /** Whether the message at `position` passed in this reading or in the one it goes on from, by its `got` or whole: its header is then its signer's word, not the relay's. */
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
    this.#stubbed(position, decoded.value);
    return [];
  }

  // A header of the relay's word, held at its position.
  #stubbed(position: number, h: MessageHeader): void {
    this.#stubs.set(position, this.#placed(position, h));
    this.deleted.noteStub(h.channel, {
      sender: h.sender,
      name: h.name,
      re: h.re,
      thread: h.thread,
    });
  }

  // `said`, read at `position`, with the channel's epochs and the device log as far as they were read there: as now, by default.
  #placed(
    position: number,
    said: MessageHeader,
    epochs = this.#channels.get(idKey(said.channel))?.epochs.length ?? 0,
    length = this.#log.length,
  ): Stub {
    this.#unjudged.add(keyOf(said));
    return { position, h: this.#shared.header(said), epochs, length };
  }

  // `#placed` for a position the reading has passed, from the entries read before it.
  #placedAt(position: number, said: MessageHeader): Stub {
    let [epochs, length] = [0, 0];
    for (const x of this.#logged.values()) {
      if (x.position > position || !("signed" in x)) continue;
      if (x.kind === ITEM.device) length += 1;
      const epoch = x.kind === ITEM.epoch ? decodeEpochEntry(x.signed) : undefined;
      if (epoch?.ok && bytesEqual(epoch.value.channel, said.channel)) epochs += 1;
    }
    return this.#placed(position, said, epochs, length);
  }

  // What a light reading files of the item it has just read at the cursor, which is `id` and `said`: its thread's record
  // takes a message in, and a point gives a log entry or a tombstone as it came.
  #file(f: Extract<Frame, { type: "item" | "stub" }>, id: Bytes, said: KeptItem): void {
    const { position } = f;
    if (f.type === "stub") {
      this.#ids.set(position, toHex(id));
      this.#noteThread(id, said, this.#stubs.get(position) as Stub, position);
    } else if (f.kind === ITEM.tombstone) {
      const t = f.tombstone;
      this.#logged.set(position, { position, tombstone: t });
      if (t.header) this.#noteThread(id, said, erasedOf(t.channel, t.header), position);
    } else if (f.kind === ITEM.message) {
      const d = decodeMessage(f.signed);
      if (!d.ok) return; // a newer form's: it names no thread
      let stub = this.#stubs.get(position);
      if (!stub) {
        stub = this.#placed(position, d.value.header);
        this.#unkept.set(position, stub);
      }
      this.#ids.set(position, toHex(id));
      this.#noteThread(id, said, stub, position);
    } else {
      // Copied: the frame's bytes may be a view of all that arrived with it.
      const [signed, sig] = [Uint8Array.from(f.signed), Uint8Array.from(f.sig)];
      this.#logged.set(position, { position, kind: f.kind, signed, sig });
    }
  }

  #noteThread(id: Bytes, kept: KeptItem, item: Stub | Erased, position: number): void {
    const key = keyOf(isStub(item) ? item.h : item);
    const record = this.#records.records.get(key);
    const left = record?.left === true;
    const talking = this.#records.note(position, id, kept, item);
    // The model's `noteCopy`: a thread that left the copy comes back whole with the item that brings it back, and at its
    // first message so does a thread with a record alone, what was not kept of it included (local copy design 3 and 6).
    const back = left && record.left === false;
    if (!back && !(talking && this.#partly(talking))) return;
    this.#askUnfiled(key);
  }

  // Whether memory lacks a position of `record`'s thread: only a reading that went on from a point does.
  #partly(record: ThreadRecord): boolean {
    return record.positions.some((p) => !this.#logged.has(p) && !this.#headerAt(p));
  }

  // The header held of the message at `position`: a stub's, or that of a whole message no stub holds.
  #headerAt(position: number): Stub | undefined {
    return this.#stubs.get(position) ?? this.#unkept.get(position);
  }

  // What the tombstone of `stub`'s message keeps, when the deletions read take it (local copy design 9).
  #leftOf(stub: Stub): PointTombstone | undefined {
    const { position, h } = stub;
    return this.drops(stub) ? buried({ position, id: this.#id(position), h }) : undefined;
  }

  // What memory holds of the item at `position` for its thread's record: a header, or what is left of an erased message.
  #at(position: number): Stub | Erased | undefined {
    const x = this.#logged.get(position);
    if (x && "tombstone" in x)
      return x.tombstone.header && erasedOf(x.tombstone.channel, x.tombstone.header);
    const stub = this.#headerAt(position);
    return stub && this.drops(stub) ? erasedOf(stub.h.channel, stub.h) : stub;
  }

  // What memory holds of `record`'s thread, in the order of its positions.
  #memory(record: ThreadRecord): (Stub | Erased)[] {
    return record.positions.flatMap((p) => this.#at(p) ?? []);
  }

  #settle(channel?: Bytes): void {
    this.#records.settle((record) => this.#memory(record), channel);
  }

  // The id read at `position`: the bot's index has each, a light reading that of a message while it holds the header.
  #idAt(position: number): Bytes | undefined {
    const held = this.#ids.get(position);
    if (held !== undefined) return fromHex(held);
    return position < this.kept.ids.length ? this.kept.ids.at(position) : undefined;
  }

  #id(position: number): Bytes {
    return this.#idAt(position) as Bytes;
  }

  // Local copy design 9: a deleted channel takes its records. Of the others of its channel, a thread the deletion takes
  // something of has what is open worked out again, and is asked whole if it is held in part. What it takes is a header
  // memory holds that no deletion before took, a name the record holds open, or a message memory holds no header of but of
  // which the closures know the thread. One whose first item it names is asked too.
  // So is one with a message that passed and is hidden and not dropped: it hangs on a turn known by a stub alone, whose
  // `got` proves the link. One that did not pass is still to fetch, and its own `got` says what is left of it.
  #scrub(d: Deletion): void {
    const records = this.#records.of(d.channel);
    if (d.scope === "channel") {
      const gone = new Set(records.map(recordKey));
      for (const key of gone) {
        this.#whole.delete(key);
        this.#unfiled.delete(key);
        this.#fetches.delete(key);
      }
      for (const [position, w] of this.#waiting)
        if (gone.has(w.key)) this.#waiting.delete(position);
      this.#records.drop(d.channel);
      return;
    }
    const targets = new Set(d.targets.map(refKey));
    const newly = this.deleted.newlyDrops(d.channel, d.name);
    // Erased already: nothing is left to take.
    const heldAt = (p: number) => (this.#logged.has(p) ? undefined : this.#headerAt(p));
    const taken = (p: number) => {
      const stub = heldAt(p);
      return stub !== undefined && newly(stub.h);
    };
    const hidden = this.deleted.newlyHides(d.channel, d.name);
    const unproven = (p: number) => {
      const stub = this.#noted.has(p) ? heldAt(p) : undefined;
      return stub !== undefined && hidden(stub.h) && !this.drops(stub);
    };
    const unheld = this.#unheldOf(d, newly);
    for (const record of records) {
      const closed = this.#records.close(record, targets);
      // Of a thread that left nothing is wanted: what it lacks is judged once it is opened.
      const lacks = !record.left && unheld(record);
      const erased = record.positions.some(taken) || closed || lacks;
      if (erased) this.#records.touch(record, true);
      const partly = this.#partly(record) && (erased || targets.has(record.thread));
      const hung = !record.left && record.positions.some(unproven); // of a thread that left, nothing is wanted
      if (partly || hung) this.#whole.add(recordKey(record));
    }
  }

  // Whether the deletion `d`, whose own new takings `newly` tells, takes of a record's thread a message no header of which is held.
  #unheldOf(d: Deletion, newly: (h: Held) => boolean): (record: ThreadRecord) => boolean {
    const names = new Map<string, Set<string>>();
    for (const [thread, m] of this.deleted.threadsTaken(d.channel, d.name))
      if (newly({ sender: m.device, name: m.name }))
        names.set(thread, (names.get(thread) ?? new Set()).add(refKey(m)));
    return (record) => {
      const lacking = names.get(record.thread);
      if (!lacking || !this.#partly(record)) return false;
      for (const x of this.#memory(record)) {
        const { sender, name } = isStub(x) ? x.h : x;
        lacking.delete(refKey({ device: sender, name }));
      }
      return lacking.size > 0;
    };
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
    const ask = this.#asks.get(f.request);
    const asked = ask?.left.delete(f.position) === true;
    if (asked && ask?.fetches) return this.#gotOfThread(ask.fetches, f);
    const stub = this.#headerAt(f.position);
    if (!asked || !stub) return this.#fault("a got that was not asked for");
    const id = this.#id(f.position);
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
        ? this.#buried(f.position, t)
        : wrong();
    }
    const decoded = f.kind === ITEM.message && decodeMessage(f.signed);
    if (
      !decoded ||
      !bytesEqual(signedId(this.#r.platform, f.signed), id) ||
      !decoded.ok ||
      !sameHeader(decoded.value.header, stub.h)
    )
      return wrong();
    return this.#message(f.signed, f.sig, f.position, stub).map((o) =>
      o.do === "message" ? { ...o, request: f.request } : o,
    );
  }

  // The tombstone a `got` gives for a position the reading holds: what stays of it, judged at the relay's end, which is
  // asked at once (local copy design 9).
  #buried(position: number, t: Tombstone): Out[] {
    this.#logged.set(position, { position, tombstone: t });
    const record = t.header && this.#records.get(t.channel, threadOf(t.header));
    if (record) this.#records.touch(record, true);
    return [...this.#tomb(t, true), ...this.#ask()];
  }

  // A `got` of a thread asked whole: held until every position of it is answered.
  #gotOfThread(asked: [string, Fetch][], f: Extract<Frame, { type: "got" }>): Out[] {
    const [key, fetch] = asked.find(([, { positions }]) => positions.has(f.position)) as [
      string,
      Fetch,
    ];
    if (this.#fetches.get(key) !== fetch) return []; // it was refused or already given, and another may run
    fetch.got.set(f.position, f);
    return fetch.got.size < fetch.positions.size ? [] : this.#takeThread(key, fetch);
  }

  /**
   * A thread's answers, all of them (local copy design 7): taken only if they give the running hash the record had when it was
   * asked, and each message passes what a `got` does. Where a header is held of a position, the message's must be it. Of a
   * thread the copy holds, memory has nothing only of a step, of the `info` of a thread with a record alone, and of what a
   * deletion takes: any other message there was served as a step.
   */
  #takeThread(key: string, fetch: Fetch): Out[] {
    const { platform } = this.#r;
    this.#fetches.delete(key);
    const wrong = () => this.#fault("a thread that is not what was read");
    const record = this.#records.records.get(key);
    const filed = record && !record.left && !this.#unfiled.has(key);
    const messages = new Map<number, { header: MessageHeader; id: Bytes }>();
    let hash: Bytes = ZERO;
    for (const position of fetch.positions) {
      const f = fetch.got.get(position) as Extract<Frame, { type: "got" }>;
      if (f.kind === ITEM.tombstone) {
        const t = f.tombstone;
        if (t.kind !== ITEM.message || !t.header) return wrong();
        hash = chained(platform, hash, position, t.id, saidOf(platform, t));
        continue;
      }
      const d = f.kind === ITEM.message ? decodeMessage(f.signed) : undefined;
      if (!d?.ok) return wrong();
      const { header } = d.value;
      const held = this.#headerAt(position);
      if (held && !sameHeader(header, held.h))
        return this.#fault("a got that is not what the position holds");
      // The model's `fetchThread`: the hash takes no type and no topic, so the mark is checked here.
      if (
        filed &&
        !held &&
        !this.#logged.has(position) &&
        markOf(header) !== "relay" &&
        (record.talk || !isInfo(header)) &&
        !this.drops({ h: header })
      )
        return this.#fault("a message the relay served as a step");
      const id = signedId(platform, f.signed);
      messages.set(position, { header, id });
      hash = chained(platform, hash, position, id, wholeItem(platform, f.kind, f.signed));
    }
    if (!bytesEqual(hash, fetch.hash)) return wrong();
    const out: Out[] = [];
    for (const position of fetch.positions) {
      const f = fetch.got.get(position) as Extract<Frame, { type: "got" }>;
      if (f.kind === ITEM.tombstone) {
        out.push(...this.#buried(position, f.tombstone));
        continue;
      }
      const { header, id } = messages.get(position) as { header: MessageHeader; id: Bytes };
      let stub = this.#stubs.get(position);
      if (!stub) {
        stub = this.#placedAt(position, header);
        this.#stubs.set(position, stub);
        this.#unkept.delete(position);
        this.#ids.set(position, toHex(id));
      }
      for (const o of this.#message(f.signed, f.sig, position, stub))
        out.push(o.do === "message" ? { ...o, request: f.request } : o);
    }
    this.#whole.delete(key);
    this.#unfiled.delete(key);
    if (record) this.#records.touch(record, true);
    out.push(...this.#release(key));
    return out;
  }

  /** The answer to a `get`: a position left unanswered under result 0 is a fault; any other result ends the request, asked again by no one here. */
  #answered(request: number, code: number): Out[] {
    const ask = this.#asks.get(request);
    this.#asks.delete(request);
    if (code !== 0)
      return (ask?.fetches ?? []).flatMap(([key, fetch]) => {
        // An old lot's refusal says nothing of a fetch of the same thread that was started since.
        if (this.#fetches.get(key) !== fetch) return [];
        this.#fetches.delete(key);
        // A thread still to be asked whole keeps them waiting: the next rest lists it again.
        return this.#whole.has(key) ? [] : this.#release(key);
      });
    return ask !== undefined && ask.left.size > 0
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
    this.#tombsRead += 1;
    // A `got` is a light reading's, which closes no turn: it is told of none.
    return h && !got ? [{ do: "tombstone", header: h }] : [];
  }

  /** The fault of the first tombstone no deletion covers: a relay cannot make a device lose a message it holds without a signed reason. Its header decides nothing else. */
  #judge(): string | undefined {
    const covered = (t: Tombstone) =>
      this.deleted.deleted(t.channel) ||
      (t.header !== undefined &&
        this.deleted.covers(
          t.channel,
          t.header,
          undefined,
          true, // a deletion held and not read is no signed reason from the sequence
        ));
    for (const [id, t] of this.#tombs) {
      if (covered(t)) this.#tombs.delete(id);
      else if (!this.#waits(t)) return "a tombstone no deletion covers";
    }
    return undefined;
  }

  // Whether `t` is of a thread held in part, which cannot say yet: it is judged once the thread is whole (local copy design 9).
  #waits(t: Tombstone): boolean {
    const record = t.header && this.#records.get(t.channel, threadOf(t.header));
    if (!record || !this.#partly(record)) return false;
    this.#whole.add(recordKey(record));
    return true;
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
    this.#scrub(deletion);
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
    if (!this.#claim(h, position)) return [];
    this.#note(h, position);
    // A light reading keeps a whole message's header as a stub's, so that a page asks it again once it is dropped.
    if (!stub && this.#light) this.#stubs.set(position, this.#placed(position, h));
    if (this.hides({ h })) return []; // never shown, never run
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

  // Condition 4 by position: the first message that passed with the triple holds it, in the order they pass; a covered one
  // too. Whether the one at `position` does.
  #claim(h: MessageHeader, position: number): boolean {
    const first = this.#claims.get(slotKey(h)) ?? position;
    this.#claims.set(slotKey(h), first);
    return first === position;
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
