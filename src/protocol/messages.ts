import {
  bytesEqual,
  decode,
  isSignature,
  type Reader,
  readRef,
  refuse,
  sized,
  Writer,
  writeRef,
} from "./bytes.ts";
import { type DeviceKeys, idKey, type LoggedEntry, logOf, writersOf } from "./device-log.ts";
import type { LoggedEpoch } from "./epochs.ts";
import { signedId } from "./ids.ts";
import { type ItemHead, type RowRule, rowRule } from "./items.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, type Result } from "./result.ts";

/** A message named by its sender and its name: `re` and `thread` of a header. */
export interface Reference {
  device: Bytes;
  name: Bytes;
}

/** A message's header (design 6.4): in clear, and the additional data of its body. */
export interface MessageHeader extends ItemHead {
  channel: Bytes;
  counter: number;
  epoch: Bytes;
  sender: Bytes;
  run: Bytes;
  incarnation: Bytes;
  time: number;
  to?: Bytes | undefined;
  re?: Reference | undefined;
  /** The root of the thread the message is in, a message of the same channel (paged-history design 4.7); a root and a message outside any thread carry none. */
  thread?: Reference | undefined;
  blobs: Bytes[];
  name: Bytes;
}

/** A file of a body: the blob's id, the key that opens it, its size, its type and its name. */
export interface MessageFile {
  blob: Bytes;
  fileKey: Bytes;
  size: number;
  type: string;
  name: string;
}

/** The body, once opened: its files, then the seam's JSON as UTF-8 text. */
export interface MessageBody {
  files: MessageFile[];
  content: string;
}

/** What is signed, minus the label: the header and the sealed body. */
export interface Message {
  header: MessageHeader;
  ciphertext: Bytes;
}

/** Why a message may not be shown: `decode` is the structure, then security design 5.6's conditions and the table's (`RowRule`). */
export type MessageRule =
  "decode" | "epoch" | "heads" | "sender" | "signature" | "counter" | RowRule;
export type MessageVerdict =
  { ok: true; value: { message: Message; id: Bytes } } | { ok: false; rule: MessageRule };
/** `relayChecker`'s: an accepted message with the kind of the device that signed it, which the table's check reads. */
export type SenderVerdict =
  | { ok: true; value: { message: Message; id: Bytes }; by: DeviceKeys["kind"] }
  | { ok: false; rule: MessageRule };

/** A sender never seals past this many messages in an epoch (SD 5.7). */
export const MAX_COUNTER = 100_000;
// The header's fields in the groups that a file of the copy writes apart (`copy-format.ts`): what the messages of one turn
// share, which is the channel, the source and the kind, and what each message has of its own. The counter and the time sit
// between the groups in the header.

/** Writes the epoch, the sender and the run a message is from, in the header's order. */
export const writeSource = (
  w: Writer,
  h: Pick<MessageHeader, "epoch" | "sender" | "run" | "incarnation">,
): Writer => w.b32(h.epoch).b32(h.sender).b16(h.run).b16(h.incarnation);
/** Reads what `writeSource` wrote. */
export const readSource = (r: Reader) => ({
  epoch: r.b32(),
  sender: r.b32(),
  run: r.b16(),
  incarnation: r.b16(),
});

/** Writes what a message is and what it answers, in the header's order. */
export const writeKind = (
  w: Writer,
  h: Pick<MessageHeader, "type" | "topic" | "closes" | "to" | "re" | "thread">,
): Writer =>
  w
    .u8(h.type)
    .u8(h.topic)
    .u8(h.closes ? 1 : 0)
    .opt(h.to, (x, v) => x.b32(v))
    .opt(h.re, writeRef)
    .opt(h.thread, writeRef);
/** Reads what `writeKind` wrote. */
export const readKind = (r: Reader) => ({
  type: r.u8(),
  topic: r.u8(),
  closes: readBit(r),
  to: r.opt((x) => x.b32()),
  re: r.opt(readRef),
  thread: r.opt(readRef),
});

/** Writes a message's counter; 0 throws. */
export function writeCounter(w: Writer, counter: number): Writer {
  if (counter < 1) throw new RangeError("a counter starts at 1");
  return w.u32(counter);
}
/** Reads what `writeCounter` wrote; 0 refuses. */
export const readCounter = (r: Reader): number => {
  const counter = r.u32();
  return counter < 1 ? refuse() : counter;
};

/** Writes the blobs a message names, as a set. */
export const writeBlobs = (w: Writer, blobs: readonly Bytes[]): Writer =>
  w.set(
    blobs,
    (b) => b,
    (x, b) => x.b32(b),
  );
/** Reads what `writeBlobs` wrote. */
export const readBlobs = (r: Reader): Bytes[] =>
  r.set(
    (x) => x.b32(),
    (b) => b,
  );

