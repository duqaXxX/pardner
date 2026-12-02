/**
 * A deletion and the tombstone an erased item leaves (deletion design 3.1 to 3.5, 4): the bytes,
 * the check of who may delete what (3.4), and the closure of what a deletion covers (3.2). All of
 * it is pure over the logs and the headers the caller holds; the erasing is the relay's.
 */

import { bytesEqual, decode, isBytes, type Reader, refuse, Writer } from "./bytes.ts";
import type { SignedEntry } from "./device-builders.ts";
import { activeDevices, idKey, type LoggedEntry, namedDevices } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { signedId } from "./ids.ts";
import { isAdmin, type LoggedMember } from "./member-log.ts";
import { answerName, type Reference } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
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
const targetId = (t: Reference): Bytes => new Writer().b32(t.device).b16(t.name).bytes();
const writeTarget = (w: Writer, t: Reference) => w.b32(t.device).b16(t.name);
const readTarget = (r: Reader): Reference => ({ device: r.b32(), name: r.b16() });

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
    .set(d.targets, targetId, writeTarget)
    .bytes();
}

/** Reads a deletion; a scope outside 1 and 2, a channel's with targets, a messages' with none, and targets out of order refuse. */
export const decodeDeletion = (bytes: Bytes): Result<Deletion> =>
  decode(bytes, (r) => {
    r.label("deletion");
    const [channel, signerPerson, signer, name] = [r.b32(), r.b32(), r.b32(), r.b16()];
    const scope = SCOPES[r.u8() - 1];
    const targets = r.set(readTarget, targetId);
    if (scope === undefined || (scope === "channel") !== (targets.length === 0)) refuse();
    return { channel, signerPerson, signer, name, scope, targets };
  });

/**
 * What is left of an erased item (design 3.5): its id, which the running hash keeps, its kind and
 * channel, and for a message its sender, name and `re`. Only an epoch entry (3) or a message (4)
 * is erased: a member log stays, and a deletion is never erased.
 */
export interface Tombstone {
  id: Bytes;
  kind: number;
  channel: Bytes;
  header?: { sender: Bytes; name: Bytes; re?: Reference | undefined } | undefined;
}

const ERASED = [3, 4];

/** Appends a tombstone; a kind outside 3 and 4, or a header that is not exactly a message's, throws. */
export function writeTombstone(w: Writer, t: Tombstone): Writer {
  if (!ERASED.includes(t.kind) || (t.kind === 4) !== (t.header !== undefined))
    throw new RangeError("a tombstone is an epoch entry's, or a message's with its header");
  return w
    .b32(t.id)
    .u8(t.kind)
    .b32(t.channel)
    .opt(t.header, (x, h) =>
      x
        .b32(h.sender)
        .b16(h.name)
        .opt(h.re, (y, re) => writeTarget(y, re)),
    );
}

/** Reads a tombstone; a kind outside 3 and 4, and a header on an epoch entry or none on a message, refuse. */
export function readTombstone(r: Reader): Tombstone {
  const [id, kind, channel] = [r.b32(), r.u8(), r.b32()];
  if (!ERASED.includes(kind)) refuse();
  const header = r.opt((x) => ({ sender: x.b32(), name: x.b16(), re: x.opt(readTarget) }));
  if ((kind === 4) !== (header !== undefined)) refuse();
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
  | "decode"
  | "device"
  | "signature"
  | "channel"
  | "space"
  | "authority"
  | "target";
export type DeletionVerdict =
  | { ok: true; value: { deletion: Deletion; id: Bytes } }
  | { ok: false; rule: DeletionRule };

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
  if (
    !isBytes(signature) ||
    signature.length !== 64 ||
    !platform.verify(signer.signing, signed, signature)
  )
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
    return fail("bad-input"); // a value outside its field: a refusal the caller handles, never a throw across JavaScriptCore
  }
  const sig = platform.sign(signName, signed);
  if (!sig.ok) return sig;
  if (!checkDeletion(platform, world, signed, sig.value).ok) return fail("bad-input");
  return ok({ signed, sig: sig.value, id: signedId(platform, signed) });
}

/**
 * What the closure reads of a message: its header's sender, name and `re`, which a tombstone keeps too,
 * and, on a device alone, the thread root its body names (the relay cannot read a body, design 3.3).
 */
export interface Held {
  sender: Bytes;
  name: Bytes;
  re?: Reference | undefined;
  thread?: Reference | undefined;
}

const ID = /^[0-9a-f]{64}(?:[0-9a-f]{2})+$/;

