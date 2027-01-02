/**
 * The text of an entry (entry design 3): what one device shows and the new one reads, as characters or as a QR, and what is derived
 * from its secret. The relay sees the token, never the secret or the sealing key. The first device's text names no person, and its
 * secret is the relay's enrolment secret, sent to the relay as it is (design 9): nothing is derived from that one.
 */
import { ascii, bytesEqual, concat, decode, need, refuse, Writer } from "./bytes.ts";
import { labelBytes } from "./labels.ts";
import type { Bytes, Platform } from "./platform.ts";

export interface EntryText {
  /** 1 to 255 printable ASCII characters; whether it reads as an address is its reader's (`readAddress`). */
  address: string;
  /** The relay key's id. */
  relay: Bytes;
  person?: Bytes | undefined;
  secret: Bytes;
}

/** `damaged`: a text of an entry cut or changed on its way. */
export type EntryTextRefusal = "not-a-text" | "damaged";

/** A text ends one hour after it was made: the app says so, and the relay drops its record an hour after the last `invite`. */
export const ENTRY_HOUR = 3_600_000;

const VERSION = 1;
const CHECKSUM = 4;
export const MAX_ADDRESS = 255;
// Version, the address behind its length, relay, the person behind its flag, secret, checksum.
const MAX_CHARS = Math.ceil(((1 + 1 + MAX_ADDRESS + 32 + 1 + 32 + 32 + CHECKSUM) * 4) / 3);
const PRINTABLE = /^[!-~]+$/;
const BASE64URL = { alphabet: "base64url" } as const;
const written = (bytes: Bytes) => bytes.toBase64({ ...BASE64URL, omitPadding: true });
const hashOf = (platform: Platform, body: Bytes) =>
  platform.sha256(concat([labelBytes("entry-text"), body]));

function bodyOf({ address, relay, person, secret }: EntryText): Bytes {
  if (address.length > MAX_ADDRESS || !PRINTABLE.test(address))
    throw new RangeError("not an address a text holds");
  const w = new Writer().u8(VERSION).u8(address.length).raw(ascii(address)).b32(relay);
  w.opt(person, (x, id) => x.b32(id));
  return w.b32(secret).bytes();
}

/** The hash of a text: the box's associated data, and part of the code (design 4 and 5). */
export const entryTextHash = (platform: Platform, text: EntryText): Bytes =>
  hashOf(platform, bodyOf(text));

/** The text as characters, in base64url; a value outside its field throws. */
export function encodeEntryText(platform: Platform, text: EntryText): string {
  const body = bodyOf(text);
  return written(concat([body, hashOf(platform, body).subarray(0, CHECKSUM)]));
}

/** What a pasted or scanned text holds. */
export function decodeEntryText(
  platform: Platform,
  pasted: string,
): { ok: true; value: EntryText } | { ok: false; error: EntryTextRefusal } {
  const no = (error: EntryTextRefusal) => ({ ok: false, error }) as const;
  const text = pasted.trim();
  // Refused by its length before any work: a pasted text of megabytes is not scanned.
  if (text.length > MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(text)) return no("not-a-text");
  // One character over a multiple of 4 holds no whole byte: what is left of a cut one.
  const bytes = Uint8Array.fromBase64(text.length % 4 === 1 ? text.slice(0, -1) : text, BASE64URL);
  if (bytes[0] !== VERSION) return no("not-a-text");
  const body = bytes.subarray(0, Math.max(0, bytes.length - CHECKSUM));
  if (
    written(bytes) !== text || // one value, one string
    !bytesEqual(hashOf(platform, body).subarray(0, CHECKSUM), bytes.subarray(body.length))
  )
    return no("damaged");
  const read = decode(body, (r): EntryText => {
    r.u8();
    const address = String.fromCharCode(...r.raw(r.u8()));
    if (!PRINTABLE.test(address)) refuse();
    const relay = r.b32();
    const person = r.opt((x) => x.b32());
    return { address, relay, person, secret: r.b32() };
  });
  return read.ok ? read : no("not-a-text");
}

const derived = (platform: Platform, secret: Bytes, label: "entry-token" | "entry-seal") =>
  platform.hkdf(need(secret, 32), labelBytes(label), 32);

/** The token of a text, which the new device knocks with. */
export const entryToken = (platform: Platform, secret: Bytes): Bytes =>
  derived(platform, secret, "entry-token");

/** The key of a text's box, which never travels. */
export const entrySealingKey = (platform: Platform, secret: Bytes): Bytes =>
  derived(platform, secret, "entry-seal");

/** The token's hash: what `invite` says and a record of the relay holds. */
export const entryTokenHash = (platform: Platform, token: Bytes): Bytes =>
  platform.sha256(concat([labelBytes("entry-record"), token]));
