/**
 * The device's reading of the relay's sequence (relay continuity design 4, security design 5.10),
 * written once for the bot and the app. Pure: the caller hands in each frame of a read or a follow
 * and gets back what to do, and keeps `kept` in its store. It never sends, and builds nothing.
 */

import type { Place } from "./bot-reader.ts";
import { bytesEqual } from "./bytes.ts";
import { Deleted, type Fed } from "./deleted.ts";
import {
  checkDeletion,
  type Deletion,
  type DeletionWorld,
  decodeDeletion,
  ownDevices,
  type Tombstone,
} from "./deletion.ts";
import { checkDeviceEntry, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey, slotKey } from "./device-reader.ts";
import {
  checkEpochEntry,
  checkHistorySeal,
  decodeEpochEntry,
  encodeHistorySeal,
  type HistorySeal,
  type LoggedEpoch,
  openEpochSeal,
  openHistorySeal,
} from "./epochs.ts";
import { type Frame, GET_MAX } from "./frames.ts";
import { relayKeyId, signedId } from "./ids.ts";
import { checkMemberEntry, decodeMemberEntry, type LoggedMember } from "./member-log.ts";
import {
  decodeHeader,
  decodeMessage,
  encodeHeader,
  type Message,
  type MessageHeader,
  messageChecker,
} from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { chainLink, checkHead, type RelayHead } from "./proofs.ts";
import { fail, ok, type Result } from "./result.ts";

/**
 * What a device keeps of the relay between runs: the id read at each position, the last head the relay
 * signed, whether it must be recreated, and the names covered outside the sequence (deletion design 3.2).
 */
export interface Kept {
  ids: Bytes[];
  head: { head: RelayHead; sig: Bytes } | undefined;
  putBack: boolean;
  fed?: Fed[];
}

/** A recovery key the reading opens epochs with: its id and the name its receiving key is held under (security design 5.3). */
export interface Identity {
  id: Bytes;
  receiving: string;
}

/**
 * Who reads: the person it was paired for, its own id, the name of its receiving key, and the relay's pinned key; `recoveries` are the second identities, tried after the device's own.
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

export type State = "reading" | "rest" | "giving-back" | "refused" | "put-back" | "fault";

/** What the caller does next. `read` and `give-back` are for it to send; the rest it acts on. */
export type Out =
  | { do: "read"; from: number; light?: true }
  | { do: "incarnation"; incarnation: Bytes; first: boolean; changed: boolean }
  /** `request`: the `get` a light reading took the message from, absent for one read in a pass (message search design 3.2: the caller routes by it). */
  | { do: "message"; message: Message; place: Place; position: number; request?: number }
  | { do: "deletion"; channel: Bytes; deletion: Deletion; position: number }
  | { do: "rest"; first: boolean }
  /** The bots of the person the relay says are connected, as it says it (bot lights design 3.4): an app's alone, a bot's link never reaches it. */
  | { do: "present"; bots: Bytes[] }
  /** The version the relay reported (relay version design 6): an app's alone, taken only on a connection that asked for it. */
  | { do: "about"; version: string }
  | { do: "give-back"; head: RelayHead; sig: Bytes }
  | { do: "refused"; reason: 1 | 2 | 3 | 5 }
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
}

/**
 * A message read as a stub, or whole by a light reading: its place, its header (decoded, and as the relay sent it), and the
 * channel's epochs and the device log as far as they were read at its position, which its `got` is placed by.
 */
export interface Stub {
  position: number;
  h: MessageHeader;
  header: Bytes;
  epochs: number;
  length: number;
}

const ZERO = new Uint8Array(32);

/**
 * Design 3.4, the model's `open()`: the epoch's device heads are the logs' length now, and no entry
 * that changes the member set came after its member head.
 */
