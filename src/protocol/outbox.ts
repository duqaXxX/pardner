/** The outbox of a device (security design 5.6, 5.12). */
import { bytesEqual, sized } from "./bytes.ts";
import type { Deleted } from "./deleted.ts";
import { Covered, type Deletion, decodeDeletion } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { type SealedBlob, sealBlob } from "./files.ts";
import { type Author, type ItemHead, mayQueue, rowOf } from "./items.ts";
import { MAX_COUNTER, type MessageHeader, type Reference, sealMessage } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

/** A file written with a message: its blob and key, kept in the outbox with the message (SD 5.12, point 4). */
export interface OutboxFile extends SealedBlob {
  size: number;
  type: string;
  name: string;
  /** The relay accepted this blob in this process: memory alone, so an item loaded at a start puts it again (design G 3.5). */
  put?: true;
}

/** The signed bytes of a message built once: sent again, they are the same bytes, whatever epoch is open. */
export interface Built {
  signed: Bytes;
  signature: Bytes;
}

/** A message that stays here until its device reads it back in the relay's sequence (SD 5.6). */
export interface OutboxItem extends ItemHead {
  /** Made when the owner wrote it, and carried by every copy. */
  name: Bytes;
  to?: Bytes | undefined;
  re?: Reference | undefined;
  thread?: Reference | undefined;
  content: string;
  files: OutboxFile[];
  /** The relay's incarnation when it was first built, kept by every copy (SD 5.6). */
  incarnation?: Bytes | undefined;
  built?: Built | undefined;
}

/** What a device writes: a notice of a bot gives its own `name` (SD 5.8), any other has one made. */
export interface Draft extends ItemHead {
  to?: Bytes | undefined;
  re?: Reference | undefined;
  thread?: Reference | undefined;
  name?: Bytes | undefined;
  content: string;
  files?: { bytes: Bytes; type: string; name: string }[] | undefined;
}

/** Where a message is built: the open epoch with its key, and the incarnation the device reads under. */
export interface Where {
  channel: Bytes;
  epoch: Bytes;
  epochKey: Bytes;
  sender: Bytes;
  incarnation: Bytes;
}

/**
 * A run of a device: its id and the counters of its sender keys, in memory and nowhere else. A run
 * id is never used twice, so a sender key and a counter are never used twice, whatever the store
 * holds (crypto.md 1). The limit of 100,000 is per sender key, which is per run (crypto.md 1: the
 * device stops sending under that key). It has no way out to a store and none to start a counter again.
 */
export class Run {
  readonly id: Bytes;
  #counters = new Map<string, number>();
  constructor(platform: Platform) {
    this.id = platform.random(16);
  }