/** The header's bytes; a counter of 0 throws, and a `type` or a `topic` past one byte. Which header an item of the table has is the writer's and the reader's to check (`rowRule`). */
export function encodeHeader(h: MessageHeader): Bytes {
  const w = new Writer().b32(h.channel);
  writeSource(writeCounter(w, h.counter), h).u64(h.time);
  return writeBlobs(writeKind(w, h), h.blobs).b16(h.name).bytes();
}

/** A `u8` that is 0 or 1; any other refuses. */
export const readBit = (r: Reader): boolean => {
  const bit = r.u8();
  return bit > 1 ? refuse() : bit === 1;
};

/** Reads what `encodeHeader` wrote, inside a structure that holds headers. */
export function readHeader(r: Reader): MessageHeader {
  return {
    channel: r.b32(),
    counter: readCounter(r),
    ...readSource(r),
    time: r.u64(),
    ...readKind(r),
    blobs: readBlobs(r),
    name: r.b16(),
  };
}

/** Reads a header; a `closes` that is neither 0 nor 1 and a counter of 0 are refused, and no `type` or `topic` is. */
export const decodeHeader = (bytes: Bytes): Result<MessageHeader> => decode(bytes, readHeader);

/** The signed bytes of a message, label first, signature excluded. */
export const encodeMessage = (m: Message): Bytes =>
  new Writer().label("message").raw(encodeHeader(m.header)).var(m.ciphertext).bytes();

/** Reads signed bytes; the header is the additional data of the body, so it is not kept apart. */
export const decodeMessage = (signed: Bytes): Result<Message> =>
  decode(signed, (r) => {
    r.label("message");
    return { header: readHeader(r), ciphertext: r.var() };
  });

/** The body's bytes; the files are written sorted by blob, as the header lists them. */
export const encodeBody = (platform: Platform, b: MessageBody): Bytes =>
  new Writer()
    .set(
      b.files,
      (f) => f.blob,
      (w, f) =>
        w
          .b32(f.blob)
          .b32(f.fileKey)
          .u64(f.size)
          .var(platform.utf8Encode(f.type))
          .var(platform.utf8Encode(f.name)),
    )
    .var(platform.utf8Encode(b.content))
    .bytes();

/** Reads a body; text that is not UTF-8 is refused. The order of the files is `openMessage`'s to check. */
export function decodeBody(platform: Platform, bytes: Bytes): Result<MessageBody> {
  const text = (r: Reader) => {
    const decoded = platform.utf8Decode(r.var());
    return decoded.ok ? decoded.value : refuse();
  };
  return decode(bytes, (r) => ({
    files: r.list((x) => ({
      blob: x.b32(),
      fileKey: x.b32(),
      size: x.u64(),
      type: text(x),
      name: text(x),
    })),
    content: text(r),
  }));
}

/** HKDF of the epoch key under the sender label, the channel, the epoch, the sender and its run. */
export function senderKey(
  platform: Platform,
  epochKey: Bytes,
  h: Pick<MessageHeader, "channel" | "epoch" | "sender" | "run">,
): Bytes {
  if (!sized(epochKey, 32)) throw new RangeError("an epoch key is 32 bytes");
  const info = new Writer().label("sender").b32(h.channel).b32(h.epoch).b32(h.sender).b16(h.run);
  return platform.hkdf(epochKey, info.bytes(), 32);
}
const nonceOf = (counter: number): Bytes =>
  new Writer().raw(new Uint8Array(8)).u32(counter).bytes();

/**
 * The signed bytes of a message whose body is sealed under the sender key; the caller signs them.
 * The header lists the body's files, so the two cannot differ. The counter is the caller's: it
 * lives in memory, starts at 1 in each run and epoch, and is never used twice (crypto.md 1).
 */
export function sealMessage(
  platform: Platform,
  epochKey: Bytes,
  h: Omit<MessageHeader, "blobs">,
  body: MessageBody,
): Bytes {
  if (h.counter > MAX_COUNTER) throw new RangeError("a sender seals 100,000 messages at most");
  const header = { ...h, blobs: body.files.map((f) => f.blob) };
  const aad = encodeHeader(header);
  const ciphertext = platform.aesGcmSeal(
    senderKey(platform, epochKey, header),
    nonceOf(h.counter),
    aad,
    encodeBody(platform, body),
  );
  return encodeMessage({ header, ciphertext });
}

/**
 * Opens a message a check gave back. Any failure is `open-failed`, and says no more: the tag, a
 * body that does not read, and files that are not the header's blobs in the header's order.
 */
export function openMessage(platform: Platform, epochKey: Bytes, m: Message): Result<MessageBody> {
  if (!sized(epochKey, 32)) return fail("open-failed");
  const opened = platform.aesGcmOpen(
    senderKey(platform, epochKey, m.header),
    nonceOf(m.header.counter),
    encodeHeader(m.header),
    m.ciphertext,
  );
  const body = opened.ok ? decodeBody(platform, opened.value) : undefined;
  const same =
    body?.ok &&
    body.value.files.length === m.header.blobs.length &&
    body.value.files.every((f, i) => bytesEqual(f.blob, m.header.blobs[i] as Bytes));
  return same ? body : fail("open-failed");
}

