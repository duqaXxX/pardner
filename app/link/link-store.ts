/**
 * The link's state between launches (P1 design 2.3): the ids the device
 * read, what it read at each position (`items`), the relay's newest head, the incarnation, a put-back, a fault and the names covered outside
 * the relay's sequence (`fed`). No key. Three files: `link-ids` and `link-items`, only appended, and `link.json`,
 * written whole; its `count` and `items` are the truth, so bytes a crash left past them are ignored on load and
 * written over by the next write. A fourth, `outbox.json`, holds the app's own outbox, written whole
 * with bytes in base64: the text of the messages waiting to be sent, never a file's.
 */
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { RenamedOnly } from "../../src/platform-node/key-file.ts";
import { isBytes, toHex } from "../../src/protocol/bytes.ts";
import type { AppOutbox, AppPersist, Stored } from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { isRecord } from "../../src/values.ts";
import {
  bytesOfHex,
  jsonObject,
  prepareStore,
  readStoreFile,
  removeStoreFile,
  StoreError,
  type StoreFolder,
  storeFailure,
  writeStoreFile,
} from "./store-disk.ts";

/** The pairing a store belongs to: the device's two public keys and the relay's pinned key. A store of another is never read. */
export interface LinkIdentity {
  readonly signing: Bytes;
  readonly receiving: Bytes;
  readonly relay: Bytes;
}

/** A write that cannot come from the link this store answers: a fault of the host, never retried. */
export class LinkStoreMismatch extends Error {}

/** Another connection of this process holds the store. */
export class StoreClaimed extends StoreError {
  constructor() {
    super("another connection of Pardner already uses the store");
  }
}

/** What a load found wrong and went on from, in words alone: for the link's log. */
export type LinkStoreNote = "link-store-restarted" | "link-ids-short" | "outbox-restarted";

type Fed = AppPersist["kept"]["fed"][number];
type Item = AppPersist["kept"]["items"][number];
/** What `link.json` holds besides the identity. */
interface State {
  count: number;
  /** How many records `link-items` holds: 0 in a store written before it, which the link fills again from its next read. */
  items: number;
  head: Stored["head"];
  putBack: boolean;
  fault: boolean;
  incarnation: Bytes | undefined;
  fed: Fed[];
}
const fresh = (): State => ({
  count: 0,
  items: 0,
  head: undefined,
  putBack: false,
  fault: false,
  incarnation: undefined,
  fed: [],
});

const VERSION = 1;
const OUTBOX_VERSION = 1;
const ID = 32;
const NAME = 16;
// An item's record: its kind, then its channel and its header's digest, 32 zero bytes for one it has not (no id or digest is all zeros).
const ITEM = 1 + ID + ID;
const NONE = new Uint8Array(ID);
const FILES = [
  "link.json",
  "link-ids",
  "link-items",
  "outbox.json",
  "link.json.tmp",
  "outbox.json.tmp",
];

/** A number of ids a file can hold: its size in bytes stays a whole number. */
const isCount = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= Number.MAX_SAFE_INTEGER / ID;
/** A number of items `link-items` can hold: its size in bytes stays a whole number. */
const isItemCount = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= Number.MAX_SAFE_INTEGER / ITEM;
const sized = (value: unknown, size: number): value is Bytes =>
  isBytes(value) && value.length === size;

/** An item as `link-items` holds it. */
function recordOf(i: Item): Uint8Array {
  const out = new Uint8Array(ITEM);
  out[0] = i.kind;
  out.set(i.channel ?? NONE, 1);
  out.set(i.header ?? NONE, 1 + ID);
  return out;
}
/** A record of `link-items` as the link takes it back. */
function itemOf(record: Uint8Array): Item {
  const value = (at: number) => {
    const v = record.slice(at, at + ID);
    return v.every((b) => b === 0) ? undefined : v;
  };
  const channel = value(1);
  const header = value(1 + ID);
  return {
    kind: record[0] as number,
    ...(channel && { channel }),
    ...(header && { header }),
  };
}

