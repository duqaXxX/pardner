import { decode, isBytes, type Reader, refuse, Writer } from "./bytes.ts";
import { readTombstone, type Tombstone, writeTombstone } from "./deletion.ts";
import { type HistorySeal, readHistorySeal, writeHistorySeal } from "./epochs.ts";
import type { Bytes } from "./platform.ts";
import { readableVersion } from "./profile.ts";
import {
  type Proof,
  type ProofKind,
  type RelayHead,
  readHead,
  readProof,
  writeHead,
  writeProof,
} from "./proofs.ts";
import { fail, ok, type Result } from "./result.ts";

/** The codes of a field that names one of a few (design 6.7); a retired one is left out and never reused. */
const ALLOWED = {
  kind: [1, 2, 3, 4, 6], // device entry, member entry, epoch entry, message, deletion
  itemKind: [1, 2, 3, 4, 5, 6], // and a tombstone (5): the relay's alone, so only an `item` holds it
  reason: [1, 2, 3, 5, 6],
  code: [0, 1, 2, 3, 4, 5, 7, 8, 9, 11, 12],
} as const;
const codesOf = (type: string): readonly number[] | undefined =>
  Object.hasOwn(ALLOWED, type) ? (ALLOWED as Record<string, readonly number[]>)[type] : undefined;

/**
 * Every frame of design 6.7 by name: its code, then its fields after the type byte as `name:type`.
 * `name[]` opens a list, whose row is the fields after it; `ids` is a set of 32-byte ids, ascending, none twice;
 * `version` is a `var` of ASCII that `readableVersion` reads, as text; an empty string is a frame with no field.
 */
const SPEC = {
  hello: [0x40, "relayNonce:b32"],
  "prove-active": [0x01, "proof:proof-active sig:sig"],
  "prove-recovery": [0x02, "proof:proof-recovery recoverySig:sig deviceSig:sig"],
  "prove-upload": [0x0a, "proof:proof-upload deviceSig:sig relaySig:sig"],
  refused: [0x48, "reason:reason"],
  served: [0x41, "incarnation:b16"],
  read: [0x03, "from:u64"],
  "read-light": [0x0e, "from:u64"],
  position: [0x42, "from:u64 incarnation:b16"],
  head: [0x49, "n:u64 chain:b32 sig:sig"],
  item: [0x43, "position:u64 kind:kind signed:var sig:sig"],
  stub: [0x4a, "position:u64 id:b32 header:var"],
  get: [0x0f, "request:u32 positions[] position:u64"],
  got: [0x4b, "request:u32 position:u64 kind:kind signed:var sig:sig"],
  submit: [0x04, "request:u32 kind:kind signed:var sig:sig"],
  result: [0x44, "request:u32 code:code"],
  "give-seal": [0x05, "request:u32 seal:seal sig:sig"],
  seals: [0x45, "items[] seal:seal sig:sig"],
  "put-blob": [0x06, "request:u32 blob:b32 size:u64 offset:u64 chunk:var"],
  "get-blob": [0x07, "request:u32 blob:b32 offset:u64"],
  blob: [0x46, "request:u32 size:u64 offset:u64 chunk:var"],
  "recovery-log": [0x08, "request:u32"],
  log: [0x47, "request:u32 entries[] signed:var sig:sig"],
  // 0x09 was `upload-items`: retired, never reused.
  "upload-done": [0x0c, "request:u32 head:head sig:sig"],
  enrol: [0x0d, "secret:b32 signed:var sig:sig"],
  watch: [0x10, ""],
  present: [0x4c, "bots:ids"],
  about: [0x11, ""],
  "about-is": [0x4d, "version:version"],
} as const;
type Name = keyof typeof SPEC;

type Values = Record<"u32" | "u64", number> & {
  [K in keyof typeof ALLOWED]: (typeof ALLOWED)[K][number];
} & Record<"b16" | "b32" | "var" | "sig", Bytes> & {
    seal: HistorySeal;
    head: RelayHead;
    ids: Bytes[];
    version: string;
  } & {
    [K in ProofKind as `proof-${K}`]: Extract<Proof, { kind: K }>;
  };
type One<F> = F extends `${infer N}:${infer T}`
  ? { [K in N]: T extends keyof Values ? Values[T] : never }
  : never;
type Fields<S extends string> = S extends ""
  ? unknown
  : S extends `${infer F} ${infer R}`
    ? F extends `${infer N}[]`
      ? { [K in N]: Fields<R>[] }
      : One<F> & Fields<R>
    : One<S>;

export type Frame =
  | { [N in Name]: { type: N } & Fields<(typeof SPEC)[N][1]> }[Name]
  | { type: "item"; position: number; kind: 5; tombstone: Tombstone }
  | { type: "got"; request: number; position: number; kind: 5; tombstone: Tombstone };

