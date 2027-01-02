/**
 * A deletion and the tombstone an erased item leaves (deletion design 3.1 to 3.5, 4): the bytes,
 * the check of who may delete what (3.4), and the closure of what a deletion covers (3.2). All of
 * it is pure over the logs and the headers the caller holds; the erasing is the relay's.
 */

import {
  bytesEqual,
  decode,
  isSignature,
  noBytes,
  type Reader,
  readRef,
  refuse,
  Writer,
  writeRef,
} from "./bytes.ts";
import type { SignedEntry } from "./device-builders.ts";
import { activeDevices, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { signedId } from "./ids.ts";
import { ITEM } from "./kinds.ts";
import { isAdmin, type LoggedMember } from "./member-log.ts";
import type { Reference } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { grown, NAME_SIZE } from "./records.ts";
import { fail, ok, type Result } from "./result.ts";

/** A deletion (design 3.1): `messages` names its targets by sender and name, `channel` names none. */
export interface Deletion {
  channel: Bytes;
  signerPerson: Bytes;
  signer: Bytes;
  name: Bytes;
  scope: "messages" | "channel";
  targets: Reference[];
}

const SCOPES = ["messages", "channel"] as const; // scope bytes 1 and 2
/** A target's whole 48 bytes key the set: PD 4's first-field key would refuse two messages of one device. */
const targetId = (t: Reference): Bytes => writeRef(new Writer(), t).bytes();

/** The signed bytes of a deletion, label first, signature excluded; a scope and targets that disagree, or a value outside its field, throw. */
export function encodeDeletion(d: Deletion): Bytes {
  const scope = SCOPES.indexOf(d.scope) + 1;
  if (scope < 1 || (d.scope === "channel") !== (d.targets.length === 0))
    throw new RangeError("a channel's deletion has no target, a messages' one has some");
  return new Writer()
    .label("deletion")
    .b32(d.channel)
    .b32(d.signerPerson)
    .b32(d.signer)
    .b16(d.name)
    .u8(scope)
    .set(d.targets, targetId, writeRef)
    .bytes();
}

/** Reads a deletion; a scope outside 1 and 2, a channel's with targets, a messages' with none, and targets out of order refuse. */
export const decodeDeletion = (bytes: Bytes): Result<Deletion> =>
  decode(bytes, (r) => {
    r.label("deletion");
    const [channel, signerPerson, signer, name] = [r.b32(), r.b32(), r.b32(), r.b16()];
    const scope = SCOPES[r.u8() - 1];
    const targets = r.set(readRef, targetId);
    if (scope === undefined || (scope === "channel") !== (targets.length === 0)) refuse();
    return { channel, signerPerson, signer, name, scope, targets };
  });

/**
 * What is left of an erased item (design 3.5): its id, which the running hash keeps, its kind and
 * channel, and for a message its sender, name, `re` and thread. Only an epoch entry (3) or a message (4)
 * is erased: a member log stays, and a deletion is never erased.
 */
export interface Tombstone {
  id: Bytes;
  kind: number;
  channel: Bytes;
  header?:
    | { sender: Bytes; name: Bytes; re?: Reference | undefined; thread?: Reference | undefined }
    | undefined;
}

const ERASED: readonly number[] = [ITEM.epoch, ITEM.message];

/** A message's kept header, its sender, name, `re` and thread, as a tombstone holds it and `headerDigest` hashes it. */
export const writeKeptHeader = (w: Writer, h: NonNullable<Tombstone["header"]>): Writer =>
  w.b32(h.sender).b16(h.name).opt(h.re, writeRef).opt(h.thread, writeRef);

/** Appends a tombstone; a kind outside 3 and 4, or a header that is not exactly a message's, throws. */
export function writeTombstone(w: Writer, t: Tombstone): Writer {
  if (!ERASED.includes(t.kind) || (t.kind === ITEM.message) !== (t.header !== undefined))
    throw new RangeError("a tombstone is an epoch entry's, or a message's with its header");
  return w.b32(t.id).u8(t.kind).b32(t.channel).opt(t.header, writeKeptHeader);
}

/** Reads a tombstone; a kind outside 3 and 4, and a header on an epoch entry or none on a message, refuse. */
export function readTombstone(r: Reader): Tombstone {
  const [id, kind, channel] = [r.b32(), r.u8(), r.b32()];
  if (!ERASED.includes(kind)) refuse();
  const header = r.opt((x) => ({
    sender: x.b32(),
    name: x.b16(),
    re: x.opt(readRef),
    thread: x.opt(readRef),
  }));
  if ((kind === ITEM.message) !== (header !== undefined)) refuse();
  return { id, kind, channel, header };
}

/** The tombstone's bytes alone: its id, kind, channel and, for a message, its header. */
export const encodeTombstone = (t: Tombstone): Bytes => writeTombstone(new Writer(), t).bytes();
/** Reads exactly one tombstone from the bytes; what `readTombstone` refuses, or a byte left over, refuses. */
export const decodeTombstone = (bytes: Bytes): Result<Tombstone> => decode(bytes, readTombstone);

/** The devices a person's log ever named, removed and bot ones included: the ones whose messages a person deletes today (design 3.4). */
export function ownDevices(
  platform: Platform,
  devices: readonly LoggedEntry[],
): (id: Bytes) => boolean {
  const named = namedDevices(platform, devices);
  return (id) => named.has(idKey(id));
}

/**
 * What the check reads, as it stands at the deletion's place in the relay's sequence: the log of the
 * person the deletion names (entry 0 is its id), the channel's member log (entry 0 is its id), and
 * what the sequence holds under a sender and a name, if anything.
 */
export interface DeletionWorld {
  devices: readonly LoggedEntry[];
  members: readonly LoggedMember[];
  /** Whether the deletion's channel holds a deletion under this sender and name: what another channel holds is not asked (#641). */
  deletion: (device: Bytes, name: Bytes) => boolean;
}

/** Why a deletion may not be placed: `decode` is the structure, the rest are design 3.4's rules, in this order. */
export type DeletionRule =
  "decode" | "device" | "signature" | "channel" | "space" | "authority" | "target";
export type DeletionVerdict =
  { ok: true; value: { deletion: Deletion; id: Bytes } } | { ok: false; rule: DeletionRule };

/**
 * Whether a deletion may be placed (design 3.4): the structure, the signer (an active device of
 * the person it names), the signature, then the rules. A deletion of messages names only devices
 * the person's log ever named; one of a channel is an admin's. A deletion in a space, or naming a
 * deletion of its channel, is refused; a message the sequence does not hold, or holds as a
 * tombstone, is no refusal (case 17), and neither is one of another channel under the same name: a
 * deletion is judged inside its channel (#641). The admin branch of the collaboration step joins
 * the `messages` test as a second way to pass, with no change of shape.
 */
export function checkDeletion(
  platform: Platform,
  world: DeletionWorld,
  signed: Bytes,
  signature: Bytes,
): DeletionVerdict {
  const decoded = decodeDeletion(signed);
  const refused = (rule: DeletionRule): DeletionVerdict => ({ ok: false, rule });
  if (!decoded.ok) return refused("decode");
  const d = decoded.value;
  const first = world.devices[0];
  const signer =
    first && bytesEqual(d.signerPerson, first.id)
      ? activeDevices(platform, world.devices).get(idKey(d.signer))
      : undefined;
  if (!signer) return refused("device");
  if (!isSignature(signature) || !platform.verify(signer.signing, signed, signature))
    return refused("signature");
  const entry0 = world.members[0];
  if (!entry0 || !bytesEqual(entry0.id, d.channel)) return refused("channel");
  if (entry0.space) return refused("space");
  const own = ownDevices(platform, world.devices);
  const allowed =
    d.scope === "channel"
      ? isAdmin(world.members, d.signerPerson)
      : d.targets.every((t) => own(t.device));
  if (!allowed) return refused("authority");
  if (d.targets.some((t) => world.deletion(t.device, t.name))) return refused("target");
  return { ok: true, value: { deletion: d, id: signedId(platform, signed) } };
}

/**
 * A deletion signed once with the platform key `signName` and checked against `world` before it is
 * returned, so a builder never returns one the relay would refuse. The caller keeps the bytes and
 * sends them as they are (design 3.1).
 */
export function buildDeletion(
  platform: Platform,
  signName: string,
  world: DeletionWorld,
  deletion: Deletion,
): Result<SignedEntry> {
  let signed: Bytes;
  try {
    signed = encodeDeletion(deletion);
  } catch {
    // A value outside its field: a refusal the caller handles, never a throw out of a JSContext (a future iPhone shell).
    return fail("bad-input");
  }
  const sig = platform.sign(signName, signed);
  if (!sig.ok) return sig;
  if (!checkDeletion(platform, world, signed, sig.value).ok) return fail("bad-input");
  return ok({ signed, sig: sig.value, id: signedId(platform, signed) });
}

/** What the closure reads of a message: its header's sender, name, `re` and the thread root it names, all of which a tombstone keeps too. */
export interface Held {
  sender: Bytes;
  name: Bytes;
  re?: Reference | undefined;
  thread?: Reference | undefined;
}

/** The keys a row is asked by, made once: the row's own, its thread's and its `re`'s, and the thread the row is of. */
interface RowKeys {
  at: string;
  thread: string | undefined;
  re: string | undefined;
  of: string;
}

const keysOfRow = new WeakMap<Held, RowKeys>();

/** The message whose thread `h` is of (messages design 8): its `thread`, else its `re`, else itself. */
const threadRef = (h: Held): Reference => h.thread ?? h.re ?? { device: h.sender, name: h.name };

/** The thread `h` is of, as a `refKey`: nothing is kept of `h`, which may be a header held for long. */
export const threadOf = (h: Held): string => keysOfRow.get(h)?.of ?? refKey(threadRef(h));

/** A row's keys, from the first time it is asked: a row is asked of every deletion of its channel, by `note`, `covers` and the sweep. */
function rowKeys(h: Held): RowKeys {
  let keys = keysOfRow.get(h);
  if (!keys) {
    const at = refKey({ device: h.sender, name: h.name });
    const [thread, re] = [h.thread && refKey(h.thread), h.re && refKey(h.re)];
    keys = { at, thread, re, of: refKey(threadRef(h)) };
    keysOfRow.set(h, keys);
  }
  return keys;
}

/** Whether two rows hold the same `re` and thread. */
const saysAs = (x: Held, y: Held): boolean => {
  const same = (m?: Reference, n?: Reference) => (m && refKey(m)) === (n && refKey(n));
  return same(x.re, y.re) && same(x.thread, y.thread);
};

// The names of a row, one after the other: its own, its `re`'s and its thread's.
const NAMES = 3 * NAME_SIZE;
// The numbers of a row: three devices, each one more than its place among the index's devices (0 for none); the next row that names the
// same `re` and thread, and the next whose own name starts the same; 1 for a header the relay wrote.
const [SENDER, RE, THREAD, NEXT_RE, NEXT_THREAD, NEXT_NAME, RELAYED] = [0, 1, 2, 3, 4, 5, 6];
const NUMBERS = 7;

/** A row the index found, as a walk asks of it. */
interface Found {
  /** Its key, as `refKey` makes it. */
  at: string;
  /** A stub's header or a tombstone's, the relay's word; else a message read signed. */
  relayed: boolean;
  sender: Bytes;
  /** Whether it names the message by its thread or by its `re`. */
  edge: "thread" | "re";
  /** The key of the thread the row is of: its `thread`, else its `re`, else its own. */
  of: () => string;
  /** The message, made when the row joins a closure. */
  ref: () => Reference;
}

/**
 * Who names whom among the rows of a channel (deletion design 3.2), and the thread each name is of (messages design 8),
 * kept as rows are noted. A closure built over it walks from its targets and reads only what names a covered message,
 * where asking every row until nothing grows costs rows times deletions.
 *
 * A device notes every message it reads and most channels have no deletion, so a row is 76 bytes of two buffers and no object of
 * its own. The rows that name one message are a ring in the order they came: a map holds the last, whose next is the first; so
 * are the rows whose own name starts with the same bytes.
 */
export class ClosureIndex {
  #rows = 0;
  #names = noBytes();
  #numbers = new Uint32Array(0);
  #devices: Bytes[] = [];
  #places = new Map<string, number>(); // by `idKey` of a device: one more than its place in `#devices`
  #byRe = new Map<string, number>();
  #byThread = new Map<string, number>();
  #byName = new Map<number, number>(); // by `startOf` a row's own name

  /** An index of rows read signed. */
  static of(rows: readonly Held[]): ClosureIndex {
    const index = new ClosureIndex();
    for (const h of rows) index.add(h);
    return index;
  }

  /** A row read signed (whole, or a `got` that passed its checks), or `relayed`, a stub's header or a tombstone's: its number, for `held`. */
  add(h: Held, relayed = false): number {
    const { re, thread } = h;
    const row = this.#rows++;
    this.#names = grown(this.#names, this.#rows * NAMES);
    this.#numbers = grown(this.#numbers, this.#rows * NUMBERS);
    this.#names.set(h.name, row * NAMES);
    this.#numbers[row * NUMBERS + SENDER] = this.#device(h.sender);
    this.#numbers[row * NUMBERS + RELAYED] = relayed ? 1 : 0;
    this.#join(this.#byName, startOf(this.#names, row * NAMES), row, NEXT_NAME);
    if (re) {
      const device = this.#device(re.device);
      this.#names.set(re.name, row * NAMES + NAME_SIZE);
      this.#numbers[row * NUMBERS + RE] = device;
      this.#join(this.#byRe, namedKey(re.name, device), row, NEXT_RE);
    }
    if (thread) {
      const device = this.#device(thread.device);
      this.#names.set(thread.name, row * NAMES + 2 * NAME_SIZE);
      this.#numbers[row * NUMBERS + THREAD] = device;
      this.#join(this.#byThread, namedKey(thread.name, device), row, NEXT_THREAD);
    }
    return row;
  }

  /** The row `add` gave the number of, as it was noted. */
  held(row: number): Held {
    return {
      sender: this.#at(this.#place(row, SENDER)),
      name: this.#name(row, 0),
      re: this.#ref(row, RE, 1),
      thread: this.#ref(row, THREAD, 2),
    };
  }

  /** Whether a name of `row` (its own, its `re`'s, its thread's) starts as one of `starts` does (`startOf`): no string is made to ask. */
  starts(row: number, starts: ReadonlySet<number>): boolean {
    for (let at = row * NAMES; at < (row + 1) * NAMES; at += NAME_SIZE)
      if (starts.has(startOf(this.#names, at))) return true;
    return false;
  }

  /** The rows that name `m` by their thread, then by their `re`. */
  *naming(m: Reference): Generator<Found> {
    const device = this.#places.get(idKey(m.device));
    if (device === undefined) return;
    const key = namedKey(m.name, device);
    yield* this.#found(this.#byThread.get(key), NEXT_THREAD, "thread");
    yield* this.#found(this.#byRe.get(key), NEXT_RE, "re");
  }

  /** Whether a row of `m` was read signed. */
  signed(m: Reference): boolean {
    return this.#rowsOf(m).some((row) => !this.#relayed(row));
  }

  /** Whether a row of `m` says another `re` or thread than `h` does. */
  differs(m: Reference, h: Held): boolean {
    return this.#rowsOf(m).some((row) => !saysAs(this.held(row), h));
  }

  /**
   * Whether the message `m` is of the thread `of` (a `refKey`), by the headers held of its name, any of them where it has
   * several (messages design 8). A name no header is held of says no thread and is followed. So is one with a header not
   * read signed, the relay's word that nobody signed, unless the walk takes each row's word (`said`): there a header read
   * signed speaks alone.
   */
  sameThread(m: Reference, of: string, said: boolean): boolean {
    const rows = this.#rowsOf(m);
    const signed = rows.filter((row) => !this.#relayed(row));
    const read = said && signed.length > 0 ? signed : rows;
    return (
      read.length === 0 ||
      read.some(
        (row) =>
          this.#threadOf(row) === of ||
          (!said &&
            this.#relayed(row) &&
            !signed.some((other) => saysAs(this.held(other), this.held(row)))),
      )
    );
  }

  /** The threads the rows of the message `m` say it is of, by `refKey`. */
  threadsOf(m: Reference): string[] {
    return this.#rowsOf(m).map((row) => this.#threadOf(row));
  }

  // The rows of the message `m`: its sender and its name.
  #rowsOf(m: Reference): number[] {
    const device = this.#places.get(idKey(m.device));
    const last = this.#byName.get(startOf(m.name));
    if (device === undefined || last === undefined) return [];
    return [...this.#ring(last, NEXT_NAME)].filter(
      (row) => this.#place(row, SENDER) === device && bytesEqual(this.#name(row, 0), m.name),
    );
  }

  *#found(last: number | undefined, next: number, edge: Found["edge"]): Generator<Found> {
    if (last === undefined) return;
    for (const row of this.#ring(last, next)) {
      const sender = this.#at(this.#place(row, SENDER));
      yield {
        at: refKey({
          device: sender,
          name: this.#names.subarray(row * NAMES, row * NAMES + NAME_SIZE),
        }),
        relayed: this.#relayed(row),
        sender,
        edge,
        of: () => this.#threadOf(row),
        ref: () => ({ device: sender, name: this.#name(row, 0) }),
      };
    }
  }

  *#ring(last: number, next: number): Generator<number> {
    let row = last;
    do {
      row = this.#place(row, next);
      yield row;
    } while (row !== last);
  }

  /** Puts `row` last in the ring `key` of `last`, whose links are the number `next` of a row. */
  #join<K>(last: Map<K, number>, key: K, row: number, next: number): void {
    const before = last.get(key) ?? row;
    this.#numbers[row * NUMBERS + next] = before === row ? row : this.#place(before, next);
    this.#numbers[before * NUMBERS + next] = row;
    last.set(key, row);
  }

  #threadOf(row: number): string {
    return refKey(threadRef(this.held(row)));
  }

  #relayed(row: number): boolean {
    return this.#place(row, RELAYED) === 1;
  }

  #place(row: number, number: number): number {
    return this.#numbers[row * NUMBERS + number] as number;
  }

  #ref(row: number, number: number, which: number): Reference | undefined {
    const place = this.#place(row, number);
    return place === 0 ? undefined : { device: this.#at(place), name: this.#name(row, which) };
  }

  #device(id: Bytes): number {
    const key = idKey(id);
    const held = this.#places.get(key);
    if (held !== undefined) return held;
    const place = this.#devices.push(id);
    this.#places.set(key, place);
    return place;
  }

  #at(place: number): Bytes {
    return this.#devices[place - 1] as Bytes;
  }

  #name(row: number, which: number): Bytes {
    return this.#names.slice(
      row * NAMES + which * NAME_SIZE,
      row * NAMES + (which + 1) * NAME_SIZE,
    );
  }
}

