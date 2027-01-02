import { ascii, concat, decode, isBytes, type Reader, refuse, Writer } from "./bytes.ts";
import { Code } from "./codes.ts";
import { readTombstone, type Tombstone, writeTombstone } from "./deletion.ts";
import { ITEM } from "./kinds.ts";
import type { Bytes } from "./platform.ts";
import { readableVersion } from "./profile-rules.ts";
import {
  type Proof,
  type ProofKind,
  type RelayHead,
  readHead,
  readProof,
  writeHead,
  writeProof,
} from "./proofs.ts";
import {
  isPushEnvelope,
  isPushToken,
  isPushTopic,
  PUSH_ENVIRONMENTS,
  type PushEnvironment,
} from "./push.ts";
import { fail, ok, type Result } from "./result.ts";

/** What a `result` says to a `ring` beside accepted (push design 5): Apple no longer knows the token, the push was not sent, or the relay holds no APNs key. */
export const RING_CODE = { dead: 13, failed: 14, off: 15 } as const;

/** What the relay says to a knock (entry design 4), in the order of its codes, from 1. */
const KNOCK_STATES = ["waiting", "added", "closed"] as const;
export type KnockState = (typeof KNOCK_STATES)[number];

/** The codes of a field that names one of a few (design 6.7); a retired one is left out and never reused. */
const ALLOWED = {
  kind: [ITEM.device, ITEM.member, ITEM.epoch, ITEM.message, ITEM.deletion],
  itemKind: Object.values(ITEM), // and a tombstone: the relay's alone, so only an `item` holds it
  reason: [1, 2, 3, 5, 6, 7],
  code: [...Object.values(Code), ...Object.values(RING_CODE)],
} as const;
const codesOf = (type: string): readonly number[] | undefined =>
  Object.hasOwn(ALLOWED, type) ? (ALLOWED as Record<string, readonly number[]>)[type] : undefined;

/**
 * Every frame of design 6.7 by name: its code, then its fields after the type byte as `name:type`.
 * `name[]` opens a list, whose row is the fields after it; `ids` is a set of 32-byte ids, ascending, none twice;
 * `version` is a `var` of ASCII that `readableVersion` reads, as text; `token`, `environment`, `topic` and `envelope` are a push's
 * (`BOUNDED` holds their forms); an empty string is a frame with no field.
 */
const SPEC = {
  hello: [0x40, "relayNonce:b32 relayKey:signingKey sig:sig"],
  "prove-active": [0x01, "proof:proof-active sig:sig"],
  "prove-recovery": [0x02, "proof:proof-recovery recoverySig:sig deviceSig:sig"],
  "prove-upload": [0x0a, "proof:proof-upload deviceSig:sig mark:b32"],
  refused: [0x48, "reason:reason"],
  served: [0x41, "incarnation:b16"],
  read: [0x03, "from:u64"],
  "read-light": [0x0e, "from:u64"],
  position: [0x42, "from:u64 incarnation:b16"],
  head: [0x49, "n:u64 chain:b32 mark:b32"],
  item: [0x43, "position:u64 kind:kind signed:var sig:sig"],
  stub: [0x4a, "position:u64 id:b32 header:var"],
  get: [0x0f, "request:u32 positions[] position:u64"],
  got: [0x4b, "request:u32 position:u64 kind:kind signed:var sig:sig"],
  submit: [0x04, "request:u32 kind:kind signed:var sig:sig"],
  result: [0x44, "request:u32 code:code"],
  "put-blob": [0x06, "request:u32 blob:b32 size:u64 offset:u64 chunk:var"],
  "get-blob": [0x07, "request:u32 blob:b32 offset:u64"],
  blob: [0x46, "request:u32 size:u64 offset:u64 chunk:var"],
  "recovery-log": [0x08, "request:u32"],
  log: [0x47, "request:u32 entries[] signed:var sig:sig"],
  // 0x09 was `upload-items`: retired, never reused.
  "upload-done": [0x0c, "request:u32 head:head mark:b32"],
  enrol: [0x0d, "secret:b32 signed:var sig:sig"],
  // The device's own version, before its proof (messages design 11): a relay whose release asks a newer one answers `refused` 7.
  "my-version": [0x15, "version:version"],
  watch: [0x10, ""],
  present: [0x4c, "bots:ids"],
  about: [0x11, ""],
  "about-is": [0x4d, "version:version"],
  "min-app-is": [0x4e, "version:version"],
  // An entry (entry design 4): `knock` and `knock-is` cross before a proof; `invite-is` holds the box when it is `asked`, and only then.
  invite: [0x12, "hashed:b32"],
  "invite-is": [0x4f, "hashed:b32 box:optvar"],
  knock: [0x14, "token:b32 device:b32 box:var"],
  "knock-is": [0x50, "state:knockState"],
  // `expiry`: when Apple drops an undelivered push, in milliseconds since 1970.
  ring: [
    0x13,
    "request:u32 token:token environment:environment topic:topic collapse:b32 expiry:u64 envelope:envelope",
  ],
} as const;
type Name = keyof typeof SPEC;

