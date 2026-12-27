/**
 * The push of a notification to a phone (push design 4 and 5): the registration a phone writes in its
 * kind 16, and the envelope a bot seals to the phone's push key and signs, which only that phone
 * opens. The relay and Apple carry the envelope and read nothing of it.
 */

import {
  bytesEqual,
  concat,
  decode,
  hexBytes,
  isBytes,
  isPublicKey,
  isRecord,
  noBytes,
  type Reader,
  readRef,
  refuse,
  toHex,
  utf8Length,
  utf8Prefix,
  Writer,
  writeRef,
} from "./bytes.ts";
import { SEAL_OVERHEAD } from "./files.ts";
import { labelBytes } from "./labels.ts";
import type { Reference } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

/** The most bytes of an APNs device token, whose length Apple does not fix. */
export const PUSH_TOKEN_MAX = 256;
/** Apple's two services, in the order of their codes in a `ring` from 1. */
export const PUSH_ENVIRONMENTS = ["sandbox", "production"] as const;
export type PushEnvironment = (typeof PUSH_ENVIRONMENTS)[number];

/** Where and to what key a phone's notifications are sent (push design 5). */
export interface PushRegistration {
  token: Bytes;
  environment: PushEnvironment;
  /** The app's bundle identifier. */
  topic: string;
  /** The public half of the key pair made for push alone. */
  key: Bytes;
}

/** Whether `value` may be a device token: 1 to 256 bytes. */
export const isPushToken = (value: unknown): value is Bytes =>
  isBytes(value) && value.length >= 1 && value.length <= PUSH_TOKEN_MAX;
/** Whether `value` may be a topic: 1 to 255 of the characters of a bundle identifier. */
export const isPushTopic = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9.-]{1,255}$/.test(value);
const isEnvironment = (value: unknown): value is PushEnvironment =>
  (PUSH_ENVIRONMENTS as readonly unknown[]).includes(value);

/** The registration the `push` field of a name message holds, or `undefined` for none and for one that does not read; a field it does not know is ignored. */
export function readPushRegistration(value: unknown): PushRegistration | undefined {
  if (!isRecord(value)) return undefined;
  const { environment, topic } = value;
  const [token, key] = [hexBytes(value.token), hexBytes(value.key)];
  if (
    !isPushToken(token) ||
    !isPublicKey(key) ||
    !isEnvironment(environment) ||
    !isPushTopic(topic)
  )
    return undefined;
  return { token, environment, topic, key };
}

/** The `push` field of a name message: token and key in hex; a value `readPushRegistration` would not read throws. */
export function pushRegistrationJson(r: PushRegistration): Record<string, string> {
  const { token, environment, topic, key } = r;
  if (
    !isPushToken(token) ||
    !isPublicKey(key) ||
    !isEnvironment(environment) ||
    !isPushTopic(topic)
  )
    throw new RangeError("a push registration that does not read");
  return { token: toHex(token), environment, topic, key: toHex(key) };
}

/** What a phone's notification says, composed by the bot (push design 4.1): the names of the bot and the channel are the phone's to add. */
export interface PushNote {
  channel: Bytes;
  /** The root of the thread. */
  thread: Reference;
  /** The name of the request that waits, a message of the bot that signs the envelope; absent for work done. */
  request?: Bytes | undefined;
  title: string;
  /** Empty for none. */
  chip: string;
  body: string;
}

/** The most bytes of a note's plaintext (push design 5): Apple's payload is at most 4,096. */
export const PUSH_NOTE_MAX = 2048;
const TITLE_MAX = 256; // bytes: more than a lock screen draws, so that the body keeps its room
const CHIP_MAX = 64;
/** The most bytes of an envelope: its label, the phone's id, HPKE's `enc`, the sealed note with its length, the bot's id and the signature. */
export const PUSH_ENVELOPE_MAX =
  labelBytes("push").length + 32 + 65 + 4 + PUSH_NOTE_MAX + SEAL_OVERHEAD + 32 + 64;

/** Whether `value` has an envelope's size: 1 byte to `PUSH_ENVELOPE_MAX`. */
export const isPushEnvelope = (value: unknown): value is Bytes =>
  isBytes(value) && value.length >= 1 && value.length <= PUSH_ENVELOPE_MAX;

const writeNote = (platform: Platform, note: PushNote): Bytes =>
  writeRef(new Writer().b32(note.channel), note.thread)
    .opt(note.request, (w, name) => w.b16(name))
    .var(platform.utf8Encode(note.title))
    .var(platform.utf8Encode(note.chip))
    .var(platform.utf8Encode(note.body))
    .bytes();

/**
 * The note that is sent for a composed one: its title cut to 256 bytes and its chip to 64, and, when
 * the whole does not fit, its body cut at a whole code point.
 */