/** The key of a message named by its device's place: a third of `refKey`, held once for each message named. */
const namedKey = (name: Bytes, device: number): string => `${idKey(name)}${device}`;

/** The first four bytes of the name at `at` of `names`, as a number. */
const startOf = (names: Bytes, at = 0): number =>
  ((names[at] as number) << 24) |
  ((names[at + 1] as number) << 16) |
  ((names[at + 2] as number) << 8) |
  (names[at + 3] as number);

/**
 * What a closure reads of the index. `relayed`: the headers the relay wrote, stubs' and tombstones' (the closure that
 * decides what the device drops walks none). `said`: the walk takes each row's thread as it says it, the relay's
 * headers included, and a header read signed speaks alone for its name: what only hides takes it so (messages design 8).
 * `joined` is called at each message that joins the closure, by any way, its targets included.
 */
export interface ClosureView {
  relayed?: boolean;
  said?: boolean;
  joined?: () => void;
}

/**
 * What a deletion covers (design 3.2): its targets, every message whose thread names a covered one, every message whose
 * `re` names a covered one of its own thread (messages design 8), and so on. The closure keeps only what `mine` allows
 * (3.4): a reply of another person to a covered message, or her message in a covered thread, stays. Built over the
 * messages held when a deletion is placed (the rows, or the index a channel keeps of them), and asked of each message
 * that arrives later; a message found covered joins the closure, so that a later one that names it is covered too.
 * The instance forgets with the process that holds it.
 */