type Values = Record<"u32" | "u64", number> & {
  [K in keyof typeof ALLOWED]: (typeof ALLOWED)[K][number];
} & Record<"b16" | "b32" | "var" | "sig" | "signingKey", Bytes> & {
    head: RelayHead;
    ids: Bytes[];
    version: string;
    token: Bytes;
    environment: PushEnvironment;
    topic: string;
    envelope: Bytes;
    knockState: KnockState;
    optvar: Bytes | undefined;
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
  | { type: "item"; position: number; kind: typeof ITEM.tombstone; tombstone: Tombstone }
  | {
      type: "got";
      request: number;
      position: number;
      kind: typeof ITEM.tombstone;
      tombstone: Tombstone;
    };

export type EntryFrame = Extract<Frame, { type: "invite" | "invite-is" | "knock" | "knock-is" }>;

type Field = readonly [name: string, type: string | readonly Field[]];
type Row = Record<string, unknown>;
const atomOf = (type: string) => (codesOf(type) ? "u8" : type) as Atom;

/** A `var` of ASCII as text: a length over `max` refuses before any text is built; a byte past 0x7f is no character of either grammar read here. */
function readText(r: Reader, max: number, reads: (text: unknown) => text is string): string {
  const bytes = r.var();
  if (bytes.length > max) refuse();
  const text = String.fromCharCode(...bytes);
  return reads(text) ? text : refuse();
}
/** A `var` that `holds` takes. */
function readHeld(r: Reader, holds: (bytes: Bytes) => boolean): Bytes {
  const bytes = r.var();
  return holds(bytes) ? bytes : refuse();
}
/** `v`, which `holds` takes; any other value throws. */
function held<T>(v: unknown, holds: (x: unknown) => x is T, what: string): T {
  if (!holds(v)) throw new RangeError(`not ${what} of the protocol`);
  return v;
}
/** One byte: the value's place in `list`, from 1. */
const oneOf = (
  list: readonly unknown[],
  what: string,
): [(w: Writer, v: unknown) => void, (r: Reader) => unknown] => [
  (w, v) => {
    const code = list.indexOf(v) + 1;
    if (code === 0) throw new RangeError(`not ${what} of the protocol`);
    w.u8(code);
  },
  (r) => list[r.u8() - 1] ?? refuse(),
];
/** The fields that hold their own form: how each is written and read. */
const BOUNDED: Record<string, [(w: Writer, v: unknown) => void, (r: Reader) => unknown]> = {
  // 1 to 64 characters of the grammar of `src/semver.ts`, as `readableVersion` holds it.
  version: [
    (w, v) => void w.var(ascii(held(v, readableVersion, "a version"))),
    (r) => readText(r, 64, readableVersion),
  ],
  token: [(w, v) => void w.var(held(v, isPushToken, "a token")), (r) => readHeld(r, isPushToken)],
  topic: [
    (w, v) => void w.var(ascii(held(v, isPushTopic, "a topic"))),
    (r) => readText(r, 255, isPushTopic),
  ],
  environment: oneOf(PUSH_ENVIRONMENTS, "an environment"),
  knockState: oneOf(KNOCK_STATES, "an answer to a knock"),
  optvar: [
    (w, v) => void w.opt(v as Bytes | undefined, (x, bytes) => x.var(bytes)),
    (r) => r.opt((x) => x.var()),
  ],
  envelope: [
    (w, v) => void w.var(held(v, isPushEnvelope, "an envelope")),
    (r) => readHeld(r, isPushEnvelope),
  ],
};
const ATOMS = ["u8", "u32", "u64", "b16", "b32", "var", "sig", "signingKey", "head"];
const known = (type: string) =>
  ATOMS.includes(type) ||
  type === "ids" ||
  Object.hasOwn(BOUNDED, type) ||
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
/** The most positions a `get` names: its answer is a pass of the relay's outbox, so the list is bounded (design 6.7). */
export const GET_MAX = 256;

/** Whether `positions` are in strictly ascending order, as a `get` lists them and a file of the copy writes them. */
export const ascending = (positions: readonly number[]): boolean =>
  positions.every((p, i) => i === 0 || p > (positions[i - 1] as number));

/** Type codes that were frames once and are never reused (design 6.7). */
const RETIRED: ReadonlySet<number> = new Set([0x05, 0x09, 0x45]); // give-seal, upload-items, seals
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
const HANDSHAKE = [
  "hello",
  "prove-active",
  "prove-recovery",
  "prove-upload",
  "enrol",
  "my-version",
  "knock",
  "knock-is",
];
const crosses = (name: string, proven: boolean) =>
  proven ? !HANDSHAKE.includes(name) : HANDSHAKE.includes(name) || name === "refused";
// Before a proof: the largest is a person's first entry, about 13,500 bytes (keys design 6).
const limit = (proven: boolean) => (proven ? 1_048_576 : 16_384); // after a proof: a proposal
type Atom = "u8" | "u32" | "u64" | "b16" | "b32" | "var" | "sig" | "signingKey";

const putAll = (w: Writer, fields: readonly Field[], row: Row): Writer => {
  for (const [name, type] of fields) {
    const v = row[name];
    if (typeof type !== "string") w.list(v as Row[], (x, item) => putAll(x, type, item));
    else if (codesOf(type) && !codesOf(type)?.includes(v as number))
      throw new RangeError(`not a ${type} of the protocol`);
    else if (type === "ids")
      w.set(
        v as Bytes[],
        (id) => id,
        (x, id) => x.b32(id),
      );
    else if (Object.hasOwn(BOUNDED, type)) BOUNDED[type]?.[0](w, v);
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
    else if (type === "ids")
      row[name] = r.set(
        (x) => x.b32(),
        (id) => id,
      );
    else if (Object.hasOwn(BOUNDED, type)) row[name] = BOUNDED[type]?.[1](r);
    else if (type === "head") row[name] = readHead(r);
    else if (type.startsWith("proof-")) row[name] = readProof(r, type.slice(6) as ProofKind);
    else {
      row[name] = (r as unknown as Record<Atom, () => unknown>)[atomOf(type)]();
      if (codesOf(type) && !codesOf(type)?.includes(row[name] as number)) {
        // Messages design 11, rule 8: a device takes an answer code it does not know, a newer relay's, for refused for good.
        if (type !== "code") refuse();
        row[name] = Code.refused;
      }
    }
  }
  return row;
}

function takeItem(r: Reader, type: "item" | "got"): Row {
  const head = takeAll(r, ITEM_HEADS[type]);
  return head.kind === ITEM.tombstone
    ? { ...head, tombstone: readTombstone(r) }
    : { ...head, ...takeAll(r, ITEM_TAILS[type]) };
}

/** A frame's bytes: its `u32` length, its type, its fields. A frame past the limit, one that does not cross in this state, or a value outside its field throws. */
export function encodeFrame(frame: Frame, proven: boolean): Bytes {
  if (!Object.hasOwn(SPEC, frame.type) || !crosses(frame.type, proven))
    throw new RangeError("not a frame type, or one that does not cross now");
  const start = new Writer().u8(SPEC[frame.type][0]);
  const body =
    (frame.type === "item" || frame.type === "got") && frame.kind === ITEM.tombstone
      ? writeTombstone(putAll(start, ITEM_HEADS[frame.type], frame), frame.tombstone)
      : putAll(start, FIELDS[frame.type] as Field[], frame);
  const out = body.counted();
  if (out.length - 4 > limit(proven)) throw new RangeError("a frame past its limit");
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

  /** Holds bytes that arrived: a copy of a plain `Uint8Array`, but a view of a Node Buffer, which the caller must not write to again. */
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
      this.#chunks = [concat(this.#chunks)];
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
