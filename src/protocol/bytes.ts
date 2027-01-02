/// <reference lib="es2026.typedarrays" />
import { type LabelName, labelBytes } from "./labels.ts";
import type { Reference } from "./messages.ts";
import type { Bytes } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

const MAX_U64 = Number.MAX_SAFE_INTEGER;

/** No bytes. A call, since this file keeps nothing at module level: the app's reading model loads it. */
export const noBytes = () => new Uint8Array(0);

/** The nonce of an AES-GCM key that encrypts once (crypto.md 1): a call, as `noBytes`. */
export const zeroNonce = () => new Uint8Array(12);

/** Whether `value` is a `Uint8Array`, without `instanceof` (design 2.3: realms differ). */
export const isBytes = (value: unknown): value is Bytes =>
  ArrayBuffer.isView(value) &&
  (value as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT === 1 &&
  Object.prototype.toString.call(value) === "[object Uint8Array]";

/** The same memory as a plain `Uint8Array`, whose `slice` copies: a Node Buffer's own gives a view of memory that its owner may reuse. */
export const plainView = (bytes: Bytes): Bytes =>
  new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);

/** Whether `value` is exactly `length` bytes. */
export const sized = (value: unknown, length: number): value is Bytes =>
  isBytes(value) && value.length === length;

/** `value` as bytes of exactly `length`; anything else is a fault of the caller. */
export function need(value: unknown, length: number): Bytes {
  if (!sized(value, length)) throw new RangeError(`expected ${length} bytes`);
  return value;
}

/** Whether `value` has a public key's form: 65 bytes starting with 0x04 (the platform refuses a point off the curve). */
export const isPublicKey = (value: unknown): value is Bytes => sized(value, 65) && value[0] === 4;

function publicKey(value: unknown): Bytes {
  const bytes = need(value, 65);
  if (!isPublicKey(bytes)) throw new RangeError("a public key starts with 0x04");
  return bytes;
}

/** The lengths of the public keys and signatures: ML-DSA-65's, the hybrid seal's (ML-KEM-768 then P-256) and its `enc`, P-256's. */
export const SIGNING_KEY = 1952;
export const RECEIVING_KEY = 1249;
/** ML-KEM's part of a receiving key: its P-256 point follows it. */
export const KEM_KEY = 1184;
export const HYBRID_ENC = 1153;
export const MLDSA_SIGNATURE = 3309;
export const P256_SIGNATURE = 64;

/** Whether `value` has a signature's length: ML-DSA-65's or P-256's. The platform takes each only for a key of its kind. */
export const isSignature = (value: unknown): value is Bytes =>
  sized(value, MLDSA_SIGNATURE) || sized(value, P256_SIGNATURE);

/** An unsigned integer of `size` bytes, big-endian, below 2^53: RFC 9180's `I2OSP`. */
export function uint(value: number, size: number): Bytes {
  const limit = size >= 7 ? MAX_U64 : 2 ** (8 * size) - 1;
  if (!Number.isInteger(value) || value < 0 || value > limit) throw new RangeError("out of range");
  const out = new Uint8Array(size);
  for (let rest = value, i = size - 1; i >= 0; i--, rest = Math.floor(rest / 256))
    out[i] = rest % 256;
  return out;
}

/** Builds signed bytes field by field (design 4); a value outside its field throws. */
export class Writer {
  #chunks: Bytes[] = [];

