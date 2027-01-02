/**
 * The bytes of the copy's files before they are sealed (`copy-box.ts`): `state`, and one file for each thread kept (local
 * copy design 4 and 5). Each starts with the number of the form and which of the two it is. A copy is never repaired: what
 * does not read is refused whole. The number of the form rises also when a topic gains or changes its mark.
 */
import { ascii, decode, type Reader, refuse, Writer } from "./bytes.ts";
import { readTombstone, writeTombstone } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { ascending } from "./frames.ts";
import {
  encodeHeader,
  type MessageHeader,
  readBit,
  readBlobs,
  readCounter,
  readHeader,
  readKind,
  readSource,
  writeBlobs,
  writeCounter,
  writeKind,
  writeSource,
} from "./messages.ts";
import type { Bytes } from "./platform.ts";
import { byPosition, type Point, type PointStub } from "./reading.ts";
import type { Result } from "./result.ts";
import type { ThreadRecord } from "./thread-records.ts";

export const COPY_FORM = 1;
const STATE = 1;
const THREAD = 2;

/** A message as a file holds it: its place, its id, its header and, when the device could open it, its body's bytes. */
export interface CopyEntry extends PointStub {
  body?: Bytes | undefined;
}

/** What `state` holds. */
export interface CopyState {
  point: Point;
  /** Of each thread, by the key of its record: the name of its file, and where its state was said and whether it is `Done`. */
  threads: [
    key: string,
    file?: Bytes | undefined,
    state?: [position: number, done: boolean] | undefined,
  ][];
  /** The newest items of channels and space, opened. */
  newest: CopyEntry[];
}

// Whether each entry is past the position of the one before, so none is held twice.
const ascends = (entries: readonly CopyEntry[]): boolean =>
  ascending(entries.map((entry) => entry.position));

const start = (kind: number): Writer => new Writer().u8(COPY_FORM).u8(kind);
const started = (r: Reader, kind: number): void => {
  if (r.u8() !== COPY_FORM || r.u8() !== kind) refuse();
};

// The keys of the records and of the newest items are one character a byte (`idKey`).
const writeKey = (w: Writer, key: string): void => void w.var(ascii(key));
const readKey = (r: Reader): string => idKey(r.var());

// Positions in ascending order, each as the number of positions skipped since the one before, 7 bits a byte: one or two
// bytes for the items of a thread (design 4).
function writePositions(w: Writer, positions: readonly number[]): void {
  w.u32(positions.length);
  let last = -1;
  for (const position of positions) {
    let skipped = position - last - 1;
    if (!Number.isSafeInteger(position) || skipped < 0) throw new RangeError("positions ascend");
    for (; skipped >= 128; skipped = Math.floor(skipped / 128)) w.u8(128 + (skipped % 128));
    w.u8(skipped);
    last = position;
  }
}

function readPositions(r: Reader): number[] {
  let last = -1;
  return r.list((x) => {
    for (let skipped = 0, scale = 1; ; scale *= 128) {
      const byte = x.u8();
      skipped += (byte % 128) * scale;
      if (byte >= 128) continue;
      // A last byte of 0 after another would be a second way to write one number.
      if (byte === 0 && scale > 1) refuse();
      last += skipped + 1;
      return Number.isSafeInteger(last) ? last : refuse();
    }
  });
}

// What the messages of one turn share is written once for them all.
type Shared = Omit<MessageHeader, "counter" | "time" | "blobs" | "name">;

const writeShared = (h: Shared): Bytes =>
  writeKind(writeSource(new Writer().b32(h.channel), h), h).bytes();

const readShared = (r: Reader): Shared => ({ channel: r.b32(), ...readSource(r), ...readKind(r) });

const writeRow = (w: Writer, { position, id, h, body }: CopyEntry): void => {
  writeCounter(w.u64(position).b32(id), h.counter).u64(h.time).b16(h.name);
  writeBlobs(w, h.blobs).opt(body, (x, v) => x.var(v));
};

const readRow = (r: Reader, shared: Shared): CopyEntry => {
  const [position, id] = [r.u64(), r.b32()];
  const own = { counter: readCounter(r), time: r.u64(), name: r.b16(), blobs: readBlobs(r) };
  const body = r.opt((x) => x.var());
  return { position, id, h: { ...shared, ...own }, ...(body && { body }) };
};

// One set of messages is one byte string: the turns in the order of their first positions, each written once with one row at
// least, its rows by position, and no position twice.
function writeEntries(w: Writer, entries: readonly CopyEntry[]): void {
  const sorted = [...entries].sort(byPosition);
  if (!ascends(sorted)) throw new RangeError("a position twice");
  const turns = new Map<string, { shared: Bytes; rows: CopyEntry[] }>();
  for (const entry of sorted) {
    const shared = writeShared(entry.h);
    const key = idKey(shared);
    const turn = turns.get(key) ?? { shared, rows: [] };
    turns.set(key, turn);
    turn.rows.push(entry);
  }
  w.list([...turns.values()], (x, turn) => x.raw(turn.shared).list(turn.rows, writeRow));
}

