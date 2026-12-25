/**
 * Design 3.4: the history seals as a file.
 *
 *   seals  = header ‖ entry...
 *   header = L("blind-relay/1 seals") ‖ relay: B32
 *   entry  = length: u32 ‖ var(signed seal) ‖ SIG ‖ check: B32
 *
 * `length` and `check` are `checked.ts`'s frame. A start reads the file an entry at a time and drops
 * from the first entry that is not whole, as the journal's does.
 */
import { fstatSync, ftruncateSync } from "node:fs";
import { bytesEqual, decode, Writer } from "../protocol/bytes.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";
import { checked, isChecked } from "./checked.ts";
import { Chunk, fileHeader, NotWhole, PIECE, readAt, recordAt, replaceFile } from "./journal.ts";
import type { Rounds } from "./round.ts";

export interface SealRecord {
  signed: Bytes;
  sig: Bytes;
}

/** The record of a whole entry, or null. */
function parse(platform: Platform, entry: Buffer): SealRecord | null {
  const read = decode(entry, (r) => {
    r.u32();
    const record = { signed: r.var(), sig: r.sig() };
    r.b32();
    return record;
  });
  return read.ok && isChecked(platform, entry) ? read.value : null;
}

/** The bytes of an entry. */
function entry(platform: Platform, record: SealRecord): Uint8Array {
  return checked(platform, new Writer().var(record.signed).sig(record.sig).bytes());
}

export class SealsFile {
  #rounds: Rounds;
  #fd: number;
  #platform: Platform;
  #header: Bytes;

  private constructor(platform: Platform, rounds: Rounds, fd: number, header: Bytes) {
    this.#platform = platform;
    this.#rounds = rounds;
    this.#fd = fd;
    this.#header = header;
  }

  /**
   * Reads the seals file `fd` (opened for appending) and drops from the first entry that is not
   * whole, or that `keep` refuses, truncating and syncing before it returns. `entries` are the ones
   * kept; `lost` counts the whole entries cut with the refused one. Throws `NotWhole` for another
   * relay's header.
   */
  static async open(
    platform: Platform,
    rounds: Rounds,
    fd: number,
    relay: Bytes,
    keep: (record: SealRecord) => boolean = () => true,
  ): Promise<{ file: SealsFile; entries: SealRecord[]; dropped: number; lost: number }> {
    const header = fileHeader("seals", relay);
    const size = fstatSync(fd).size;
    const read = (offset: number, length: number) => readAt(fd, offset, length);
    if (!bytesEqual(read(0, header.length), header)) throw new NotWhole("seals header");
    const entries: SealRecord[] = [];
    let at = header.length;
    let cut = -1;
    let lost = 0;
    for (;;) {
      const bytes = recordAt(read, at, size);
      const record = bytes && parse(platform, bytes);
      if (!record) break;
      if (cut < 0 && !keep(record)) cut = at;
      if (cut < 0) entries.push(record);
      else lost += 1;
      at += bytes.length;
    }
    const kept = cut < 0 ? at : cut;
    if (kept < size) rounds.guard("seals", () => ftruncateSync(fd, kept));
    await rounds.barrier([["seals", fd]]);
    return {
      file: new SealsFile(platform, rounds, fd, header),
      entries,
      dropped: size - kept,
      lost,
    };
  }

  /** The descriptor of the file: a rewrite replaces it. */
  get fd(): number {
    return this.#fd;
  }

  /** Appends the entry and returns its ticket; a short or failed write stops the relay. */
  append(record: SealRecord): number {
    return this.#rounds.write("seals", this.#fd, entry(this.#platform, record));
  }

  /** Writes the file again with `records` alone, in chunks of at most `piece` bytes, renamed over the old one before it returns (deletion design 3.5). */
  rewrite(dir: string, lock: number, records: readonly SealRecord[], piece = PIECE): void {
    const fd = replaceFile(this.#rounds, dir, lock, "seals", this.#chunks(records, piece));
    this.#rounds.close(this.#fd);
    this.#fd = fd;
  }

  /** The new file as chunks: the header and the entries, joined up to `piece` bytes. No chunk is larger than a piece or an entry. */
  *#chunks(records: readonly SealRecord[], piece: number): Generator<Uint8Array> {
    const chunk = new Chunk(piece);
    chunk.add(this.#header);
    for (const record of records) {
      const bytes = entry(this.#platform, record);
      if (chunk.full(bytes.length)) yield chunk.take();
      chunk.add(bytes);
    }
    yield chunk.take();
  }
}
