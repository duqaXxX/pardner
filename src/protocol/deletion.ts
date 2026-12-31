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
import { answerName, type Reference } from "./messages.ts";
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
  held: (device: Bytes, name: Bytes) => { channel: Bytes; deletion: boolean } | undefined;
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
 * message of another channel or a deletion, is refused; a message the sequence does not hold, or
 * holds as a tombstone, is no refusal (case 17). The admin branch of the collaboration step joins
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
  for (const t of d.targets) {
    const held = world.held(t.device, t.name);
    if (held && (held.deletion || !bytesEqual(held.channel, d.channel))) return refused("target");
  }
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

/** The keys a row is asked by, made once: the row's own, its thread's, its `re`'s, and its `re`'s name, which an answer's name is looked up by. */
interface RowKeys {
  at: string;
  thread: string | undefined;
  re: string | undefined;
  reName: string | undefined;
}

const keysOfRow = new WeakMap<Held, RowKeys>();

/** A row's keys, from the first time it is asked: a row is asked of every deletion of its channel, by `note`, `covers` and the sweep. */
function rowKeys(h: Held): RowKeys {
  let keys = keysOfRow.get(h);
  if (!keys) {
    keys = {
      at: refKey({ device: h.sender, name: h.name }),
      thread: h.thread && refKey(h.thread),
      re: h.re && refKey(h.re),
      reName: h.re && idKey(h.re.name),
    };
    keysOfRow.set(h, keys);
  }
  return keys;
}

/** Where a row of the index comes from: a message read signed (whole, or a `got` that passed its checks), or the relay's word, a stub's header or a tombstone's. */
export type Origin = "signed" | "stub" | "tombstone";

const ORIGINS: readonly Origin[] = ["signed", "stub", "tombstone"];
// The names of a row, one after the other: its own, its `re`'s and its thread's.
const NAMES = 3 * NAME_SIZE;
// The numbers of a row: three devices, each one more than its place among the index's devices (0 for none); the next row that names the
// same `re`, `re` name and thread; the origin.
const [SENDER, RE, THREAD, NEXT_RE, NEXT_RE_NAME, NEXT_THREAD, ORIGIN] = [0, 1, 2, 3, 4, 5, 6];
const NUMBERS = 7;

/** A row the index found, as a walk asks of it. */
interface Found {
  /** Its key, as `refKey` makes it. */
  at: string;
  origin: Origin;
  sender: Bytes;
  /** The message, made when the row joins a closure. */
  ref: () => Reference;
}

/**
 * Who names whom among the rows of a channel (deletion design 3.2), kept as rows are noted: by the `re`, by the name an
 * `re` carries (an answer's name, its prompt's), and by the thread. A closure built over it walks from its targets and
 * reads only what names a covered message, where asking every row until nothing grows costs rows times deletions.
 * A row that names nothing is not kept: only its own key could cover it, and that key is the closure's already.
 *
 * A device notes every message it reads and most channels have no deletion, so a row is 76 bytes of two buffers and no object of
 * its own. The rows that name one message are a ring in the order they came: a map holds the last, whose next is the first.
 */
export class ClosureIndex {
  #rows = 0;
  #names = noBytes();
  #numbers = new Uint32Array(0);
  #devices: Bytes[] = [];
  #places = new Map<string, number>(); // by `idKey` of a device: one more than its place in `#devices`
  #byRe = new Map<string, number>();
  #byReName = new Map<string, number>();
  #byThread = new Map<string, number>();

  /** An index of rows read signed. */
  static of(rows: readonly Held[]): ClosureIndex {
    const index = new ClosureIndex();
    for (const h of rows) index.add(h);
    return index;
  }