  /** Appends bytes as they are. */
  raw(bytes: Bytes): this {
    if (!isBytes(bytes)) throw new TypeError("not bytes");
    this.#chunks.push(Uint8Array.from(bytes));
    return this;
  }
  /** `L(...)` of a label of the table (labels.ts), as its bytes. */
  label(name: LabelName): this {
    return this.raw(labelBytes(name));
  }
  u8 = (value: number): this => this.#uint(value, 1);
  u16 = (value: number): this => this.#uint(value, 2);
  u32 = (value: number): this => this.#uint(value, 4);
  /** A `u64`, at most 2^53 - 1. */
  u64 = (value: number): this => this.#uint(value, 8);
  b16 = (bytes: Bytes): this => this.raw(need(bytes, 16));
  b32 = (bytes: Bytes): this => this.raw(need(bytes, 32));
  /** `PK`: 65 bytes starting with 0x04. */
  pk(bytes: Bytes): this {
    return this.raw(publicKey(bytes));
  }
  signingKey = (bytes: Bytes): this => this.raw(need(bytes, SIGNING_KEY));
  receivingKey = (bytes: Bytes): this => this.raw(need(bytes, RECEIVING_KEY));
  /** A proof of possession inside signed bytes: an ML-DSA-65 signature. */
  proof = (bytes: Bytes): this => this.raw(need(bytes, MLDSA_SIGNATURE));
  /** `SIG`: a signature as a frame and the relay's files carry it, `var` of one of the two lengths. */
  sig = (bytes: Bytes): this => {
    if (!isSignature(bytes)) throw new RangeError("not a signature");
    return this.var(bytes);
  };
  /** `opt(x)`: 0x00 for `undefined`, else 0x01 and what `write` appends. */
  opt<T>(value: T | undefined, write: (w: Writer, x: T) => void): this {
    if (value === undefined) return this.u8(0);
    this.u8(1);
    write(this, value);
    return this;
  }
  /** `var(x)`: `u32` length, then the bytes. */
  var(bytes: Bytes): this {
    if (!isBytes(bytes)) throw new TypeError("not bytes");
    return this.u32(bytes.length).raw(bytes);
  }
  /** `list(x...)`: `u32` count, then the items. */
  list<T>(items: readonly T[], write: (w: Writer, x: T) => void): this {
    this.u32(items.length);
    for (const item of items) write(this, item);
    return this;
  }
  /** `set(x...)`: a list sorted strictly by `idOf`, as unsigned bytes; an id twice throws. */
  set<T>(items: readonly T[], idOf: (x: T) => Bytes, write: (w: Writer, x: T) => void): this {
    const sorted = items
      .map((item) => ({ item, id: idOf(item) }))
      .sort((a, b) => compare(a.id, b.id));
    for (let i = 1; i < sorted.length; i++)
      if (compare((sorted[i - 1] as { id: Bytes }).id, (sorted[i] as { id: Bytes }).id) === 0)
        throw new RangeError("an id twice in a set");
    return this.list(sorted, (w, x) => write(w, x.item));
  }
  /** The bytes written so far after their count, as `var` writes them; copied once. */
  counted(): Bytes {
    const out = concat([new Uint8Array(4), ...this.#chunks]);
    out.set(uint(out.length - 4, 4));
    return out;
  }
  /** The bytes written so far. */
  bytes(): Bytes {
    return concat(this.#chunks);
  }

  #uint(value: number, size: number): this {
    return this.raw(uint(value, size));
  }
}

/** Unsigned byte order; a shorter prefix sorts first. */
function compare(a: Bytes, b: Bytes): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

/** The parts one after another, in memory of their own; no other copy of them is made. */
export function concat(parts: readonly Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The bytes of a text whose every character is one byte: ASCII, or an `idKey`. */
export const ascii = (text: string): Bytes => Uint8Array.from(text, (c) => c.charCodeAt(0));

/** The bytes of a text of hex digits, two a byte; the caller checks the text. */
export const fromHex = (hex = ""): Bytes =>
  Uint8Array.from({ length: hex.length / 2 }, (_, i) =>
    Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16),
  );

/** The bytes of a value that is lowercase hex, two digits a byte; `undefined` for any other value. */
export const hexBytes = (value: unknown): Bytes | undefined =>
  typeof value === "string" && value.length % 2 === 0 && /^[0-9a-f]*$/.test(value)
    ? fromHex(value)
    : undefined;

/**
 * The bytes of `text` in UTF-8, counted by hand with none made: the protocol uses no text API of an engine. A lone surrogate counts
 * 3, as the U+FFFD an encoder writes for it.
 */
export function utf8Length(text: string): number {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit >= 0xd800 && unit < 0xdc00 && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      length += 4;
      i++;
    } else length += 3;
  }
  return length;
}

/** `text`, or its longest start of whole code points that takes `max` bytes of UTF-8 at most. */
export function utf8Prefix(text: string, max: number): string {
  let [end, size] = [0, 0];
  for (const point of text) {
    size += utf8Length(point);
    if (size > max) return text.slice(0, end);
    end += point.length;
  }
  return text;
}

/** Whether two byte strings hold the same bytes. */
export const bytesEqual = (a: Bytes, b: Bytes): boolean => compare(a, b) === 0;

// A sentinel, not an Error: the catch below tells it from a fault by identity, with no instanceof.
const REFUSED = Object.freeze({});
/** Refuses the whole `decode` it runs inside: for a value a field's type holds but its structure does not allow. */
export function refuse(): never {
  throw REFUSED;
}