/** The file does not read as this store's: it is started again. */
class Unreadable extends Error {}
const unreadable = (): never => {
  throw new Unreadable();
};
const hexed = (value: unknown, size: number): Bytes => bytesOfHex(value, size) ?? unreadable();

// The outbox's fields that hold bytes, in base64 in the file; `faults` holds bytes as its elements.
// Decided by name, which holds because an item's `files` never reach the disk (the link writes the
// outbox without them): a file's key and blob would be bytes under other names.
const BYTE_FIELDS = new Set([
  "signed",
  "sig",
  "signature",
  "channel",
  "name",
  "to",
  "device",
  "incarnation",
]);

function fromBase64(text: unknown): Bytes {
  // `Buffer.from` skips what is no base64: the text is checked first.
  if (typeof text !== "string" || text.length % 4 !== 0) return unreadable();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return unreadable();
  return new Uint8Array(Buffer.from(text, "base64"));
}

/** A stored value as the link takes it, `BYTE_FIELDS` turned back into bytes. */
function revived(value: unknown, field?: string): unknown {
  if (typeof value === "string") {
    return field !== undefined && BYTE_FIELDS.has(field) ? fromBase64(value) : value;
  }
  if (Array.isArray(value)) return value.map((item) => revived(item, field));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, v]) => [name, revived(v, name)]));
}

/** A value as the file holds it: bytes in base64, an absent field omitted. */
function written(value: unknown): unknown {
  if (isBytes(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64");
  }
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(written);
  if (typeof value !== "object") throw new LinkStoreMismatch("an outbox this store does not know");
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([name, v]) => [name, written(v)]),
  );
}

/**
 * Reads and writes the link's state in one folder: one process holds it (the lock), and one
 * connection at a time claims it (`claim`), whose loads and writes come one after another.
 */
export class LinkStore {
  readonly identity: LinkIdentity;
  readonly #folder: StoreFolder;
  readonly #note: (note: LinkStoreNote) => void;
  #state = fresh();
  #claimed = false;
  #closed = false;

  /**
   * Takes the folder (`prepareStore`: made 0700, locked, excluded from backup by `exclude` before
   * its first file; `StoreBusy` when another process holds it).
   */
  constructor(
    folder: string,
    identity: LinkIdentity,
    exclude: (path: string) => void,
    note: (note: LinkStoreNote) => void = () => {},
  ) {
    this.identity = identity;
    this.#note = note;
    this.#folder = prepareStore(folder, exclude);
  }

  /**
   * Removes the link's files from `folder` (Pair again erases the link store after the keys: they
   * belong to keys that are gone). The folder stays; `StoreBusy` while a store holds it.
   */
  static erase(folder: string, exclude: (path: string) => void): void {
    const held = prepareStore(folder, exclude);
    try {
      // The temporary names too: a write that stopped before its rename leaves one.
      for (const name of FILES) removeStoreFile(join(folder, name));
      held.sync();
    } finally {
      held.release();
    }
  }

  /** Gives the folder's lock back, once the last write is done. A second call does nothing. */
  close(): void {
    this.#closed = true;
    this.#folder.release();
  }