  /** The next counter in `epoch`, from 1; `undefined` once 100,000 are used, and it never wraps (SD 5.7). */
  next(epoch: Bytes): number | undefined {
    const key = idKey(epoch);
    const n = (this.#counters.get(key) ?? 0) + 1;
    if (n > MAX_COUNTER) return undefined;
    this.#counters.set(key, n);
    return n;
  }
}

/**
 * The outbox with one more message of `author`, a name made for it and each file sealed under a key of its own;
 * `bad-input` for a draft its author may not queue (`mayQueue`), or a `to`, `re`, `thread` or name of a length the encoder refuses,
 * which would block the outbox and take a counter at every flush.
 */
export function queue(
  platform: Platform,
  outbox: readonly OutboxItem[],
  d: Draft,
  author: Author,
): Result<OutboxItem[]> {
  const fields =
    (d.to === undefined || sized(d.to, 32)) &&
    (d.re === undefined || (sized(d.re.device, 32) && sized(d.re.name, 16))) &&
    (d.thread === undefined || (sized(d.thread.device, 32) && sized(d.thread.name, 16))) &&
    (d.name === undefined || sized(d.name, 16));
  // The lengths first: the rules compare the ids they bound.
  if (!fields || !mayQueue(d, author)) return fail("bad-input");
  const files = (d.files ?? []).map((f) => ({
    ...sealBlob(platform, f.bytes),
    size: f.bytes.length,
    type: f.type,
    name: f.name,
  }));
  const { type, topic, closes, to, re, thread, content } = d;
  const name = d.name ?? platform.random(16);
  return ok([...outbox, { name, type, topic, closes, to, re, thread, content, files }]);
}

/** The outbox with an item `queue` made and its caller kept aside while its blobs were put: the same item, sealed once, never encrypted again. */
export const append = (outbox: readonly OutboxItem[], item: OutboxItem): OutboxItem[] => [
  ...outbox,
  item,
];

/** The files of `item` the relay has not accepted in this process: what is put before the message is submitted. */
export const toPut = (item: OutboxItem): OutboxFile[] => item.files.filter((f) => !f.put);

/** `item` with the blob `id` marked accepted by the relay; the other files are as they were. */
export const putAccepted = (item: OutboxItem, id: Bytes): OutboxItem => ({
  ...item,
  files: item.files.map((f) => (bytesEqual(f.id, id) ? { ...f, put: true } : f)),
});

/** `item` with no file marked accepted, after the relay answered that it lacks a blob (`missing`): each is put again. */
export const putAgain = (item: OutboxItem): OutboxItem => ({
  ...item,
  files: item.files.map(({ put: _, ...f }) => f),
});

/**
 * The item built under `at` and signed with the key `signer`: its counter is the run's next in the
 * epoch, and its incarnation the one it already has. An item already built is returned as it is, so
 * that what is sent again is the identical bytes; once the relay answers that its epoch ended, the
 * caller `rebuild`s it. `no-such-key` when the key is missing, before a counter is taken. `"rollover"` when the run has used 100,000
 * counters in the epoch: nothing is sent, and the caller starts the next epoch (SD 5.7).
 */
export function build(
  platform: Platform,
  run: Run,
  item: OutboxItem,
  at: Where,
  signer: string,
): Result<OutboxItem | "rollover"> {
  if (item.built) return ok(item);
  if (!platform.publicKey(signer).ok) return fail("no-such-key");
  const counter = run.next(at.epoch);
  if (counter === undefined) return ok("rollover");
  const incarnation = item.incarnation ?? at.incarnation;
  const files = item.files.map((f) => ({
    blob: f.id,
    fileKey: f.key,
    size: f.size,
    type: f.type,
    name: f.name,
  }));
  const header = {
    channel: at.channel,
    counter,
    epoch: at.epoch,
    sender: at.sender,
    run: run.id,
    incarnation,
    time: platform.now(),
    type: item.type,
    topic: item.topic,
    closes: item.closes,
    to: item.to,
    re: item.re,
    thread: item.thread,
    name: item.name,
  };
  const signed = sealMessage(platform, at.epochKey, header, { files, content: item.content });
  const signature = platform.sign(signer, signed);
  if (!signature.ok) return signature;
  return ok({ ...item, incarnation, built: { signed, signature: signature.value } });
}

/** The same message for the next epoch, after the relay answered that its epoch is closed or ended: same name, files and incarnation, to be built again. */
export const rebuild = (item: OutboxItem): OutboxItem => ({ ...item, built: undefined });

/**
 * The outbox without the message `h` is a copy of, by name, when `h` is of `sender`'s own device;
 * the same array otherwise. `h` is of a message accepted under 5.6, and an outbox holds one channel's.
 */
export const readBack = (outbox: OutboxItem[], sender: Bytes, h: MessageHeader): OutboxItem[] =>
  bytesEqual(h.sender, sender) ? outbox.filter((i) => !bytesEqual(i.name, h.name)) : outbox;

/** Whether `item` is the start of a prompt's turn: the one start with a `re` (messages design 5). */
export const promptStart = (item: OutboxItem): boolean =>
  rowOf(item) === "started" && item.re !== undefined;

/**
 * The outbox without the starts of prompts, for a restart: such a start belongs to the run that wrote it (SD 5.8). A
 * start no prompt opened is sent, and its turn closed by whoever reads it (messages design 5).
 */
export const dropStarts = (outbox: readonly OutboxItem[]): OutboxItem[] =>
  outbox.filter((i) => !promptStart(i));

/** The `type` of an outbox item that is a deletion, not a message: its `built` holds the deletion's signed bytes and signature, made once (design 3.1). */
export const DELETION_TYPE = 0;

/** The item that keeps a deletion in the outbox under its `name`, signed once and sent as the same bytes (design 3.1). */
export const deletionItem = (name: Bytes, signed: Bytes, signature: Bytes): OutboxItem => ({
  name,
  type: DELETION_TYPE,
  topic: 0,
  closes: false,
  content: "",
  files: [],
  built: { signed, signature },
});

/** The deletion an outbox item holds, from its built bytes; `undefined` for a message. */
export function deletionOf(item: OutboxItem): Deletion | undefined {
  const d =
    item.type === DELETION_TYPE && item.built ? decodeDeletion(item.built.signed) : undefined;
  return d?.ok ? d.value : undefined;
}

/**
 * The outbox without what the deletions read cover, and the items dropped, whose files the caller removes
 * (design 3.6 point 3). One at a time: each message dropped feeds the closure, which may cover the next,
 * and the store keeps its name. A channel's deletion covers a deletion in the outbox as well.
 * `read` is the deletion just read: one the device `self` made leaves too, read back, and is not among the dropped.
 */
export function dropCovered(
  deleted: Pick<Deleted, "covers" | "deleted" | "keep">,
  channel: Bytes,
  self: Bytes,
  outbox: readonly OutboxItem[],
  read?: Pick<Deletion, "signer" | "name">,
): { kept: OutboxItem[]; dropped: OutboxItem[] } {
  const own = !!read && bytesEqual(read.signer, self);
  const kept = outbox.filter(
    (i) => !(own && i.type === DELETION_TYPE && bytesEqual(i.name, read.name)),
  );
  const dropped: OutboxItem[] = [];
  for (;;) {
    // A deletion in the outbox is covered by a channel's deletion read, and by none this device holds and has not read back.
    const at = kept.findIndex((i) =>
      i.type === DELETION_TYPE
        ? deleted.deleted(channel)
        : deleted.covers(channel, { sender: self, name: i.name, re: i.re }, i.thread),
    );
    const [item] = at < 0 ? [] : kept.splice(at, 1);
    if (!item) return { kept, dropped };
    if (item.type !== DELETION_TYPE) deleted.keep(channel, { device: self, name: item.name });
    dropped.push(item);
  }
}

/** The key of a message of `channel` among those a sweep asked a deletion of: a device's names are unique in a channel alone. */
export const sweptKey = (channel: Bytes, m: Reference): string => idKey(channel) + refKey(m);

/**
 * The messages a sweep of `channel` still owes a deletion (design 3.6 point 4): owed by the reading, a target of
 * no deletion in the outbox, and not among the `asked` of this run (`sweptKey`).
 */
export function stillOwed(
  deleted: Pick<Deleted, "has" | "owed">,
  channel: Bytes,
  outbox: readonly OutboxItem[],
  asked: ReadonlySet<string>,
): Reference[] {
  if (!deleted.has(channel)) return [];
  const pending = new Set(outbox.flatMap((i) => deletionOf(i)?.targets ?? []).map(refKey));
  return deleted
    .owed(channel)
    .filter((m) => !pending.has(refKey(m)) && !asked.has(sweptKey(channel, m)));
}

/**
 * The items of `outbox` whose `thread`, or `re` inside their thread (messages design 8), reaches `item` through items
 * of the outbox: what leaves with `item` when the judge's closure drops it, since its name is kept for nothing and a
 * start would no longer find the chain. A deletion names no message.
 */
export function chainedTo(
  outbox: readonly OutboxItem[],
  self: Bytes,
  item: OutboxItem,
): OutboxItem[] {
  const others = outbox.filter((i) => i.type !== DELETION_TYPE && !bytesEqual(i.name, item.name));
  const rows = [item, ...others].map(({ name, re, thread }) => ({
    sender: self,
    name,
    re,
    thread,
  }));
  const own = (sender: Bytes) => bytesEqual(sender, self);
  const chain = new Covered(rows, [{ device: self, name: item.name }], own).members();
  const reached = new Set(chain.map(refKey));
  return others.filter((i) => reached.has(refKey({ device: self, name: i.name })));
}