/** Who writes in `epoch`, with their keys, at a place where each member's log held `length` entries (`writersOf`); `undefined` when a member's log is missing or does not hold the generation the epoch names. */
function writersIn(
  platform: Platform,
  epoch: LoggedEpoch,
  devices: readonly (readonly LoggedEntry[])[],
  length?: number,
): Map<string, DeviceKeys> | undefined {
  const writers = new Map<string, DeviceKeys>();
  for (const seal of epoch.entry.seals) {
    const log = logOf(devices, seal.person);
    const own = log && writersOf(platform, log, seal.generation, length);
    if (!own) return undefined;
    for (const [id, d] of own) writers.set(id, d);
  }
  return writers;
}

/** The kind of `sender`'s device if it wrote under `epoch`, wherever the message is placed (`writersIn`); `undefined` for any other. */
export function senderKind(
  platform: Platform,
  epoch: LoggedEpoch,
  devices: readonly (readonly LoggedEntry[])[],
  sender: Bytes,
): DeviceKeys["kind"] | undefined {
  return writersIn(platform, epoch, devices)?.get(idKey(sender))?.kind;
}

// The rules that read the draft and its channel alone.
const OWN_RULES: readonly MessageRule[] = ["writer", "class", "to", "closes", "thread", "re"];

/** Whether the check refuses by one of them: the refusal is then the sender's own, never the relay's (SD 4, I3). */
export function refusedAsOwn(verdict: MessageVerdict): boolean {
  return !verdict.ok && OWN_RULES.includes(verdict.rule);
}

/**
 * The check of a message both the relay and a reader make (security design 5.6, conditions 2 and 3;
 * messages design 8), built once for `epochs` and the device logs `devices`. A caller builds a new one
 * when an epoch is added; the logs it passed may be appended to meanwhile, since each call reads them.
 * The epoch is one of `epochs` and of the message's channel, and each member's log holds the generation
 * it names; the sender is a device active in its person's log, at the message's place, under that
 * generation (keys design 5), whose signature verifies with its message key (a bot) or its signing key
 * (an app); `length` is how many entries each log held at that place, the end of the generation when not
 * given; the counter is at most 100,000; and `to` is a bot that may write too. It reads neither `type`
 * nor `topic`. Holding the epoch's key (condition 1) is `openMessage`'s; a counter seen before
 * (condition 4) is the reader's.
 */
export function relayChecker(
  platform: Platform,
  epochs: readonly LoggedEpoch[],
  devices: readonly (readonly LoggedEntry[])[],
): (signed: Bytes, signature: Bytes, length?: number) => SenderVerdict {
  const held = new Map(epochs.map((e) => [idKey(e.id), e]));
  return (signed, signature, length) => {
    const refused = (rule: MessageRule): SenderVerdict => ({ ok: false, rule });
    const decoded = decodeMessage(signed);
    if (!decoded.ok) return refused("decode");
    const { header: h } = decoded.value;
    const epoch = held.get(idKey(h.epoch));
    if (!epoch || !bytesEqual(epoch.entry.channel, h.channel)) return refused("epoch");
    const writers = writersIn(platform, epoch, devices, length);
    if (!writers) return refused("heads");
    const device = (id: Bytes) => writers.get(idKey(id));
    const sender = device(h.sender);
    if (!sender) return refused("sender");
    if (
      !isSignature(signature) ||
      !platform.verify(sender.message ?? sender.signing, signed, signature)
    )
      return refused("signature");
    if (h.counter > MAX_COUNTER) return refused("counter");
    if (h.to && device(h.to)?.kind !== "bot") return refused("to");
    const value = { message: decoded.value, id: signedId(platform, signed) };
    return { ok: true, value, by: sender.kind };
  };
}

/**
 * The check of a received message by an app or a bot: `relayChecker`'s, then the row of the table its
 * header names (`rowRule`): who writes it, the class of its channel (`space` is whether that is a
 * person's space), `to`, `closes`, `thread` and what `re` names. A `type` or a `topic` with no row is
 * taken, and no reader acts on it (messages design 11).
 */
export function messageChecker(
  platform: Platform,
  epochs: readonly LoggedEpoch[],
  devices: readonly (readonly LoggedEntry[])[],
  space: boolean,
): (signed: Bytes, signature: Bytes, length?: number) => MessageVerdict {
  const sent = relayChecker(platform, epochs, devices);
  return (signed, signature, length) => {
    const v = sent(signed, signature, length);
    if (!v.ok) return v;
    const rule = rowRule(v.value.message.header, v.by, space);
    return rule ? { ok: false, rule } : { ok: true, value: v.value };
  };
}