type Field = readonly [name: string, type: string | readonly Field[]];
type Row = Record<string, unknown>;
const atomOf = (type: string) => (codesOf(type) ? "u8" : type) as Atom;
const ATOMS = ["u8", "u32", "u64", "b16", "b32", "var", "sig", "seal", "head"];
const known = (type: string) =>
  ATOMS.includes(type) ||
  type === "ids" ||
  type === "version" ||
  Object.hasOwn(ALLOWED, type) ||
  /^proof-(active|recovery|upload)$/.test(type);
const parse = (tokens: string[]): Field[] => {
  const list = tokens.findIndex((t) => t.endsWith("[]"));
  const plain = (list < 0 ? tokens : tokens.slice(0, list)).map((t): Field => {
    const [name, type] = t.split(":") as [string, string];
    if (!known(type)) throw new TypeError(`unknown field type ${type}`);
    return [name, type];
  });
  return list < 0
    ? plain
    : [...plain, [(tokens[list] as string).slice(0, -2), parse(tokens.slice(list + 1))]];
};
const FIELDS = Object.fromEntries(
  Object.entries(SPEC).map(([n, [, s]]) => [n, s === "" ? [] : parse(s.split(" "))]),
);
/** An `item` or a `got` of item-kind 5 holds a tombstone in place of `signed ‖ sig` (deletion design 4): the head, up to the item-kind, is read first to tell. */
const ITEM_HEADS = {
  item: parse(["position:u64", "kind:itemKind"]),
  got: parse(["request:u32", "position:u64", "kind:itemKind"]),
};
const ITEM_TAILS = {
  item: (FIELDS.item as Field[]).slice(2),
  got: (FIELDS.got as Field[]).slice(3),
};
const TOMBSTONE = 5;
/** The most positions a `get` names: its answer is a pass of the relay's outbox, so the list is bounded (design 6.7). */
export const GET_MAX = 256;
/** Type codes that were frames once and are never reused (design 6.7). */
const RETIRED: ReadonlySet<number> = new Set([0x09]); // upload-items
/** Maps each code of a spec to its name; throws on a code in `retired`. */
export const namesOf = (
  spec: Record<string, readonly [number, string]>,
  retired: ReadonlySet<number>,
): Map<number, string> =>
  new Map(
    Object.entries(spec).map(([name, [code]]) => {
      if (retired.has(code)) throw new RangeError(`type code ${code} is retired`);
      return [code, name];
    }),
  );
const NAMES = namesOf(SPEC, RETIRED) as Map<number, Name>;
/** The handshake frames cross before a proof and never after it; `refused` crosses at both times (design 6.7). */
const HANDSHAKE = ["hello", "prove-active", "prove-recovery", "prove-upload", "enrol"];
const crosses = (name: string, proven: boolean) =>
  proven ? !HANDSHAKE.includes(name) : HANDSHAKE.includes(name) || name === "refused";
const limit = (proven: boolean) => (proven ? 1_048_576 : 4096); // after a proof: a proposal
type Atom = "u8" | "u32" | "u64" | "b16" | "b32" | "var" | "sig";

/** A `version` field's bytes: `var` of the ASCII text, which `readableVersion` holds to 1 to 64 characters of the grammar of `src/semver.ts`. */
function writeVersion(w: Writer, v: unknown): void {
  if (!readableVersion(v)) throw new RangeError("not a version of the protocol");
  w.var(Uint8Array.from(v, (c) => c.charCodeAt(0)));
}

/** A `version` field: a length over 64 refuses before any text is built; a byte past 0x7f is no character of the grammar, so `readableVersion` refuses it. */
function readVersion(r: Reader): string {
  const bytes = r.var();
  if (bytes.length > 64) refuse();
  const text = String.fromCharCode(...bytes);
  if (!readableVersion(text)) refuse();
  return text;
}

const putAll = (w: Writer, fields: readonly Field[], row: Row): Writer => {
  for (const [name, type] of fields) {
    const v = row[name];
    if (typeof type !== "string") w.list(v as Row[], (x, item) => putAll(x, type, item));
    else if (codesOf(type) && !codesOf(type)?.includes(v as number))
      throw new RangeError(`not a ${type} of the protocol`);
    else if (type === "seal") writeHistorySeal(w, v as HistorySeal);
    else if (type === "ids")
      w.set(
        v as Bytes[],
        (id) => id,
        (x, id) => x.b32(id),
      );
    else if (type === "version") writeVersion(w, v);
    else if (type === "head") writeHead(w, v as RelayHead);
    else if (type.startsWith("proof-")) {
      if ((v as Proof).kind !== type.slice(6)) throw new RangeError("a proof of another kind");
      writeProof(w, v as Proof);
    } else (w as unknown as Record<Atom, (value: unknown) => Writer>)[atomOf(type)](v);
  }
  return w;
};