/** Reads what `Writer` wrote; each method refuses by failing the whole `decode`. */
export class Reader {
  #bytes: Bytes;
  #at = 0;
  constructor(bytes: Bytes) {
    this.#bytes = bytes;
  }

  /** Takes `length` bytes; a length past the end refuses. */
  raw(length: number): Bytes {
    if (this.#at + length > this.#bytes.length) refuse();
    const out = this.#bytes.slice(this.#at, this.#at + length);
    this.#at += length;
    return out;
  }
  /** Takes `L(expected)`; any other bytes refuse. */
  label(expected: LabelName): void {
    const want = labelBytes(expected);
    if (compare(this.raw(want.length), want) !== 0) refuse();
  }
  u8 = (): number => this.#uint(1);
  u16 = (): number => this.#uint(2);
  u32 = (): number => this.#uint(4);
  /** A `u64`; one past 2^53 - 1 refuses. */
  u64 = (): number => this.#uint(8);
  b16 = (): Bytes => this.raw(16);
  b32 = (): Bytes => this.raw(32);
  /** `PK`: 65 bytes; a first byte other than 4 refuses. */
  pk(): Bytes {
    const key = this.raw(65);
    if (!isPublicKey(key)) refuse();
    return key;
  }
  signingKey = (): Bytes => this.raw(SIGNING_KEY);
  receivingKey = (): Bytes => this.raw(RECEIVING_KEY);
  proof = (): Bytes => this.raw(MLDSA_SIGNATURE);
  sig = (): Bytes => {
    const bytes = this.var();
    return isSignature(bytes) ? bytes : refuse();
  };
  /** `opt`: a byte other than 0 or 1 refuses. */
  opt<T>(read: (r: Reader) => T): T | undefined {
    const flag = this.u8();
    if (flag > 1) refuse();
    return flag === 0 ? undefined : read(this);
  }
  var(): Bytes {
    return this.raw(this.u32());
  }
  /** `list`: a count above the bytes left refuses, since every item takes a byte at least. */
  list<T>(read: (r: Reader) => T): T[] {
    const count = this.u32();
    if (count > this.#bytes.length - this.#at) refuse();
    return Array.from({ length: count }, () => read(this));
  }
  /** `set`: ids not strictly ascending refuse, an id twice included. */
  set<T>(read: (r: Reader) => T, idOf: (x: T) => Bytes): T[] {
    const items = this.list(read);
    const ids = items.map(idOf);
    for (let i = 1; i < ids.length; i++)
      if (compare(ids[i - 1] as Bytes, ids[i] as Bytes) >= 0) refuse();
    return items;
  }

  /** Whether every byte was read. */
  done(): boolean {
    return this.#at === this.#bytes.length;
  }

  #uint(size: number): number {
    let value = 0;
    for (const b of this.raw(size)) value = value * 256 + b;
    if (value > MAX_U64) refuse();
    return value;
  }
}

/** A message named by its sender and its name, as every structure writes it: the device, then the name. */
export const writeRef = (w: Writer, ref: Reference): Writer => w.b32(ref.device).b16(ref.name);
/** Reads what `writeRef` wrote. */
export const readRef = (r: Reader): Reference => ({ device: r.b32(), name: r.b16() });

/** Reads all of `bytes` with `read`; a refusal or a byte left over is a failure, never a throw. */
export function decode<T>(bytes: Bytes, read: (r: Reader) => T): Result<T> {
  if (!isBytes(bytes)) return fail("bad-input");
  try {
    const reader = new Reader(plainView(bytes)); // what it takes is a copy
    const value = read(reader);
    return reader.done() ? ok(value) : fail("bad-input");
  } catch (error) {
    if (error === REFUSED) return fail("bad-input");
    throw error;
  }
}

/** The lowercase hex text of `bytes`. */
export const toHex = (bytes: Uint8Array): string => bytes.toHex();

/** Whether `value` is a number of things, or an instant in milliseconds: a whole number from 0 that a double holds exactly. */
export const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** A JSON number: finite, and no boolean. */
export const jsonNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Whether `value` is a JSON object: not null, not a list. The package imports its own files alone, so `src/values.ts` holds the same for the rest. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON object `text` holds; `undefined` for a text that is no JSON, or holds another value. */
export function jsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const json: unknown = JSON.parse(text);
    return isRecord(json) ? json : undefined;
  } catch {
    return undefined;
  }
}
