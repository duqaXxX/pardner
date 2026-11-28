/**
 * Design 3.2: the one sequence of duty 1 as a file.
 *
 *   journal = header ‖ record...
 *   header  = L("blind-relay/1 journal") ‖ relay: B32
 *   record  = length: u32 ‖ position: u64 ‖ item-kind: u8 ‖ var(signed) ‖ SIG ‖ chain: B32 ‖ check: B32
 *
 * `length` counts the bytes after it; `check` is SHA-256 of every byte of the record before it. A
 * start places each record through `place`, the function an append uses, so a start and a run
 * build the same index. An erased item's record (item-kind 5) holds its tombstone in place of
 * `var(signed) ‖ SIG`, and the `chain` it had (deletion design 3.5).
 */
import {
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
import type { Bytes, Platform } from "../protocol/platform.ts";
import { chainLink } from "../protocol/proofs.ts";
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
const TOMBSTONE = 5;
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

function fields(record: Bytes) {
  return decode(record, (r) => {
    const length = r.u32();
    const position = r.u64();
    const kind = r.u8();
    const item: Item =
      kind === TOMBSTONE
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
  const head = new Writer()
    .u32(body.length + 32)
    .raw(body)
    .bytes();
  return Buffer.concat([head, platform.sha256(head)]);
}

/**
 * Writes `bytes` to `<dir>/<file>.tmp`, syncs it, renames it over `<dir>/<file>` and syncs the
 * directory through `lock`, all before it returns (deletion design 3.5): the old file stands until
 * the rename. Returns the descriptor of the new file, opened for appending.
 */
export function replaceFile(
  rounds: Rounds,
  dir: string,
  lock: number,
  file: "journal" | "seals",
  bytes: Uint8Array,
): number {
  return rounds.guard(file, () => {
    const tmp = join(dir, `${file}.tmp`);
    const fd = openSync(
      tmp,
      constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC | constants.O_APPEND,
      0o600,
    );
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    renameSync(tmp, join(dir, file));
    fsyncSync(lock);
    return fd;
  });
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
    bytesEqual(record.subarray(-32), platform.sha256(record.subarray(0, -32))) &&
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

  private constructor(
    platform: Platform,
    rounds: Rounds,
    fd: number,
    placed: Placed[],
    length: number,
    tail: Uint8Array,
  ) {
    this.#platform = platform;
    this.#rounds = rounds;
    this.#fd = fd;
    this.placed = placed;
    this.#length = length;
    this.#tail = tail;
    this.#durable = placed.length;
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
    if (size < header.length || !bytesEqual(readAt(fd, 0, header.length), header)) {
      throw new NotWhole("journal header");
    }
    const placed: Placed[] = [];
    let offset = header.length;
    let chain: Bytes = ZERO;
    for (;;) {
      const prefix = readAt(fd, offset, 4);
      const length = prefix.length === 4 ? prefix.readUInt32BE(0) : Infinity;
      if (offset + 4 + length > size) break;
      const record = readAt(fd, offset, 4 + length);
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
    const tail = readAt(fd, offset - Math.min(TAIL, offset), Math.min(TAIL, offset));
    return { journal: new Journal(platform, rounds, fd, placed, offset, tail), dropped };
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
      readAt(this.#fd, held.offset, held.length),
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
   * Every record of the kinds asked, read from the file in one pass: what the closure of a deletion
   * is taken over. The records are not checked again (rule 11 holds the file to what was written).
   */
  *scan(kinds: readonly number[]): Generator<{ placed: Placed; item: Item }> {
    const bytes = readAt(this.#fd, 0, this.#length);
    for (const placed of this.placed) {
      if (!kinds.includes(placed.kind)) continue;
      const found = fields(bytes.subarray(placed.offset, placed.offset + placed.length));
      if (found.ok) yield { placed, item: found.value.item };
    }
  }

  /**
   * Writes the journal again with the records at `tombstones`' positions replaced by their tombstone
   * (deletion design 3.5): the others are copied as they are, and every record keeps its position, its
   * id and its chain. Synchronous: no record can be appended between the copy and the rename. The new
   * file's descriptor, length and tail are what the relay last wrote (rule 11), and the offsets of
   * `placed` are rebuilt in place, so a read in progress takes them from the index. Every record is in
   * the new file, which is synced: all of them are durable, the deletion's among them, so that a
   * tombstone is never served under a head that ends before it (3.6, point 2).
   */
  rewrite(dir: string, lock: number, tombstones: ReadonlyMap<number, Tombstone>): void {
    const old = readAt(this.#fd, 0, this.#length);
    const start = this.placed[0]?.offset ?? old.length;
    const parts: Uint8Array[] = [old.subarray(0, start)];
    let offset = start;
    const moved = this.placed.map((p) => {
      const tombstone = tombstones.get(p.position);
      const bytes = tombstone
        ? encode(
            this.#platform,
            p.position,
            TOMBSTONE,
            writeTombstone(new Writer(), tombstone),
            p.chain,
          )
        : old.subarray(p.offset, p.offset + p.length);
      parts.push(bytes);
      offset += bytes.length;
      return { offset: offset - bytes.length, length: bytes.length };
    });
    const bytes = Buffer.concat(parts);
    const fd = replaceFile(this.#rounds, dir, lock, "journal", bytes);
    this.#rounds.close(this.#fd);
    this.#fd = fd;
    this.#length = bytes.length;
    this.#tail = Uint8Array.from(bytes.subarray(-TAIL));
    this.#durable = this.placed.length;
    this.#pending = [];
    this.#rewrites += 1;
    this.placed.forEach((p, i) => {
      Object.assign(p, moved[i], tombstones.has(p.position) ? { kind: TOMBSTONE } : {});
    });
  }
}