/** The thread root a message body names: `thread` is the root's id, the sender's 64 hex digits and then the name's (the relay chat's content); `undefined` for a body that names none or is no JSON. */
export function threadOf(content: string): Reference | undefined {
  try {
    const id = (JSON.parse(content) as { thread?: unknown } | null)?.thread;
    if (typeof id !== "string" || !ID.test(id)) return undefined;
    const bytes = Uint8Array.from(id.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
    return { device: bytes.slice(0, 32), name: bytes.slice(32) };
  } catch {
    return undefined;
  }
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

/** A row of the index: the message, its keys, and whether the relay's word (a tombstone's header) or a signed message gave it. */
interface Entry {
  h: Held;
  at: string;
  tomb: boolean;
}

/**
 * Who names whom among the rows of a channel (deletion design 3.2), kept as rows are noted: by the `re`, by the name an
 * `re` carries (an answer's name, its prompt's), and by the thread. A closure built over it walks from its targets and
 * reads only what names a covered message, where asking every row until nothing grows costs rows times deletions.
 * A row that names nothing is not kept: only its own key could cover it, and that key is the closure's already.
 */
export class ClosureIndex {
  byRe = new Map<string, Entry[]>();
  byReName = new Map<string, Entry[]>();
  byThread = new Map<string, Entry[]>();

  /** An index of rows read signed. */
  static of(rows: readonly Held[]): ClosureIndex {
    const index = new ClosureIndex();
    for (const h of rows) index.add(h);
    return index;
  }

  /** A row read signed (`tomb` false) or a tombstone's header (`tomb` true, no thread). */
  add(h: Held, tomb = false): void {
    if (!h.re && !h.thread) return;
    const keys = rowKeys(h);
    const entry = { h, at: keys.at, tomb };
    const put = (index: Map<string, Entry[]>, key: string) => {
      const list = index.get(key);
      if (list) list.push(entry);
      else index.set(key, [entry]);
    };
    if (keys.re !== undefined) put(this.byRe, keys.re);
    if (keys.reName !== undefined) put(this.byReName, keys.reName);
    if (keys.thread !== undefined) put(this.byThread, keys.thread);
  }
}

/** What a closure reads of the index: `tombs` the headers the relay wrote (the device's own closure reads none), `threads` the thread a body names (the relay cannot read one). */
export interface ClosureView {
  tombs?: boolean;
  threads?: boolean;
}

/**
 * What a deletion covers (design 3.2): its targets, every message whose `re` names a covered one,
 * and so on, and every message whose `re` names a covered message's answer, which is named after
 * its prompt (`answerName`) so that parts placed before the answer, or after the deletion, are
 * covered too. The closure keeps only what `mine` allows (3.4): a reply of another person to a
 * covered message stays. Built over the messages held when a deletion is placed (the rows, or the
 * index a channel keeps of them), and asked of each message that arrives later; a message found
 * covered joins the closure, so that a later one that names it is covered too. The instance forgets
 * with the process that holds it.
 */
export class Covered {
  #keys = new Map<string, Reference>();
  #answers = new Set<string>();
  #platform: Platform;
  #mine: (sender: Bytes) => boolean;

  constructor(
    platform: Platform,
    held: readonly Held[] | ClosureIndex,
    targets: readonly Reference[],
    mine: (sender: Bytes) => boolean,
    view: ClosureView = {},
  ) {
    this.#platform = platform;
    this.#mine = mine;
    const index = Array.isArray(held) ? ClosureIndex.of(held) : (held as ClosureIndex); // the package's rules forbid `instanceof`
    // Each message that joins is asked for what names it, once: the walk costs the rows that name a covered message.
    const walk: { key: string; answer: string }[] = [];
    const join = (m: Reference, key: string) => {
      const answer = this.#put(m, key);
      if (answer !== undefined) walk.push({ key, answer });
    };
    for (const t of targets) join(t, refKey(t));
    const { tombs = true, threads = true } = view;
    for (let i = 0; i < walk.length; i++) {
      const { key, answer } = walk[i] as (typeof walk)[number];
      const cover = (list: Entry[] | undefined, named: boolean) => {
        for (const e of list ?? []) {
          if ((e.tomb && !tombs) || this.#keys.has(e.at)) continue;
          if (named && !this.#mine(e.h.sender)) continue;
          join({ device: e.h.sender, name: e.h.name }, e.at);
        }
      };
      if (threads) cover(index.byThread.get(key), false);
      cover(index.byRe.get(key), true);
      cover(index.byReName.get(answer), true);
    }
  }

  /** How many messages the closure holds: it grows when a message is found covered. */
  get size(): number {
    return this.#keys.size;
  }

  /** The messages the closure holds, targets and every message found covered. */
  members(): Reference[] {
    return [...this.#keys.values()];
  }

  /** Whether the message is covered: a target or a copy of one under its name, a member of a covered thread, or one of `mine` that answers a covered message; a covered one joins the closure. A row is not changed after its first ask: its keys are kept from then. */
  covers(h: Held): boolean {
    const keys = rowKeys(h);
    if (this.#keys.has(keys.at)) return true;
    const covered =
      (keys.thread !== undefined && this.#keys.has(keys.thread)) ||
      (keys.re !== undefined &&
        this.#mine(h.sender) &&
        (this.#keys.has(keys.re) || this.#answers.has(keys.reName as string)));
    if (covered) this.#put({ device: h.sender, name: h.name }, keys.at);
    return covered;
  }

  /** A message covered by something outside the sequence (a thread, a dropped outbox entry) joins the closure, so that what names it is covered too (design 3.2). */
  feed(m: Reference): void {
    this.#put(m, refKey(m));
  }

  /** Holds `m` under `key`; the answer name's key when `m` is new (it is hashed once, with the first copy), `undefined` when the closure held it already. */
  #put(m: Reference, key: string): string | undefined {
    const known = this.#keys.has(key);
    this.#keys.set(key, m);
    if (known) return undefined;
    const answer = idKey(answerName(this.#platform, m));
    this.#answers.add(answer);
    return answer;
  }
}