  /**
   * Taken by a connection before its first load and released when it ends: two connections on one
   * store would cut each other's ids. `StoreClaimed` while another holds it, and once it is closed.
   */
  claim(): void {
    if (this.#claimed || this.#closed) throw new StoreClaimed();
    this.#claimed = true;
  }

  release(): void {
    this.#claimed = false;
  }

  #path(name: string): string {
    // A store with no lock would read and write a folder another store may hold.
    if (this.#closed) throw new StoreError("the store is closed");
    return join(this.#folder.path, name);
  }

  /** Whether a file's identity fields are this store's pairing. */
  #belongsHere(o: Record<string, unknown>): boolean {
    return (["signing", "receiving", "relay"] as const).every(
      (field) => o[field] === toHex(this.identity[field]),
    );
  }

  /**
   * The stored state as `AppLinkOptions.stored`, or `undefined` for a device that remembers nothing:
   * no store, another pairing's, or one that does not read, which is noted and written over by the
   * next write. A file that cannot be read now throws: started again, it would cut the ids it holds.
   */
  load(): Stored | undefined {
    this.#state = fresh();
    const data = readStoreFile(this.#path("link.json"));
    if (data === undefined) return undefined;
    let state: State;
    try {
      state = this.#read(data);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      this.#note("link-store-restarted");
      return undefined;
    }
    // A file shorter than `count`, or none, gives the whole ids it holds: the rest of the store stays.
    const bytes =
      state.count > 0 ? readStoreFile(this.#path("link-ids"), state.count * ID) : undefined;
    const whole = Math.floor((bytes?.length ?? 0) / ID);
    if (whole < state.count) this.#note("link-ids-short");
    state.count = whole;
    // The same for the items, with no note: a position with none is filled again by the next read.
    const records =
      state.items > 0 ? readStoreFile(this.#path("link-items"), state.items * ITEM) : undefined;
    state.items = Math.floor((records?.length ?? 0) / ITEM);
    this.#state = state;
    return {
      ids: Array.from(
        { length: whole },
        (_, i) => new Uint8Array((bytes as Buffer).subarray(i * ID, (i + 1) * ID)),
      ),
      items: Array.from({ length: state.items }, (_, i) =>
        itemOf(new Uint8Array((records as Buffer).subarray(i * ITEM, (i + 1) * ITEM))),
      ),
      head: state.head,
      putBack: state.putBack,
      fault: state.fault,
      fed: [...state.fed],
      incarnation: state.incarnation,
    };
  }

  #read(data: Uint8Array): State {
    const o = jsonObject(data) ?? unreadable();
    if (o.version !== VERSION || !this.#belongsHere(o)) unreadable();
    const { count, items = 0, putBack, fault, head, fed = [] } = o;
    if (
      !isCount(count) ||
      !isItemCount(items) ||
      typeof putBack !== "boolean" ||
      typeof fault !== "boolean"
    ) {
      return unreadable();
    }
    const state: State = { ...fresh(), count, items, putBack, fault };
    if (o.incarnation !== null) state.incarnation = hexed(o.incarnation, 16);
    if (head !== null) {
      if (!isRecord(head) || !isCount(head.n)) return unreadable();
      state.head = { n: head.n, chain: hexed(head.chain, 32), sig: hexed(head.sig, 64) };
    }
    if (!Array.isArray(fed)) return unreadable();
    state.fed = fed.map((entry: unknown) => {
      if (!isRecord(entry)) return unreadable();
      return {
        channel: hexed(entry.channel, ID),
        device: hexed(entry.device, ID),
        name: hexed(entry.name, NAME),
      };
    });
    return state;
  }

  /**
   * Writes one `persist` of the link. A failure throws and leaves the last one written:
   * `LinkStoreMismatch` for a write no link of this store could make, a `StoreError` for the disk,
   * after which the link may ask again, and `RenamedOnly` for a write that took effect and whose
   * folder was not flushed.
   */
  write(what: AppPersist): void {
    const path = this.#path("link.json");
    const next = this.#next(what);
    const { from, ids, itemsFrom, items } = what.kept;
    if (ids.length > 0 || from < this.#state.count)
      this.#append("link-ids", ID, from, Buffer.concat(ids));
    if (items !== undefined && (items.length > 0 || itemsFrom < this.#state.items))
      this.#append("link-items", ITEM, itemsFrom, Buffer.concat(items.map(recordOf)));
    try {
      writeStoreFile(path, this.#json(next));
    } catch (error) {
      // Renamed: the disk holds `next` from here on, so a later write starts from it.
      if (error instanceof RenamedOnly) this.#state = next;
      throw error;
    }
    this.#state = next;
  }

  /** The state after `what`, every field of it checked before the disk is touched. */
  #next(what: AppPersist): State {
    const refuse = (why: string): never => {
      throw new LinkStoreMismatch(why);
    };
    const kept: unknown = (what as AppPersist | null | undefined)?.kept;
    if (!isRecord(kept)) return refuse("a write this store does not know");
    const { from, ids, head, putBack, fed } = kept;
    if (!isCount(from) || !Array.isArray(ids) || typeof putBack !== "boolean") {
      return refuse("a write this store does not know");
    }
    if (from > this.#state.count) refuse("ids from past the stored count");
    const next: State = { ...this.#state };
    if (head !== undefined && head !== null) {
      if (!isRecord(head) || !isCount(head.n) || !sized(head.chain, 32) || !sized(head.sig, 64)) {
        return refuse("a malformed head");
      }
      next.head = { n: head.n, chain: head.chain, sig: head.sig };
    }
    if (what.incarnation !== undefined) {
      if (!sized(what.incarnation, 16)) refuse("a malformed incarnation");
      next.incarnation = what.incarnation;
    }
    if (what.fault === true) next.fault = true;
    // The whole list, which a deletion of a channel shortens; a write with none leaves the stored one.
    if (fed !== undefined) {
      if (!Array.isArray(fed)) return refuse("a fed that is no list");
      next.fed = fed.map((entry: unknown) => {
        if (
          !isRecord(entry) ||
          !sized(entry.channel, ID) ||
          !sized(entry.device, ID) ||
          !sized(entry.name, NAME)
        ) {
          return refuse("a malformed fed name");
        }
        return { channel: entry.channel, device: entry.device, name: entry.name };
      });
    }
    next.putBack ||= putBack;
    if (!ids.every((id) => sized(id, ID))) refuse("an id that is not 32 bytes");
    next.count = from + ids.length;
    // A write with no items leaves the stored ones.
    const { itemsFrom, items } = kept;
    if (items !== undefined) {
      if (!isItemCount(itemsFrom) || !Array.isArray(items))
        return refuse("a write this store does not know");
      if (itemsFrom > this.#state.items) refuse("items from past the stored count");
      const valued = (v: unknown) => v === undefined || (sized(v, ID) && !v.every((b) => b === 0));
      if (
        !items.every(
          (i) =>
            isRecord(i) &&
            Number.isInteger(i.kind) &&
            (i.kind as number) > 0 &&
            (i.kind as number) < 256 &&
            valued(i.channel) &&
            valued(i.header),
        )
      )
        refuse("a malformed item");
      next.items = itemsFrom + items.length;
    }
    return next;
  }

  /**
   * `bytes` written at record `from` of `name` (`link-ids`, or `link-items`), records of `size` bytes, and flushed, then the file cut to their end. The cut
   * comes last so that a write that fails before any byte lands leaves the records already stored (a
   * failure part-way through a write over stored ones leaves those half replaced: accepted, it was
   * the loss of them all before); bytes left past the count by a crash between the two are never read. A write past the file's end would fill the gap with zeros,
   * read later as ids the relay never gave: refused.
   */
  #append(name: "link-ids" | "link-items", size: number, from: number, bytes: Uint8Array): void {
    const what = name === "link-ids" ? "ids" : "items";
    let fd: number;
    try {
      fd = openSync(
        this.#path(name),
        constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW,
        0o600,
      );
    } catch (error) {
      throw storeFailure(`the ${what} file cannot be opened`, error);
    }
    try {
      if (fstatSync(fd).size < from * size)
        throw new StoreError(`a cut past the ${what} file's end`);
      for (let done = 0; done < bytes.length; ) {
        const n = writeSync(fd, bytes, done, bytes.length - done, from * size + done);
        if (n === 0) throw new Error("the write made no progress");
        done += n;
      }
      fsyncSync(fd);
      const end = from * size + bytes.length;
      if (fstatSync(fd).size > end) {
        ftruncateSync(fd, end);
        fsyncSync(fd);
      }
    } catch (error) {
      throw error instanceof StoreError
        ? error
        : storeFailure(`the ${what} file cannot be written`, error);
    } finally {
      closeSync(fd);
    }
  }

  #identityFields() {
    return {
      signing: toHex(this.identity.signing),
      receiving: toHex(this.identity.receiving),
      relay: toHex(this.identity.relay),
    };
  }

  #json(s: State): string {
    return JSON.stringify({
      version: VERSION,
      ...this.#identityFields(),
      count: s.count,
      items: s.items,
      putBack: s.putBack,
      fault: s.fault,
      incarnation: s.incarnation ? toHex(s.incarnation) : null,
      head: s.head ? { n: s.head.n, chain: toHex(s.head.chain), sig: toHex(s.head.sig) } : null,
      ...(s.fed.length > 0 && {
        fed: s.fed.map((f) => ({
          channel: toHex(f.channel),
          device: toHex(f.device),
          name: toHex(f.name),
        })),
      }),
    });
  }

  /**
   * The outbox as `AppLinkOptions.outbox`, or `undefined` for none: no file, or one that does not
   * read, which is noted and written over by the next write (a creation lost that way is a channel
   * made again, an item a prompt sent again). A file that cannot be read now throws: started again
   * with nothing, the next write would drop what it holds.
   */
  loadOutbox(): AppOutbox | undefined {
    const data = readStoreFile(this.#path("outbox.json"));
    if (data === undefined) return undefined;
    try {
      const o = jsonObject(data) ?? unreadable();
      if (o.version !== OUTBOX_VERSION || !this.#belongsHere(o)) unreadable();
      const { channels, faults, pending = null, space = null, names } = o;
      if (!Array.isArray(channels) || !Array.isArray(faults)) return unreadable();
      if (!(pending === null || isRecord(pending)) || !(space === null || isRecord(space))) {
        return unreadable();
      }
      const outbox = {
        pending: revived(pending),
        channels: revived(channels),
        faults: faults.map(fromBase64),
        ...(space !== null && { space: revived(space) }),
      } as AppOutbox;
      // The names the person set that the app has not read back: one that does not read costs the
      // names alone, the rest of the outbox is the person's messages.
      if (Array.isArray(names)) {
        try {
          outbox.names = revived(names) as NonNullable<AppOutbox["names"]>;
        } catch (error) {
          if (!(error instanceof Unreadable)) throw error;
        }
      }
      return outbox;
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      this.#note("outbox-restarted");
      return undefined;
    }
  }

  /**
   * Writes the app outbox whole, as `write` does: `LinkStoreMismatch` for a value no link could
   * give, a `StoreError` for the disk (the last one written stays), `RenamedOnly` for a write that
   * took effect.
   */
  writeOutbox(what: AppOutbox): void {
    const path = this.#path("outbox.json");
    const refuse = () => new LinkStoreMismatch("an outbox this store does not know");
    if (!isRecord(what) || !Array.isArray(what.channels) || !Array.isArray(what.faults)) {
      throw refuse();
    }
    const { channels, faults, pending = null, space = null, names } = what;
    for (const entry of [pending, space]) {
      if (entry !== null && !entry.signed) throw refuse();
    }
    writeStoreFile(
      path,
      JSON.stringify({
        version: OUTBOX_VERSION,
        // The pairing it was written for: an outbox of another is never read.
        ...this.#identityFields(),
        pending: written(pending),
        channels: written(channels),
        faults: written(faults),
        ...(space !== null && { space: written(space) }),
        ...(names !== undefined && { names: written(names) }),
      }),
    );
  }
}