function readEntries(r: Reader): CopyEntry[] {
  const seen = new Set<string>();
  let first = -1;
  const turns = r.list((x) => {
    const shared = readShared(x);
    const key = idKey(writeShared(shared));
    const rows = x.list((y) => readRow(y, shared));
    const at = rows[0]?.position ?? refuse();
    if (seen.has(key) || at <= first || !ascends(rows)) refuse();
    seen.add(key);
    first = at;
    return rows;
  });
  const entries = turns.flat().sort(byPosition);
  return ascends(entries) ? entries : refuse();
}

function writeRecord(w: Writer, record: ThreadRecord): void {
  w.b32(record.channel);
  writeKey(w, record.thread);
  w.opt(record.bot, (x, v) => x.b32(v));
  writePositions(w, record.positions);
  writePositions(w, record.fields);
  w.b32(record.hash)
    .u64(record.last)
    .u64(record.stepped)
    .u64(record.latest)
    .u64(record.state)
    .list(record.open, writeKey)
    .list(record.prompts, (x, [prompt, starts]) => {
      writeKey(x, prompt);
      x.list(starts, writeKey);
    })
    .u8(record.talk ? 1 : 0)
    .u8(record.left ? 1 : 0)
    .u8(record.withBot ? 1 : 0);
}

function readRecord(r: Reader): ThreadRecord {
  const channel = r.b32();
  const thread = readKey(r);
  const bot = r.opt((x) => x.b32());
  return {
    channel,
    thread,
    ...(bot && { bot }),
    positions: readPositions(r),
    fields: readPositions(r),
    hash: r.b32(),
    last: r.u64(),
    stepped: r.u64(),
    latest: r.u64(),
    state: r.u64(),
    open: r.list(readKey),
    prompts: r.list((x): [string, string[]] => [readKey(x), x.list(readKey)]),
    talk: readBit(r),
    left: readBit(r),
    withBot: readBit(r),
  };
}

function writePoint(w: Writer, point: Point): void {
  w.u64(point.position)
    .b32(point.chain)
    .list(point.logs, (x, log) => x.u64(log.position).u8(log.kind).var(log.signed).sig(log.sig))
    .list(point.tombstones, (x, t) => writeTombstone(x.u64(t.position), t.tombstone))
    .list(point.stubs, (x, s) => x.u64(s.position).b32(s.id).raw(encodeHeader(s.h)))
    .list(point.newest, (x, [key, positions]) => {
      writeKey(x, key);
      writePositions(x, positions);
    });
  writePositions(w, point.toFetch);
  w.list(point.toFetchWhole, writeKey)
    .list(point.unfiled, writeKey)
    .list(point.records, writeRecord);
}

const readPoint = (r: Reader): Point => ({
  position: r.u64(),
  chain: r.b32(),
  logs: r.list((x) => ({ position: x.u64(), kind: x.u8(), signed: x.var(), sig: x.sig() })),
  tombstones: r.list((x) => ({ position: x.u64(), tombstone: readTombstone(x) })),
  stubs: r.list((x) => ({ position: x.u64(), id: x.b32(), h: readHeader(x) })),
  newest: r.list((x): [string, number[]] => [readKey(x), readPositions(x)]),
  toFetch: readPositions(r),
  toFetchWhole: r.list(readKey),
  unfiled: r.list(readKey),
  records: r.list(readRecord),
});

/** The bytes of `state`; throws on a value no reading gives, a position of `newest` twice included. */
export function encodeState({ point, threads, newest }: CopyState): Bytes {
  const w = start(STATE);
  writePoint(w, point);
  w.list(threads, (x, [key, file, state]) => {
    writeKey(x, key);
    x.opt(file, (y, v) => y.b32(v)).opt(state, (y, [position, done]) =>
      y.u64(position).u8(done ? 1 : 0),
    );
  });
  writeEntries(w, newest);
  return w.bytes();
}

/** What `state`'s bytes hold; any other bytes are a failure. */
export const decodeState = (bytes: Bytes): Result<CopyState> =>
  decode(bytes, (r) => {
    started(r, STATE);
    return {
      point: readPoint(r),
      threads: r.list((x): CopyState["threads"][number] => [
        readKey(x),
        x.opt((y) => y.b32()),
        x.opt((y): [number, boolean] => [y.u64(), readBit(y)]),
      ]),
      newest: readEntries(r),
    };
  });

/** A thread's file: its messages. A position given twice throws. */
export function encodeThread(entries: readonly CopyEntry[]): Bytes {
  const w = start(THREAD);
  writeEntries(w, entries);
  return w.bytes();
}

/** The messages of a thread's file, by position; any other bytes are a failure. */
export const decodeThread = (bytes: Bytes): Result<CopyEntry[]> =>
  decode(bytes, (r) => {
    started(r, THREAD);
    return readEntries(r);
  });