  /** A row, with where it comes from: its number, for `held`, or `undefined` for one that names nothing. */
  add(h: Held, origin: Origin = "signed"): number | undefined {
    const { re, thread } = h;
    if (!re && !thread) return undefined;
    const row = this.#rows++;
    this.#names = grown(this.#names, this.#rows * NAMES);
    this.#numbers = grown(this.#numbers, this.#rows * NUMBERS);
    this.#names.set(h.name, row * NAMES);
    this.#numbers[row * NUMBERS + SENDER] = this.#device(h.sender);
    this.#numbers[row * NUMBERS + ORIGIN] = ORIGINS.indexOf(origin);
    if (re) {
      const device = this.#device(re.device);
      this.#names.set(re.name, row * NAMES + NAME_SIZE);
      this.#numbers[row * NUMBERS + RE] = device;
      this.#join(this.#byRe, namedKey(re.name, device), row, NEXT_RE);
      this.#join(this.#byReName, idKey(re.name), row, NEXT_RE_NAME);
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
    const place = (number: number) => this.#numbers[row * NUMBERS + number] as number;
    const ref = (number: number, which: number): Reference | undefined =>
      place(number) === 0
        ? undefined
        : { device: this.#at(place(number)), name: this.#name(row, which) };
    return {
      sender: this.#at(place(SENDER)),
      name: this.#name(row, 0),
      re: ref(RE, 1),
      thread: ref(THREAD, 2),
    };
  }

  /** Whether a name of `row` (its own, its `re`'s, its thread's) starts as one of `starts` does (`startOf`): no string is made to ask. */
  starts(row: number, starts: ReadonlySet<number>): boolean {
    for (let at = row * NAMES; at < (row + 1) * NAMES; at += NAME_SIZE)
      if (starts.has(startOf(this.#names, at))) return true;
    return false;
  }

  /** The rows that name `m` by their thread, then by their `re`, then the ones whose `re` carries the name with the key `answer`. */
  *naming(m: Reference, answer: string): Generator<Found> {
    const device = this.#places.get(idKey(m.device));
    if (device !== undefined) {
      const key = namedKey(m.name, device);
      yield* this.#ring(this.#byThread.get(key), NEXT_THREAD);
      yield* this.#ring(this.#byRe.get(key), NEXT_RE);
    }
    yield* this.#ring(this.#byReName.get(answer), NEXT_RE_NAME);
  }

  *#ring(last: number | undefined, next: number): Generator<Found> {
    if (last === undefined) return;
    let row = last;
    do {
      row = this.#numbers[row * NUMBERS + next] as number;
      const found = row;
      const sender = this.#at(this.#numbers[row * NUMBERS + SENDER] as number);
      yield {
        at: refKey({
          device: sender,
          name: this.#names.subarray(row * NAMES, row * NAMES + NAME_SIZE),
        }),
        origin: ORIGINS[this.#numbers[row * NUMBERS + ORIGIN] as number] as Origin,
        sender,
        ref: () => ({ device: sender, name: this.#name(found, 0) }),
      };
    } while (row !== last);
  }

  /** Puts `row` last in the ring `key` of `last`, whose links are the number `next` of a row. */
  #join(last: Map<string, number>, key: string, row: number, next: number): void {
    const before = last.get(key) ?? row;
    this.#numbers[row * NUMBERS + next] =
      before === row ? row : (this.#numbers[before * NUMBERS + next] as number);
    this.#numbers[before * NUMBERS + next] = row;
    last.set(key, row);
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

/** What a closure reads of the index: `relayed` the headers the relay wrote, stubs' and tombstones' (the closure that decides what the device hides reads none). */
export interface ClosureView {
  relayed?: boolean;
}

/**
 * What a deletion covers (design 3.2): its targets, every message whose `re` or thread names a
 * covered one, and so on, and every message whose `re` names a covered message's answer, which is
 * named after its prompt (`answerName`) so that parts placed before the answer, or after the
 * deletion, are covered too. The closure keeps only what `mine` allows (3.4): a reply of another
 * person to a covered message, or her message in a covered thread, stays. Built over the messages
 * held when a deletion is placed (the rows, or the index a channel keeps of them), and asked of each
 * message that arrives later; a message found covered joins the closure, so that a later one that
 * names it is covered too. The instance forgets with the process that holds it.
 */
export class Covered {
  #keys = new Map<string, Reference>();
  #answers = new Set<string>();
  #starts = new Set<number>(); // `startOf` every name in the two above
  #platform: Platform;
  #mine: (sender: Bytes) => boolean;
  #index: ClosureIndex;
  #relayed: boolean;

  constructor(
    platform: Platform,
    held: readonly Held[] | ClosureIndex,
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
    view: ClosureView = {},
  ) {
    this.#platform = platform;
    this.#mine = mine;
    this.#index = Array.isArray(held) ? ClosureIndex.of(held) : (held as ClosureIndex); // the package's rules forbid `instanceof`
    this.#relayed = view.relayed ?? true;
    this.#walk(targets.map((t) => [t, refKey(t)]));
  }

  // Each message that joins is asked for what names it, once: the walk costs the rows that name a covered message.
  #walk(from: [Reference, string][]): void {
    const walk: { m: Reference; answer: string }[] = [];
    const join = (m: Reference, key: string) => {
      const answer = this.#put(m, key);
      if (answer !== undefined) walk.push({ m, answer });
    };
    for (const [m, key] of from) join(m, key);
    for (let i = 0; i < walk.length; i++) {
      const { m, answer } = walk[i] as (typeof walk)[number];
      for (const row of this.#index.naming(m, answer)) {
        if (row.origin !== "signed" && !this.#relayed) continue;
        if (this.#keys.has(row.at) || !this.#mine(row.sender)) continue;
        join(row.ref(), row.at);
      }
    }
  }

  /** Whether `covers` can say yes to a row of the index: `false` is sure, and asked without making the row. */
  mayCover(row: number): boolean {
    return this.#index.starts(row, this.#starts);
  }

  /** How many messages the closure holds: it grows when a message is found covered. */
  get size(): number {
    return this.#keys.size;
  }

  /** The messages the closure holds, targets and every message found covered. */
  members(): Reference[] {
    return [...this.#keys.values()];
  }

  /** Whether the message is covered: a target or a copy of one under its name, a message of `mine` in a covered thread or answering a covered message; a covered one joins the closure. A row is not changed after its first ask: its keys are kept from then. */
  covers(h: Held): boolean {
    const keys = rowKeys(h);
    if (this.#keys.has(keys.at)) return true;
    const covered = this.#names(h.sender, keys);
    if (covered) this.#put({ device: h.sender, name: h.name }, keys.at);
    return covered;
  }

  /**
   * As `covers`, and a row found covered is walked from as the targets are: a row of the index read before it that names it, or names
   * what joins after it, joins too. A row read after the rows that name it (pages come newest first) covers them as it joins.
   */
  reaches(h: Held): boolean {
    const keys = rowKeys(h);
    if (this.#keys.has(keys.at)) return true;
    const covered = this.#names(h.sender, keys);
    if (covered) this.#walk([[{ device: h.sender, name: h.name }, keys.at]]);
    return covered;
  }

  /** Whether a message of `sender` with these keys names a covered message: by its thread, its `re`, or its `re`'s answer name; `mine` alone. */
  #names(sender: Bytes, keys: RowKeys): boolean {
    return (
      this.#mine(sender) &&
      ((keys.thread !== undefined && this.#keys.has(keys.thread)) ||
        (keys.re !== undefined &&
          (this.#keys.has(keys.re) || this.#answers.has(keys.reName as string))))
    );
  }

  /** A target, or a name fed from a dropped outbox entry (covered by something outside the sequence), joins the closure, so that what names it is covered too (design 3.2). */
  feed(m: Reference): void {
    this.#put(m, refKey(m));
  }

  /** Holds `m` under `key`; the answer name's key when `m` is new (it is hashed once, with the first copy), `undefined` when the closure held it already. */
  #put(m: Reference, key: string): string | undefined {
    const known = this.#keys.has(key);
    this.#keys.set(key, m);
    if (known) return undefined;
    const name = answerName(this.#platform, m);
    this.#starts.add(startOf(m.name)).add(startOf(name));
    const answer = idKey(name);
    this.#answers.add(answer);
    return answer;
  }
}