export function openAt(
  epoch: LoggedEpoch | undefined,
  members: readonly LoggedMember[],
  logLength: number,
): boolean {
  return epoch
    ? epoch.entry.deviceHeads.every((h) => h.length === logLength) &&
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
  #chains: Bytes[] = [];
  #log: LoggedEntry[] = [];
  #channels = new Map<string, Channel>();
  #space: string | undefined; // the key of the first placed channel of the space class
  // `id`: the seal's own, never its signature (crypto.md 4); `ok`: its maker and signature checked against the log (crypto.md 9)
  #seals: { seal: HistorySeal; sig: Bytes; id: Bytes; ok: boolean }[] = [];
  // Condition 4 by position (design 4.3 point 2): each triple's first position, from the stubs and from the whole messages that pass 5.6
  #claims = new Map<string, number>();
  #stubs = new Map<number, Stub>(); // every message read as a stub: what a `got` is checked and placed against
  #heads = new Map<string, Stub[]>(); // the same by channel, in position order: what the start set and the pages are chosen from
  #asks = new Map<number, Set<number>>(); // per `get` in flight, the positions asked and not yet answered
  #held = new Map<string, { channel: Bytes; deletion: boolean }>(); // every message and deletion read, for a deletion's check
  #tombs = new Map<string, Tombstone>(); // read and not judged: a deletion that covers one may come after it
  #recoveries: Identity[];
  #light: boolean;

  /**
   * `stored` is what the caller's store holds: the incarnation last read under (a full pass is still owed
   * after a restart, so `rest.first` stays true) and a fault, which ends the reading at once.
   */
  constructor(
    reader: Who,
    kept: Kept = { ids: [], head: undefined, putBack: false },
    stored: { incarnation?: Bytes; fault?: boolean } = {},
  ) {
    this.#r = reader;
    this.#recoveries = [...(reader.recoveries ?? [])];
    this.#light = reader.light === true;
    this.#incarnation = stored.incarnation;
    this.kept = kept;
    kept.fed ??= [];
    this.deleted = new Deleted(reader.platform, kept.fed);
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
      .filter(
        ([key, c]) => c.members[0] && !c.deleted && (!c.members[0].space || key === this.#space),
      )
      .map(([, c]) => (c.members[0] as LoggedMember).id);
  }

  /** The person's space: the first placed channel of the space class, or `undefined` while none is read (design 2.3). */
  space(): Bytes | undefined {
    return this.#space === undefined ? undefined : this.#channels.get(this.#space)?.members[0]?.id;
  }

  /** The folded channel, or `undefined` while no entry of it is read. */
  channel(id: Bytes): ChannelView | undefined {
    const c = this.#channels.get(idKey(id));
    const last = c?.epochs.at(-1);
    if (!c || c.deleted) return undefined;
    return {
      members: c.members,
      epochs: c.epochs,
      key: last && c.keys.get(idKey(last.id)),
      open: openAt(last, c.members, this.#log.length),
      space: c.members[0]?.space === true,
    };
  }

  /** Holds one more recovery key as a second identity, and opens at once the epochs it opens. */
  hold(identity: Identity): void {
    this.#recoveries.push(identity);
    this.#unlock();
  }

  /** Every epoch read: whether this device holds its key, and the recipients of its entry's seals and of the history seals read. */
  epochStates(): { channel: Bytes; epoch: Bytes; open: boolean; sealedTo: Bytes[] }[] {
    return [...this.#channels.values()].flatMap((c) =>
      c.epochs.map((e) => ({
        channel: e.entry.channel,
        epoch: e.id,
        open: c.keys.has(idKey(e.id)),
        sealedTo: [
          ...e.entry.seals.map((x) => x.recipient),
          ...this.#seals
            .filter((h) => h.ok && bytesEqual(h.seal.epoch, e.id))
            .map((h) => h.seal.recipient),
        ],
      })),
    );
  }

  /** The history seals read, whatever their recipient: the relay serves every active device all of them. */
  get seals(): readonly HistorySeal[] {
    return this.#seals.filter((s) => s.ok).map((s) => s.seal);
  }

  /** Every message of `channel` a light reading holds the header of (a stub, or a whole message that passed 5.6), in position order: the start set and the pages are chosen from it (design 4.3 point 4, 5.2). */
  headers(channel: Bytes): readonly Stub[] {
    return this.#heads.get(idKey(channel)) ?? [];
  }

  /** The key of `epoch` in `channel`, when this device holds it: a message opens with its own epoch's key. */
  key(channel: Bytes, epoch: Bytes): Bytes | undefined {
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
    // Like an item, what answers a read is taken once the relay has answered the proof: a `head` (and `seals`, `position`) before `served` is dropped with no output, its signature unchecked, and a relay at fault is faulted on its first head after `served`.
    if (!this.#served && ["position", "seals", "head", "present", "about-is"].includes(f.type))
      return [];
    switch (f.type) {
      case "served":
        return this.#serve(f.incarnation);
      case "refused":
        return this.#refused(f.reason);
      case "position":
        this.#seals = []; // a read's seals are the relay's list as it stands
        this.#asked = false;
        this.#inRead = true;
        return [];
      case "seals":
        for (const s of f.items) {
          const id = signedId(this.#r.platform, encodeHistorySeal(s.seal));
          if (!this.#seals.some((h) => bytesEqual(h.id, id)))
            this.#seals.push({ ...s, id, ok: false });
        }
        this.#unlock();
        return [];
      case "item":
        // A tombstone counts in the running hash by its stored id (deletion design 4).
        if (f.kind === 5)
          return this.#item(f.position, f.tombstone.id, () => this.#tomb(f.tombstone));
        return this.#item(f.position, signedId(this.#r.platform, f.signed), () =>
          this.#fold(f.kind, f.signed, f.sig, f.position),
        );
      case "stub":
        // Past the first rest a stub answers no read of this reading (a `read-light` probe crossed the head): a whole read from the cursor brings the message.
        if (this.#light && !this.#first && f.position >= this.#cursor)
          return this.#served ? this.#ask() : [];
        return this.#item(f.position, f.id, () => this.#stub(f.position, f.header));
      case "got":
        return this.#got(f);
      case "result":
        return this.#answered(f.request, f.code);
      case "head":
        return this.#head(f.n, f.chain, f.sig);
      case "present":
        return [{ do: "present", bots: f.bots }];
      case "about-is":
        return [{ do: "about", version: f.version }];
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
    this.#chains = [];
    this.#log = [];
    this.#channels = new Map();
    this.#space = undefined;
    this.#claims.clear();
    this.#stubs.clear();
    this.#heads.clear();
    this.#held.clear();
    this.#tombs.clear();
    this.deleted.reset();
  }

  #refused(reason: 1 | 2 | 3 | 5 | 6): Out[] {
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
    return [{ do: "give-back", head: held.head, sig: held.sig }];
  }

  #putBack(): Out[] {
    this.#state = "put-back";
    this.kept.putBack = true;
    return [{ do: "put-back" }];
  }

  #fault(why: string): Out[] {
    this.#state = "fault";
    return [{ do: "fault", why }];
  }

  #item(position: number, id: Bytes, fold: () => Out[]): Out[] {
    if (!this.#served) return [];
    if (position > this.#cursor) return this.#ask(); // a gap: items are never skipped
    const had = this.kept.ids[position];
    if (had && !bytesEqual(had, id)) return this.#giveBack("read"); // 5.11: not what it read here
    if (position < this.#cursor) return [];
    this.#state = "reading";
    const out = fold();
    if (this.#state !== "reading") return out;
    this.kept.ids[position] = id;
    const previous = this.#chains[position - 1] ?? ZERO;
    this.#chains[position] = chainLink(this.#r.platform, previous, id);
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

  #head(n: number, chain: Bytes, sig: Bytes): Out[] {
    const { platform, relay } = this.#r;
    const head = { relay: relayKeyId(platform, relay), n, chain };
    if (!checkHead(platform, relay, head, sig)) return this.#fault("a head the relay did not sign");
    const answer = this.#inRead;
    this.#inRead = false;
    if (!this.#served) return [];
    // A push older than what is held never lowers it; a read that ends before the cursor is a relay behind.
    if (n < this.#cursor) return answer ? this.#giveBack("read") : [];
    if (n > this.#cursor) return this.#ask();
    if (this.kept.ids.length > n) return this.#giveBack("read"); // the relay ends before what was read
    if (n > 0 && !bytesEqual(this.#chains[n - 1] as Bytes, chain))
      return this.#fault("a head that is not the running hash of the items given");
    const uncovered = this.#judge();
    if (uncovered) return this.#fault(uncovered);
    if (!this.kept.head || n >= this.kept.head.head.n) this.kept.head = { head, sig };
    this.#state = "rest";
    this.#verifySeals(true);
    const first = this.#first;
    this.#first = false;
    return [{ do: "rest", first }];
  }

  #fold(kind: number, signed: Bytes, sig: Bytes, position: number): Out[] {
    const { platform, person } = this.#r;
    const bad = (what: string) => this.#fault(`${what} refused`);
    if (kind === 1) {
      const v = checkDeviceEntry(platform, this.#log, signed, sig);
      if (!v.ok) return bad("a device entry");
      if (this.#log.length === 0 && !bytesEqual(v.value.id, person))
        return this.#fault("not the person I was given");
      this.#log.push(v.value);
      this.#unlock();
    } else if (kind === 2) {
      const d = decodeMemberEntry(signed);
      if (!d.ok) return bad("a member entry");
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
    } else if (kind === 3) {
      const d = decodeEpochEntry(signed);
      const c = d.ok && this.#channels.get(idKey(d.value.channel));
      if (!c) return bad("an epoch entry");
      const v = checkEpochEntry(platform, c.epochs, c.members, [this.#log], signed, sig);
      if (!v.ok) return bad("an epoch entry");
      c.epochs.push(v.value);
      c.check = undefined;
      this.#unlock();
    } else if (kind === 6) return this.#deletion(signed, sig, position);
    else return this.#message(signed, sig, position);
    return [];
  }

  #world(c: Channel): DeletionWorld {
    return {
      devices: this.#log,
      members: c.members,
      held: (device, name) => this.#held.get(refKey({ device, name })),
    };
  }

  /** What `buildDeletion` checks a deletion of `channel` against, as this reading stands; `undefined` while no entry of the channel is read. */
  deletionWorld(channel: Bytes): DeletionWorld | undefined {
    const c = this.#channels.get(idKey(channel));
    return c && !c.deleted ? this.#world(c) : undefined;
  }

  /**
   * A message read as a stub: its header, as the relay gave it, notes what a deletion's closure reads and the first position of
   * its triple, and the epochs and the log read at its position are kept for its `got`. It is no message until its `got` passes the checks (design 4.3 point 1).
   */
  #stub(position: number, header: Bytes): Out[] {
    const decoded = decodeHeader(header);
    if (!this.#light || !decoded.ok)
      return this.#fault("a stub nobody asked for or one that does not read");
    const h = decoded.value;
    this.#keep(position, h, header);
    if (!this.#claims.has(slotKey(h))) this.#claims.set(slotKey(h), position);
    this.#note(h);
    return [];
  }

  /** What a `got` of `position` is checked and placed against, and what the pages are chosen from. */
  #keep(position: number, h: MessageHeader, header: Bytes): void {
    const stub: Stub = {
      position,
      h,
      header,
      epochs: this.#channels.get(idKey(h.channel))?.epochs.length ?? 0,
      length: this.#log.length,
    };
    this.#stubs.set(position, stub);
    const heads = this.#heads.get(idKey(h.channel));
    if (heads) heads.push(stub);
    else this.#heads.set(idKey(h.channel), [stub]);
  }

  /** What a message's header says to the deletions' closures, and where it is held for a deletion's check. */
  #note(h: MessageHeader): void {
    this.#held.set(refKey({ device: h.sender, name: h.name }), {
      channel: h.channel,
      deletion: false,
    });
    const held = { sender: h.sender, name: h.name, re: h.re };
    this.deleted.note(h.channel, held, bytesEqual(h.sender, this.#r.self), h.thread);
  }

  /**
   * A `got`: taken for a position asked and not yet answered while served; its id must be the one held at the position and its
   * channel, for a message its whole header, the stub's. Anything else is a fault (security design 4: the relay gave what its own head does not hold).
   */
  #got(f: Extract<Frame, { type: "got" }>): Out[] {
    if (!this.#served) return [];
    const stub = this.#stubs.get(f.position);
    const id = this.kept.ids[f.position];
    if (!this.#asks.get(f.request)?.delete(f.position) || !stub || !id)
      return this.#fault("a got that was not asked for");
    const wrong = () => this.#fault("a got that is not what the position holds");
    if (f.kind === 5)
      return f.tombstone.kind === 4 &&
        bytesEqual(f.tombstone.id, id) &&
        bytesEqual(f.tombstone.channel, stub.h.channel)
        ? this.#tomb(f.tombstone, true)
        : wrong();
    const decoded = f.kind === 4 && decodeMessage(f.signed);
    if (
      !decoded ||
      !bytesEqual(signedId(this.#r.platform, f.signed), id) ||
      !decoded.ok ||
      !bytesEqual(encodeHeader(decoded.value.header), stub.header)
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

  /** A tombstone: its header judges tombstones and decides nothing a device hides, and it is not in `#held`, since its channel is the relay's word; it is judged at the relay's end (design 3.6 point 2). One a `got` brings skips the check of order: a channel deleted while the `get` waited gives an honest one. */
  #tomb(t: Tombstone, got = false): Out[] {
    // An honest relay places only member entries after a channel's deletion: a tombstone of the channel here hides an entry (design 3.6).
    if (!got && this.deleted.deleted(t.channel))
      return this.#fault("a tombstone placed after its channel's deletion");
    const h = t.header;
    if (h) this.deleted.noteTombstone(t.channel, h);
    this.#tombs.set(idKey(t.id), t);
    return [];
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
   * epochs, keys and seals here.
   */
  #deletion(signed: Bytes, sig: Bytes, position: number): Out[] {
    const { platform } = this.#r;
    const decoded = decodeDeletion(signed);
    if (!decoded.ok) return []; // the relay refuses what does not decode
    const c = this.#channels.get(idKey(decoded.value.channel));
    // A channel not read has no member log: the check still verifies the signer and the signature first.
    const world: DeletionWorld = c
      ? this.#world(c)
      : { devices: this.#log, members: [], held: () => undefined };
    const verdict = checkDeletion(platform, world, signed, sig);
    if (!verdict.ok)
      return !c && verdict.rule === "channel"
        ? this.#fault("a deletion of a channel it does not know")
        : [];
    if (!c || c.deleted) return []; // the relay refuses a deletion in a channel already deleted
    const { deletion } = verdict.value;
    this.#held.set(refKey({ device: deletion.signer, name: deletion.name }), {
      channel: deletion.channel,
      deletion: true,
    });
    this.deleted.add(deletion.channel, deletion, ownDevices(platform, this.#log));
    if (deletion.scope === "channel") {
      Object.assign(c, { deleted: true, epochs: [], check: undefined });
      c.keys.clear();
      this.#seals = this.#seals.filter((h) => !bytesEqual(h.seal.channel, deletion.channel));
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
    const v = c.check(signed, sig);
    const last = stub ? c.epochs[stub.epochs - 1] : c.epochs.at(-1);
    if (!v.ok || !last) return [];
    const h = v.value.message.header;
    // An epoch entered after the stub's position is none a whole read holds there.
    if (stub && c.epochs.findIndex((e) => bytesEqual(e.id, h.epoch)) >= stub.epochs) return [];
    // Condition 4 by position: only the first position of the triple passes, whatever order the pages come in.
    const first = this.#claims.get(slotKey(h)) ?? position;
    this.#claims.set(slotKey(h), first);
    if (first !== position) return [];
    const held = { sender: h.sender, name: h.name, re: h.re };
    if (!stub) {
      this.#note(h);
      // A light reading keeps a whole message's header as a stub's, so that a page asks it again once it is dropped.
      if (this.#light) this.#keep(position, h, encodeHeader(h));
    }
    if (this.deleted.covers(h.channel, held, h.thread)) return []; // never shown, never run
    const place: Place = {
      epoch: last.id,
      member: last.entry.seals.some((s) => bytesEqual(s.recipient, this.#r.self)),
      key: c.keys.get(idKey(last.id)),
      log: this.#log,
      length: stub ? stub.length : this.#log.length,
    };
    return [{ do: "message", message: v.value.message, place, position }];
  }

  /**
   * A served seal counts once its maker is a device of the log read so far and its signature holds. One
   * whose maker is not yet read waits for the log to grow; a bad signature or form is dropped, as the
   * relay serves it and this reading refuses it without a fault. At rest the log read is all there is,
   * so a seal whose maker is still unknown (another person's device: the relay serves every kept seal
   * to every active device) is dropped too.
   */
  #verifySeals(atRest = false): void {
    const { platform } = this.#r;
    if (this.#seals.every((h) => h.ok)) return; // the fold is the cost: only for a seal not yet checked
    const named = namedDevices(platform, this.#log);
    this.#seals = this.#seals.filter((h) => {
      if (h.ok) return true;
      const v = checkHistorySeal(platform, this.#log, encodeHistorySeal(h.seal), h.sig, named);
      h.ok = v.ok;
      return v.ok || (v.rule === "device" && !atRest);
    });
  }

  /** The key of each epoch this device holds: a seal to it, or to a recovery key it holds (5.3), in the entry or made by another device. */
  #unlock(): void {
    const { platform, self, receiving } = this.#r;
    this.#verifySeals();
    const holders: Identity[] = [{ id: self, receiving }, ...this.#recoveries];
    // A seal that fails its commitment leaves the epoch to the next identity, and the app names it when none opens (5.3).
    const open = (e: LoggedEpoch, who: Identity): Result<Bytes> => {
      let key = openEpochSeal(platform, who.receiving, e, who.id);
      for (const h of this.#seals) {
        if (key.ok) break;
        if (!h.ok || !bytesEqual(h.seal.recipient, who.id) || !bytesEqual(h.seal.epoch, e.id))
          continue;
        key = openHistorySeal(
          platform,
          who.receiving,
          this.#log,
          encodeHistorySeal(h.seal),
          h.sig,
          e,
        );
      }
      return key;
    };
    for (const c of this.#channels.values())
      for (const e of c.epochs) {
        if (c.keys.has(idKey(e.id))) continue;
        const key = holders.reduce<Result<Bytes>>(
          (k, who) => (k.ok ? k : open(e, who)),
          fail("open-failed"),
        );
        if (key.ok) c.keys.set(idKey(e.id), key.value);
      }
  }
}