function takeAll(r: Reader, fields: readonly Field[]): Row {
  const row: Row = {};
  for (const [name, type] of fields) {
    if (typeof type !== "string") row[name] = r.list((x) => takeAll(x, type));
    else if (type === "seal") row[name] = readHistorySeal(r);
    else if (type === "ids")
      row[name] = r.set(
        (x) => x.b32(),
        (id) => id,
      );
    else if (type === "version") row[name] = readVersion(r);
    else if (type === "head") row[name] = readHead(r);
    else if (type.startsWith("proof-")) row[name] = readProof(r, type.slice(6) as ProofKind);
    else {
      row[name] = (r as unknown as Record<Atom, () => unknown>)[atomOf(type)]();
      if (codesOf(type) && !codesOf(type)?.includes(row[name] as number)) refuse();
    }
  }
  return row;
}

function takeItem(r: Reader, type: "item" | "got"): Row {
  const head = takeAll(r, ITEM_HEADS[type]);
  return head.kind === TOMBSTONE
    ? { ...head, tombstone: readTombstone(r) }
    : { ...head, ...takeAll(r, ITEM_TAILS[type]) };
}

/** A frame's bytes: its `u32` length, its type, its fields. A frame past the limit, one that does not cross in this state, or a value outside its field throws. */
export function encodeFrame(frame: Frame, proven: boolean): Bytes {
  if (!Object.hasOwn(SPEC, frame.type) || !crosses(frame.type, proven))
    throw new RangeError("not a frame type, or one that does not cross now");
  const start = new Writer().u8(SPEC[frame.type][0]);
  const body =
    (frame.type === "item" || frame.type === "got") && frame.kind === TOMBSTONE
      ? writeTombstone(putAll(start, ITEM_HEADS[frame.type], frame), frame.tombstone)
      : putAll(start, FIELDS[frame.type] as Field[], frame);
  const bytes = body.bytes();
  if (bytes.length > limit(proven)) throw new RangeError("a frame past its limit");
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}

/** The body's length from a frame's first four bytes: zero, or past the limit, refuses before the body is read. */
export function frameLength(prefix: Bytes, proven: boolean): Result<number> {
  const length = decode(prefix, (r) => r.u32());
  return length.ok && length.value >= 1 && length.value <= limit(proven)
    ? length
    : fail("bad-input");
}

/** Cuts a byte stream into whole frames, each joined once, so a large frame in small chunks costs a pass. */
export class FrameCutter {
  #chunks: Bytes[] = [];
  #size = 0;
  #need = 0; // the length of the frame being cut once its prefix is read, else 0

  /** Holds a copy of bytes that arrived, so the caller may reuse its buffer (a socket's chunk often is). */
  push(bytes: Bytes): void {
    this.#chunks.push(bytes.slice());
    this.#size += bytes.length;
  }

  /** Forgets every byte held. */
  reset(): void {
    [this.#chunks, this.#size, this.#need] = [[], 0, 0];
  }

  /**
   * The next whole frame with its length prefix, or `undefined` while it is not whole; a length that
   * is zero or past the limit of `proven` refuses as soon as its prefix is in, before the body.
   */
  next(proven: boolean): Result<Bytes | undefined> {
    if (this.#need === 0) {
      if (this.#size < 4) return ok(undefined);
      const size = frameLength(this.#joined().subarray(0, 4), proven);
      if (!size.ok) return size;
      this.#need = 4 + size.value;
    }
    if (this.#size < this.#need) return ok(undefined);
    const all = this.#joined();
    const frame = all.subarray(0, this.#need);
    const left = all.subarray(this.#need);
    [this.#chunks, this.#size, this.#need] = [left.length ? [left] : [], left.length, 0];
    return ok(frame);
  }

  #joined(): Bytes {
    if (this.#chunks.length !== 1) {
      const out = new Uint8Array(this.#size);
      let at = 0;
      for (const c of this.#chunks) {
        out.set(c, at);
        at += c.length;
      }
      this.#chunks = [out];
    }
    return this.#chunks[0] as Bytes;
  }
}

/** The side that reads a frame: a device reads the relay's types, the relay a device's. */
export type Side = "device" | "relay";

/**
 * Reads one whole frame as `reader`; a retired code, an unknown type, a type the other side does not
 * send or one that does not cross in this state refuses.
 */
export function decodeFrame(bytes: Bytes, proven: boolean, reader: Side): Result<Frame> {
  if (!isBytes(bytes)) return fail("bad-input");
  const size = frameLength(bytes.subarray(0, 4), proven);
  if (!size.ok || bytes.length !== 4 + size.value) return fail("bad-input");
  return decode(bytes.subarray(4), (r) => {
    const code = r.u8();
    const type = NAMES.get(code);
    if (type === undefined || !crosses(type, proven) || code >= 0x40 !== (reader === "device"))
      refuse();
    return {
      type,
      ...(type === "item" || type === "got"
        ? takeItem(r, type)
        : takeAll(r, FIELDS[type as Name] as Field[])),
    } as Frame;
  });
}

/** Whether the relay sends this frame: the types from 0x40 on (design 6.7); a type not in the table is no one's. */
export const fromRelay = (frame: Frame): boolean =>
  Object.hasOwn(SPEC, frame.type) && SPEC[frame.type][0] >= 0x40;