export class Covered {
  #keys = new Map<string, Reference>();
  #seeds = new Set<string>(); // the keys above that no walk gives, targets and names fed: where the walk begins again
  #starts = new Set<number>(); // `startOf` every name above
  #mine: (sender: Bytes) => boolean;
  #index: ClosureIndex;
  #relayed: boolean;
  #said: boolean;
  #joined: (() => void) | undefined;

  constructor(
    held: readonly Held[] | ClosureIndex,
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
    view: ClosureView = {},
  ) {
    this.#mine = mine;
    this.#index = Array.isArray(held) ? ClosureIndex.of(held) : (held as ClosureIndex); // the package's rules forbid `instanceof`
    this.#relayed = view.relayed ?? true;
    this.#said = view.said ?? false;
    this.#joined = view.joined;
    this.#walk(
      targets.map((t) => {
        const key = refKey(t);
        this.#seeds.add(key);
        return [t, key];
      }),
    );
  }

  // Each message that joins is asked for what names it, once: the walk costs the rows that name a covered message.
  #walk(from: [Reference, string][]): void {
    const walk: Reference[] = [];
    const join = (m: Reference, key: string) => {
      if (this.#put(m, key)) walk.push(m);
    };
    for (const [m, key] of from) join(m, key);
    for (let i = 0; i < walk.length; i++) {
      const m = walk[i] as Reference;
      for (const row of this.#index.naming(m)) {
        if (this.#keys.has(row.at) || !this.#walks(row)) continue;
        if (row.edge === "re" && !this.#index.sameThread(m, row.of(), this.#said)) continue;
        join(row.ref(), row.at);
      }
    }
  }

  // Whether the walk takes a row's word: of a header the relay wrote, never where the view reads signed ones alone, nor where it only hides and the name is read signed.
  #hears(relayed: boolean, m: () => Reference): boolean {
    return !relayed || (this.#relayed && !(this.#said && this.#index.signed(m())));
  }

  #walks(row: Found): boolean {
    return this.#hears(row.relayed, row.ref) && this.#mine(row.sender);
  }

  /** Whether `covers` can say yes to a row of the index, or to a header: `false` is sure, and asked without making the row or its keys. */
  mayCover(row: number | Held): boolean {
    if (typeof row === "number") return this.#index.starts(row, this.#starts);
    const starts = (m: Pick<Held, "name"> | undefined) =>
      m !== undefined && this.#starts.has(startOf(m.name));
    return starts(row) || starts(row.re) || starts(row.thread);
  }

  /** How many messages the closure holds: it grows when a message is found covered. */
  get size(): number {
    return this.#keys.size;
  }

  /** The messages the closure holds, targets and every message found covered. */
  members(): Reference[] {
    return [...this.#keys.values()];
  }

  /** Whether the message is covered: a target or a copy of one under its name, a message of `mine` in a covered thread or answering a covered message of its thread; a covered one joins the closure. A row is not changed after its first ask: its keys are kept from then. */
  covers(h: Held): boolean {
    const covered = this.includes(h);
    if (covered) this.#put({ device: h.sender, name: h.name }, rowKeys(h).at);
    return covered;
  }

  /** What `covers` answers, joining nothing to the closure. */
  includes(h: Held): boolean {
    if (!this.mayCover(h)) return false;
    const keys = rowKeys(h);
    return this.#keys.has(keys.at) || this.#takes(h, keys);
  }

  /**
   * A row the index has just taken, `relayed` as it was added: found covered, it is walked from as the targets are, so that a row read
   * before it that names it, or names what joins after it, joins too. A new header of a name the closure holds also changes what that name
   * says, its thread and whether a header of the relay's still counts, which a closure that only grows cannot take back: it is walked again
   * from its seeds, and so ends the same whatever order the rows were read in. `true` when what it holds changed.
   */
  noted(h: Held, relayed = false): boolean {
    const keys = rowKeys(h);
    const m = { device: h.sender, name: h.name };
    // A header this view does not hear changes nothing, and walks nothing again.
    if (this.#said && !this.#hears(relayed, () => m)) return false;
    if (this.#keys.has(keys.at)) return this.#stale(m, h) && this.#again();
    if (!this.#hears(relayed, () => m) || !this.#takes(h, keys)) return false;
    this.#walk([[m, keys.at]]);
    return true;
  }

  // Whether `h`, a row of the held name `m`, makes of that name something else than the walk took it for.
  #stale(m: Reference, h: Held): boolean {
    // Where a header read signed speaks alone, one that says otherwise than the others may take back what brought the name in.
    if (this.#said && this.#index.differs(m, h)) return true;
    for (const row of this.#index.naming(m))
      if (
        row.edge === "re" &&
        this.#walks(row) &&
        this.#index.sameThread(m, row.of(), this.#said) !== this.#keys.has(row.at)
      )
        return true;
    return false;
  }

  // Walked again from the seeds over the index as it stands: whether what the closure holds changed.
  #again(): boolean {
    const before = [...this.#keys.keys()];
    const seeds = [...this.#seeds].map((key): [Reference, string] => [
      this.#keys.get(key) as Reference,
      key,
    ]);
    this.#keys.clear();
    this.#starts.clear();
    this.#walk(seeds);
    return this.#keys.size !== before.length || before.some((key) => !this.#keys.has(key));
  }

  /** Whether a message of `mine` names a covered message: by its thread, or by its `re` inside its own thread. */
  #takes(h: Held, keys: RowKeys): boolean {
    if (!this.#mine(h.sender)) return false;
    if (keys.thread !== undefined && this.#keys.has(keys.thread)) return true;
    return (
      keys.re !== undefined &&
      this.#keys.has(keys.re) &&
      this.#index.sameThread(h.re as Reference, keys.of, this.#said)
    );
  }

  /** A target, or a name fed from a dropped outbox entry (covered by something outside the sequence), joins the closure, so that what names it is covered too (design 3.2). */
  feed(m: Reference): void {
    const key = refKey(m);
    this.#seeds.add(key);
    this.#put(m, key);
  }

  /** Holds `m` under `key`: whether `m` is new to the closure. */
  #put(m: Reference, key: string): boolean {
    const known = this.#keys.has(key);
    this.#keys.set(key, m);
    if (!known) {
      this.#starts.add(startOf(m.name));
      this.#joined?.();
    }
    return !known;
  }
}
