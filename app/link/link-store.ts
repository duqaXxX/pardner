/**
 * The link's state between launches (P1 design 2.3): the relay's newest head, the incarnation, a put-back, a fault and the names covered
 * outside the relay's sequence (`fed`). No key. One file, `link.json`, written whole. What the device read is in its copy
 * (`copy-store.ts`). A second file, `outbox.json`, holds the app's own outbox, written whole
 * with bytes in base64: the text of the messages waiting to be sent, never a file's, and the names set and not read
 * back. A phone's push registration is in it without its note key, which no file holds in the clear (keys design 7).
 */

/// <reference lib="esnext.typedarrays" />
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { isStoredHead } from "../../src/protocol/app-store.ts";
import { isBytes, isCount, sized, toHex } from "../../src/protocol/bytes.ts";
import type { AppOutbox, AppPersist, Stored } from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { ID_SIZE, NAME_SIZE } from "../../src/protocol/records.ts";
import { isRecord } from "../../src/values.ts";
import { join } from "./path.ts";
import {
  bytesOfHex,
  jsonObject,
  prepareStore,
  readStoreFile,
  removeStoreFile,
  StoreError,
  type StoreFolder,
  type StoreHost,
  writeStoreFile,
} from "./store-disk.ts";

/** The pairing a store belongs to: the device's two public keys and the id of the relay's key. A store of another is never read. */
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
export type LinkStoreNote = "link-store-restarted" | "outbox-restarted";

type Fed = AppPersist["kept"]["fed"][number];
/** What `link.json` holds besides the identity. */
interface State {
  head: Stored["head"];
  putBack: boolean;
  fault: boolean;
  incarnation: Bytes | undefined;
  fed: Fed[];
}
const fresh = (): State => ({
  head: undefined,
  putBack: false,
  fault: false,
  incarnation: undefined,
  fed: [],
});

const VERSION = 1;
const OUTBOX_VERSION = 2;
/** The index of every item read, which the app kept until it had a copy of the conversation: a load removes it. */
const INDEX_FILES = ["link-ids", "link-items"];
const FILES = ["link.json", ...INDEX_FILES, "outbox.json", "link.json.tmp", "outbox.json.tmp"];

/** The file does not read as this store's: it is started again. */
class Unreadable extends Error {}
const unreadable = (): never => {
  throw new Unreadable();
};
const hexed = (value: unknown, size: number): Bytes => bytesOfHex(value, size) ?? unreadable();

