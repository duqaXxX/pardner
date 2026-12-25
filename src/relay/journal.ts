/**
 * Design 3.2: the one sequence of duty 1 as a file.
 *
 *   journal = header ‖ record...
 *   header  = L("blind-relay/1 journal") ‖ relay: B32
 *   record  = length: u32 ‖ position: u64 ‖ item-kind: u8 ‖ var(signed) ‖ SIG ‖ chain: B32 ‖ check: B32
 *
 * `length` and `check` are `checked.ts`'s frame. A
 * start places each record through `place`, the function an append uses, so a start and a run
 * build the same index. An erased item's record (item-kind 5) holds its tombstone in place of
 * `var(signed) ‖ SIG`, and the `chain` it had (deletion design 3.5).
 */
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { bytesEqual, decode, Writer } from "../protocol/bytes.ts";
import { readTombstone, type Tombstone, writeTombstone } from "../protocol/deletion.ts";
import { signedId } from "../protocol/ids.ts";
import { ITEM } from "../protocol/kinds.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";
import { chainLink } from "../protocol/proofs.ts";
import { checked, isChecked } from "./checked.ts";
import type { Rounds } from "./round.ts";

export interface Item {
  kind: number;
  signed: Bytes;
  sig: Bytes;
  /** Held by a record of kind 5 alone, which has no signed bytes: `signed` and `sig` are empty. */
  tombstone?: Tombstone;
}

/** One entry of the sequence index (design 3.9): where a record is, and what it hashes to. */
export interface Placed {
  position: number;
  offset: number;
  /** The whole record, its length field included. */
  length: number;
  kind: number;
  id: Bytes;
  chain: Bytes;
}

/** The file is not a journal of this relay (design 3.1: not whole). */
export class NotWhole extends Error {}
/** What the file holds is not what the relay placed (design 3.2, rule 11). */
export class DirectoryChanged extends Error {}

const TAIL = 64;
/** The most one read or one write of a scan or a rewrite covers (bar one record): no call depends on the size of the file. */
export const PIECE = 4 * 1024 * 1024;
const ZERO = new Uint8Array(32);
const NONE = new Uint8Array(0);

/** The header of the journal or of the seals file: `L(text)`, a length byte and ASCII, then the relay's key id. */
export function fileHeader(file: "journal" | "seals", relay: Bytes): Bytes {
  const text = new TextEncoder().encode(`blind-relay/1 ${file}`);
  return new Writer().u8(text.length).raw(text).b32(relay).bytes();
}

/** `length` bytes of `fd` from `offset`, fewer at the end of the file. */
export function readAt(fd: number, offset: number, length: number): Buffer {
  const out = Buffer.alloc(length);
  let have = 0;
  while (have < length) {
    const count = readSync(fd, out, have, length - have, offset + have);
    if (count === 0) break;
    have += count;
  }
  return out.subarray(0, have);
}

/** The record at `offset`, its length before it, in a file of `size` bytes that `read` reads; null when the file ends before the record does. */
export function recordAt(
  read: (offset: number, length: number) => Buffer,
  offset: number,
  size: number,
): Buffer | null {
  const prefix = read(offset, 4);
  const length = prefix.length === 4 ? prefix.readUInt32BE(0) : Infinity;
  return offset + 4 + length > size ? null : read(offset, 4 + length);
}

/** What waits to be written to a file, joined so that one write takes about `piece` bytes however many parts it is made of. */
export class Chunk {
  #waiting: Uint8Array[] = [];
  #piece: number;
  size = 0;

  constructor(piece: number) {
    this.#piece = piece;
  }

  /** Whether what waits is to be written before `length` more bytes are added; never when nothing waits. */
  full(length: number): boolean {
    return this.size > 0 && this.size + length > this.#piece;
  }
  add(bytes: Uint8Array): void {
    this.#waiting.push(bytes);
    this.size += bytes.length;
  }
  /** What waits, as one array, and nothing waits after. */
  take(): Uint8Array {
    const [only] = this.#waiting;
    const bytes = this.#waiting.length === 1 && only ? only : Buffer.concat(this.#waiting);
    this.#waiting = [];
    this.size = 0;
    return bytes;
  }
}

function fields(record: Bytes) {
  return decode(record, (r) => {
    const length = r.u32();
    const position = r.u64();
    const kind = r.u8();
    const item: Item =
      kind === ITEM.tombstone
        ? { kind, signed: NONE, sig: NONE, tombstone: readTombstone(r) }
        : { kind, signed: r.var(), sig: r.sig() };
    const chain = r.b32();
    r.b32();
    return { length, position, item, chain };
  });
}