export function fitPushNote(platform: Platform, draft: PushNote): PushNote {
  const [title, chip] = [utf8Prefix(draft.title, TITLE_MAX), utf8Prefix(draft.chip, CHIP_MAX)];
  const head = { ...draft, title, chip };
  const room = PUSH_NOTE_MAX - writeNote(platform, { ...head, body: "" }).length;
  return { ...head, body: utf8Prefix(draft.body, room) };
}

/** A note's plaintext, built by hand from its fields; a note `decodePushNote` would refuse throws. */
export function encodePushNote(platform: Platform, note: PushNote): Bytes {
  if (utf8Length(note.title) > TITLE_MAX || utf8Length(note.chip) > CHIP_MAX)
    throw new RangeError("a title or a chip past its limit");
  const out = writeNote(platform, note);
  if (out.length > PUSH_NOTE_MAX) throw new RangeError("a note past its limit");
  return out;
}

/** Reads a note's plaintext; a length past a limit and text that is not UTF-8 are refused. */
export function decodePushNote(platform: Platform, bytes: Bytes): Result<PushNote> {
  if (!isBytes(bytes) || bytes.length > PUSH_NOTE_MAX) return fail("bad-input");
  const text = (r: Reader, max: number): string => {
    const raw = r.var();
    if (raw.length > max) refuse();
    const decoded = platform.utf8Decode(raw);
    return decoded.ok ? decoded.value : refuse();
  };
  return decode(bytes, (r) => {
    const channel = r.b32();
    const thread = readRef(r);
    const request = r.opt((x) => x.b16());
    const title = text(r, TITLE_MAX);
    const chip = text(r, CHIP_MAX);
    const body = text(r, PUSH_NOTE_MAX);
    return { channel, thread, ...(request && { request }), title, chip, body };
  });
}

/** The HPKE `info` of a note's seal: its label, the phone and the bot. */
export const pushSealInfo = (phone: Bytes, bot: Bytes): Bytes =>
  new Writer().label("push-seal").b32(phone).b32(bot).bytes();

/**
 * The envelope of a draft for one phone: the fitted note sealed to the phone's push key, under the
 * phone's and the bot's ids, then signed by the bot. The bytes are the signed ones (label, phone,
 * `enc`, sealed note, bot) and the signature after them.
 */
export function sealPush(
  platform: Platform,
  bot: { id: Bytes; sign: string },
  phone: { id: Bytes; key: Bytes },
  draft: PushNote,
): Result<Bytes> {
  const note = encodePushNote(platform, fitPushNote(platform, draft));
  const seal = platform.hpkeSeal(phone.key, pushSealInfo(phone.id, bot.id), noBytes(), note);
  if (!seal.ok) return seal;
  const signed = new Writer()
    .label("push")
    .b32(phone.id)
    .pk(seal.value.enc)
    .var(seal.value.sealed)
    .b32(bot.id)
    .bytes();
  const signature = platform.sign(bot.sign, signed);
  return signature.ok ? ok(concat([signed, signature.value])) : signature;
}

function readEnvelope(envelope: Bytes) {
  if (!isPushEnvelope(envelope)) return fail("bad-input");
  return decode(envelope, (r) => {
    r.label("push");
    const phone = r.b32();
    const enc = r.pk();
    const sealed = r.var();
    const bot = r.b32();
    return { phone, enc, sealed, bot, signature: r.sig() };
  });
}

/** Whom an envelope says it is for and from: what a phone looks its keys up by. Nothing of it is to be trusted before `openPush`. */
export function pushAddress(envelope: Bytes): Result<{ phone: Bytes; bot: Bytes }> {
  const read = readEnvelope(envelope);
  return read.ok ? ok({ phone: read.value.phone, bot: read.value.bot }) : read;
}

/**
 * The note of an envelope on the phone `phone`, from `bot`, a bot the phone knows: the envelope names
 * both, the bot's signature verifies, and the seal opens with the push key held under `name`. Any
 * other envelope is one failure that says no more.
 */
export function openPush(
  platform: Platform,
  name: string,
  phone: Bytes,
  bot: { id: Bytes; signing: Bytes },
  envelope: Bytes,
): Result<PushNote> {
  const read = readEnvelope(envelope);
  if (!read.ok) return fail("open-failed");
  const { value: e } = read;
  if (!bytesEqual(e.phone, phone) || !bytesEqual(e.bot, bot.id)) return fail("open-failed");
  const signed = envelope.subarray(0, envelope.length - e.signature.length);
  if (!platform.verify(bot.signing, signed, e.signature)) return fail("open-failed");
  const opened = platform.hpkeOpen(name, e.enc, pushSealInfo(phone, bot.id), noBytes(), e.sealed);
  if (!opened.ok) return fail("open-failed");
  const note = decodePushNote(platform, opened.value);
  return note.ok ? note : fail("open-failed");
}