// The outbox's fields that hold bytes, in base64 in the file.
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
  // Checked whole first: the decoder takes blanks and unpadded text.
  if (typeof text !== "string" || text.length % 4 !== 0) return unreadable();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return unreadable();
  return Uint8Array.fromBase64(text);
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
  if (isBytes(value)) return value.toBase64();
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
  readonly #host: StoreHost;
  readonly #note: (note: LinkStoreNote) => void;
  #state = fresh();
  #claimed = false;
  #closed = false;

  /**
   * Takes the folder (`prepareStore`: made 0700, locked, excluded from backup by `exclude` before
   * its first file; `StoreBusy` when another process holds it).
   */
  constructor(
    host: StoreHost,
    folder: string,
    identity: LinkIdentity,
    exclude: (path: string) => void,
    note: (note: LinkStoreNote) => void = () => {},
  ) {
    this.identity = identity;
    this.#host = host;
    this.#note = note;
    this.#folder = prepareStore(host.disk, folder, exclude);
  }

  /**
   * Removes the link's files from `folder` (Pair again erases the link store after the keys: they
   * belong to keys that are gone). The folder stays; `StoreBusy` while a store holds it.
   */
  static erase(host: StoreHost, folder: string, exclude: (path: string) => void): void {
    const held = prepareStore(host.disk, folder, exclude);
    try {
      // The temporary names too: a write that stopped before its rename leaves one.
      for (const name of FILES) removeStoreFile(host.disk, join(folder, name));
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
   * store would write over each other's state. `StoreClaimed` while another holds it, and once it is closed.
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
   * next write. A file that cannot be read now throws: started again, it would lose the head it holds.
   */
  load(): Stored | undefined {
    this.#state = fresh();
    this.#removeIndex();
    const data = readStoreFile(this.#host.disk, this.#path("link.json"));
    if (data === undefined) return undefined;
    let state: State;
    try {
      state = this.#read(data);
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      this.#note("link-store-restarted");
      return undefined;
    }
    this.#state = state;
    return { ...state, fed: [...state.fed] };
  }

  #removeIndex(): void {
    for (const name of INDEX_FILES)
      try {
        removeStoreFile(this.#host.disk, this.#path(name));
      } catch (error) {
        // Nothing reads it: the next load tries again.
        if (!(error instanceof StoreError)) throw error;
      }
  }

  #read(data: Bytes): State {
    const o = jsonObject(this.#host.crypto, data) ?? unreadable();
    if (o.version !== VERSION || !this.#belongsHere(o)) unreadable();
    const { putBack, fault, head, fed = [] } = o;
    if (typeof putBack !== "boolean" || typeof fault !== "boolean") return unreadable();
    const state: State = { ...fresh(), putBack, fault };
    if (o.incarnation !== null) state.incarnation = hexed(o.incarnation, 16);
    if (head !== null) {
      if (!isRecord(head) || !isCount(head.n)) return unreadable();
      state.head = { n: head.n, chain: hexed(head.chain, 32), mark: hexed(head.mark, 32) };
    }
    if (!Array.isArray(fed)) return unreadable();
    state.fed = fed.map((entry: unknown) => {
      if (!isRecord(entry)) return unreadable();
      return {
        channel: hexed(entry.channel, ID_SIZE),
        device: hexed(entry.device, ID_SIZE),
        name: hexed(entry.name, NAME_SIZE),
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
    try {
      writeStoreFile(this.#host, path, this.#json(next));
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
    const { head, putBack, fed } = kept;
    if (typeof putBack !== "boolean") return refuse("a write this store does not know");
    const next: State = { ...this.#state };
    if (head !== undefined && head !== null) {
      if (!isStoredHead(head)) return refuse("a malformed head");
      next.head = { n: head.n, chain: head.chain, mark: head.mark };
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
          !sized(entry.channel, ID_SIZE) ||
          !sized(entry.device, ID_SIZE) ||
          !sized(entry.name, NAME_SIZE)
        ) {
          return refuse("a malformed fed name");
        }
        return { channel: entry.channel, device: entry.device, name: entry.name };
      });
    }
    next.putBack ||= putBack;
    return next;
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
      putBack: s.putBack,
      fault: s.fault,
      incarnation: s.incarnation ? toHex(s.incarnation) : null,
      head: s.head ? { n: s.head.n, chain: toHex(s.head.chain), mark: toHex(s.head.mark) } : null,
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
    const data = readStoreFile(this.#host.disk, this.#path("outbox.json"));
    if (data === undefined) return undefined;
    try {
      const o = jsonObject(this.#host.crypto, data) ?? unreadable();
      if (o.version !== OUTBOX_VERSION || !this.#belongsHere(o)) unreadable();
      const { channels, pending = null, space = null, names } = o;
      if (!Array.isArray(channels)) return unreadable();
      if (!(pending === null || isRecord(pending)) || !(space === null || isRecord(space))) {
        return unreadable();
      }
      const outbox = {
        pending: revived(pending),
        channels: revived(channels),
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
    if (!isRecord(what) || !Array.isArray(what.channels)) throw refuse();
    const { channels, pending = null, space = null, names } = what;
    for (const entry of [pending, space]) {
      if (entry !== null && !entry.signed) throw refuse();
    }
    writeStoreFile(
      this.#host,
      path,
      JSON.stringify({
        version: OUTBOX_VERSION,
        // The pairing it was written for: an outbox of another is never read.
        ...this.#identityFields(),
        pending: written(pending),
        channels: written(channels),
        ...(space !== null && { space: written(space) }),
        ...(names !== undefined && { names: written(names) }),
      }),
    );
  }
}