/** The bytes of a record: `content` is what follows the kind, `chain` the running hash up to it. */
function encode(platform: Platform, position: number, kind: number, content: Writer, chain: Bytes) {
  const body = new Writer().u64(position).u8(kind).raw(content.bytes()).b32(chain).bytes();
  return checked(platform, body);
}

/**
 * Writes `chunks` in order to `<dir>/<file>.tmp`, syncs it, renames it over `<dir>/<file>` and syncs
 * the directory through `lock`, all before it returns (deletion design 3.5): the old file stands
 * until the rename. Returns the descriptor of the new file, opened for appending. Each chunk goes
 * through `writeFileSync`, which writes it whole or throws: a bare `writeSync` can return a short
 * count, and one that falls on the last chunk would reach the rename. The guard covers the calls to
 * the file system and not the chunks, whose maker's own error (a changed directory) reaches the
 * caller as it is.
 */
export function replaceFile(
  rounds: Rounds,
  dir: string,
  lock: number,
  file: "journal" | "seals",
  chunks: Iterable<Uint8Array>,
): number {
  const tmp = join(dir, `${file}.tmp`);
  const fd = rounds.guard(file, () =>
    openSync(
      tmp,
      constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC | constants.O_APPEND,
      0o600,
    ),
  );
  try {
    for (const chunk of chunks) rounds.guard(file, () => writeFileSync(fd, chunk));
    rounds.guard(file, () => fsyncSync(fd));
    rounds.guard(file, () => renameSync(tmp, join(dir, file)));
    rounds.guard(file, () => fsyncSync(lock));
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return fd;
}

/**
 * The record at `offset` as the sequence's next position, with the item it holds, or null when it
 * is not whole (design 3.2, "At start"). The start, an append and a read all go through it.
 */
function place(
  platform: Platform,
  record: Bytes,
  offset: number,
  position: number,
  previous: Bytes,
): { placed: Placed; item: Item } | null {
  const parsed = fields(record);
  if (!parsed.ok) return null;
  const f = parsed.value;
  const id = f.item.tombstone ? f.item.tombstone.id : signedId(platform, f.item.signed);
  const whole =
    f.length === record.length - 4 &&
    f.position === position &&
    isChecked(platform, record) &&
    bytesEqual(f.chain, chainLink(platform, previous, id));
  if (!whole) return null;
  const placed: Placed = {
    position,
    offset,
    length: record.length,
    kind: f.item.kind,
    id,
    chain: f.chain,
  };
  return { placed, item: f.item };
}

export class Journal {
  readonly placed: Placed[];
  #fd: number;
  #platform: Platform;
  #rounds: Rounds;
  #length: number;
  #tail: Uint8Array;
  #durable: number;
  #rewrites = 0;
  #pending: { ticket: number; count: number }[] = [];
  #largestRead: number;

  private constructor(
    platform: Platform,
    rounds: Rounds,
    fd: number,
    placed: Placed[],
    length: number,
    tail: Uint8Array,
    largestRead: number,
  ) {
    this.#platform = platform;
    this.#rounds = rounds;
    this.#fd = fd;
    this.placed = placed;
    this.#length = length;
    this.#tail = tail;
    this.#durable = placed.length;
    this.#largestRead = largestRead;
  }

  /**
   * Reads the journal `fd` (opened for appending) from its header to its end and drops from the
   * first record that is not whole, truncating the file and syncing it before it returns. Throws
   * `NotWhole` for a header that is not this relay's. `each` gets every whole record as it is read,
   * so that the caller builds its indexes in the same pass (design 3.2: a start and a run place a
   * record through one function).
   */
  static async open(
    platform: Platform,
    rounds: Rounds,
    fd: number,
    relay: Bytes,
    each?: (placed: Placed, item: Item) => void,
  ): Promise<{ journal: Journal; dropped: number }> {
    const header = fileHeader("journal", relay);
    const size = fstatSync(fd).size;
    let largest = 0;
    const read = (offset: number, length: number) => {
      largest = Math.max(largest, length);
      return readAt(fd, offset, length);
    };
    if (size < header.length || !bytesEqual(read(0, header.length), header)) {
      throw new NotWhole("journal header");
    }
    const placed: Placed[] = [];
    let offset = header.length;
    let chain: Bytes = ZERO;
    for (;;) {
      const record = recordAt(read, offset, size);
      if (record === null) break;
      const next = place(platform, record, offset, placed.length, chain);
      if (next === null) break;
      placed.push(next.placed);
      each?.(next.placed, next.item);
      offset += record.length;
      chain = next.placed.chain;
    }
    const dropped = size - offset;
    if (dropped > 0) rounds.guard("journal", () => ftruncateSync(fd, offset));
    await rounds.barrier([["journal", fd]]);
    const tail = read(offset - Math.min(TAIL, offset), Math.min(TAIL, offset));
    return { journal: new Journal(platform, rounds, fd, placed, offset, tail, largest), dropped };
  }

  /** The descriptor of the journal: a rewrite replaces it. */
  get fd(): number {
    return this.#fd;
  }
  /** The bytes of the file as the relay last wrote it. */
  get length(): number {
    return this.#length;
  }
  /** The last 64 bytes of those: what rule 11 reads back (design 3.7). */
  get tail(): Uint8Array {
    return this.#tail;
  }
  /** The running hash up to the last record. */
  get chain(): Bytes {
    return this.placed.at(-1)?.chain ?? ZERO;
  }
  /** The count of positions that a completed round covers (design 3.6). */
  get durable(): number {
    while (this.#pending[0] && this.#pending[0].ticket <= this.#rounds.synced) {
      this.#durable = (this.#pending.shift() as { count: number }).count;
    }
    return this.#durable;
  }

  /** How many times the file was written again: a read that began before one holds a head that ends before what it erased. */
  get rewrites(): number {
    return this.#rewrites;
  }

  /** The largest length asked of the file in one read since it was opened, the start's reads included: no read depends on the size of the file. */
  get largestRead(): number {
    return this.#largestRead;
  }

  #readAt(offset: number, length: number): Buffer {
    this.#largestRead = Math.max(this.#largestRead, length);
    return readAt(this.#fd, offset, length);
  }

  /**
   * Appends `item` as the next position and returns its ticket. A short or failed write stops the
   * relay and throws before anything is indexed.
   */
  append(item: Item): { placed: Placed; ticket: number } {
    const position = this.placed.length;
    const chain = chainLink(this.#platform, this.chain, signedId(this.#platform, item.signed));
    const content = new Writer().var(item.signed).sig(item.sig);
    const bytes = encode(this.#platform, position, item.kind, content, chain);
    const next = place(this.#platform, bytes, this.#length, position, this.chain);
    if (next === null) throw new Error("a record just encoded is not whole");
    const ticket = this.#rounds.write("journal", this.#fd, bytes);
    this.placed.push(next.placed);
    this.#length += bytes.length;
    const keep = TAIL - Math.min(bytes.length, TAIL);
    this.#tail = Buffer.concat([
      this.#tail.subarray(Math.max(0, this.#tail.length - keep)),
      bytes.subarray(-TAIL),
    ]);
    this.#pending.push({ ticket, count: position + 1 });
    return { placed: next.placed, ticket };
  }

  /** The item at `position`, read from the file and checked, record whole, against what the relay placed. */
  read(position: number): Item {
    const held = this.placed[position];
    if (held === undefined) throw new RangeError("no such position");
    const previous = this.placed[position - 1]?.chain ?? ZERO;
    const found = place(
      this.#platform,
      this.#readAt(held.offset, held.length),
      held.offset,
      position,
      previous,
    );
    if (
      found === null ||
      found.placed.kind !== held.kind ||
      !bytesEqual(found.placed.id, held.id)
    ) {
      throw new DirectoryChanged("journal");
    }
    return found.item;
  }

  /**
   * Every record of the kinds asked, read from the file in one pass in windows of `piece` bytes: what
   * the closure of a deletion is taken over. The records are not checked again (rule 11 holds the
   * file to what was written). A window never passes the end of the journal, so a short read means
   * the file is not what the relay wrote.
   */
  *scan(kinds: readonly number[], piece = PIECE): Generator<{ placed: Placed; item: Item }> {
    let window = { start: 0, bytes: NONE as Uint8Array };
    for (const placed of this.placed) {
      if (!kinds.includes(placed.kind)) continue;
      const end = placed.offset + placed.length;
      if (placed.offset < window.start || end > window.start + window.bytes.length) {
        // A record longer than a piece is read on its own.
        const size = Math.min(Math.max(piece, placed.length), this.#length - placed.offset);
        window = { start: placed.offset, bytes: this.#readWhole(placed.offset, size) };
      }
      const record = window.bytes.subarray(placed.offset - window.start, end - window.start);
      const found = fields(record);
      if (found.ok) yield { placed, item: found.value.item };
    }
  }

  /** `length` bytes at `offset`, or `DirectoryChanged`: the file is shorter than what the relay wrote. */
  #readWhole(offset: number, length: number): Buffer {
    const bytes = this.#readAt(offset, length);
    if (bytes.length !== length) throw new DirectoryChanged("journal");
    return bytes;
  }

  /**
   * Writes the journal again with the records at `tombstones`' positions replaced by their tombstone
   * (deletion design 3.5): the others are copied as they are, in chunks of at most `piece` bytes, and
   * every record keeps its position, its id and its chain. Synchronous: no record can be appended
   * between the copy and the rename. The new file's descriptor, length and tail are what the relay
   * last wrote (rule 11), and the offsets of `placed` are rebuilt in place, so a read in progress takes
   * them from the index; all of that is set after the rename, so a copy that fails leaves the journal
   * as it was. Every record is in the new file, which is synced: all of them are durable, the
   * deletion's among them, so that a tombstone is never served under a head that ends before it (3.6,
   * point 2).
   */
  rewrite(
    dir: string,
    lock: number,
    tombstones: ReadonlyMap<number, Tombstone>,
    piece = PIECE,
  ): void {
    const made = {
      length: 0,
      tail: NONE as Uint8Array,
      moved: [] as { offset: number; length: number }[],
    };
    const fd = replaceFile(
      this.#rounds,
      dir,
      lock,
      "journal",
      this.#chunks(tombstones, piece, made),
    );
    this.#rounds.close(this.#fd);
    this.#fd = fd;
    this.#length = made.length;
    this.#tail = Uint8Array.from(made.tail);
    this.#durable = this.placed.length;
    this.#pending = [];
    this.#rewrites += 1;
    this.placed.forEach((p, i) => {
      Object.assign(p, made.moved[i], tombstones.has(p.position) ? { kind: ITEM.tombstone } : {});
    });
  }

  /**
   * The new file as chunks of about `piece` bytes: the header and each run of records that stay are
   * copied from the old file, a tombstone's record is made where one replaces a record, and what is
   * waiting is joined and yielded when it reaches `piece`, so a journal of many tombstones is written
   * in as few calls as one of none. No chunk is larger than a piece or a record, and no read is.
   * `made` gets the bytes written, their last 64 and where each record went, as the chunks are taken.
   */
  *#chunks(
    tombstones: ReadonlyMap<number, Tombstone>,
    piece: number,
    made: { length: number; tail: Uint8Array; moved: { offset: number; length: number }[] },
  ): Generator<Uint8Array> {
    const chunk = new Chunk(piece);
    const take = () => {
      const bytes = chunk.take();
      made.length += bytes.length;
      made.tail = Buffer.concat([made.tail, bytes.subarray(-TAIL)]).subarray(-TAIL);
      return bytes;
    };
    // The old file is read in windows of a piece, as `scan` does, and a run is a part of one, so a
    // journal of many tombstones is not read once per run; `at` only moves forward, so a window is
    // never needed again once passed. A run fills the chunk to a piece and no more.
    let window = { start: 0, bytes: NONE as Uint8Array };
    const copy = function* (this: Journal, from: number, to: number) {
      for (let at = from; at < to; ) {
        if (chunk.full(1)) yield take();
        const length = Math.min(piece - chunk.size, to - at);
        if (at + length > window.start + window.bytes.length) {
          window = { start: at, bytes: this.#readWhole(at, Math.min(piece, this.#length - at)) };
        }
        chunk.add(window.bytes.subarray(at - window.start, at - window.start + length));
        at += length;
      }
    }.bind(this);
    // The bytes of the old file from `from` to `to` are the run waiting to be copied: first the header.
    let from = 0;
    let to = this.placed[0]?.offset ?? this.#length;
    for (const p of this.placed) {
      const tombstone = tombstones.get(p.position);
      if (!tombstone) {
        made.moved.push({ offset: made.length + chunk.size + (to - from), length: p.length });
        to = p.offset + p.length;
        continue;
      }
      yield* copy(from, to);
      const bytes = encode(
        this.#platform,
        p.position,
        ITEM.tombstone,
        writeTombstone(new Writer(), tombstone),
        p.chain,
      );
      if (chunk.full(bytes.length)) yield take();
      made.moved.push({ offset: made.length + chunk.size, length: bytes.length });
      chunk.add(bytes);
      from = to = p.offset + p.length;
    }
    yield* copy(from, to);
    if (chunk.size > 0) yield take();
  }
}
