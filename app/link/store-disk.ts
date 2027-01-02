/**
 * What the link's stores (`keys/`, `pairing/`, `link/`, `copy/`) share on
 * the disk: a folder only its owner can use, held by one process at a time, and excluded from backup
 * before anything is written in it (design 2.2 and 2.3). A backup
 * restored on another Mac would carry state bound to keys that are not there. The files of `link/`,
 * `pairing/` and `copy/` are read and written here too.
 *
 * The messages name no path: they reach a screen through the link's phase.
 */
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { hexBytes } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { isRecord } from "../../src/values.ts";
import type { Code, Disk, Enclave, LinkHost, Read, WriteOptions } from "./host.ts";

/** What the stores ask of the machine. */
export type StoreHost = Pick<LinkHost, "crypto" | "disk">;

/** A store's folder is not one a store may use, or its disk failed: the message says which. */
export class StoreError extends Error {}

/** Another process holds the store's folder. */
export class StoreBusy extends StoreError {
  constructor() {
    super("another copy of Pardner is running and holds the store");
  }
}

/** A folder opened, checked, excluded from backup and locked: the lock lasts until `release`. */
export interface StoreFolder {
  readonly path: string;
  /** The folder's entries to the disk (`fsync` is `F_FULLFSYNC` on macOS, libuv `fs.c`). */
  sync(): void;
  /** Releases the lock. A second call does nothing. */
  release(): void;
}

/** A failure of the disk as the stores word it: what failed and the system's code, never a path. */
export const storeFailure = (what: string, code: Code) => new StoreError(`${what} (${code})`);

/**
 * Takes `folder` (`Disk.takeFolder`: made 0700 if it is absent, its parent too, and locked): refused
 * as a `StoreError` when it is a symbolic link, belongs to another owner or has permissions other
 * than 0700, `StoreBusy` when another process holds it. `exclude` marks it excluded from backup
 * before `prepareStore` returns, so before any file is written in it; its throw refuses the setup
 * (design 2.2, O7). The check is made on the descriptor that holds the lock, so the folder checked is
 * the folder locked. A program of the same user that replaces the folder by a link after this
 * returns is not stopped (security design, section 8: a program of the same user can use the keys'
 * files whatever is checked).
 */
export function prepareStore(
  disk: Pick<Disk, "takeFolder">,
  folder: string,
  exclude: (path: string) => void,
): StoreFolder {
  const taken = disk.takeFolder(folder);
  if (taken.is === "busy") throw new StoreBusy();
  if (taken.is === "not-private") throw new StoreError(NOT_PRIVATE);
  if (taken.is === "not-made")
    throw storeFailure("the store's folder cannot be created", taken.code);
  if (taken.is === "not-opened")
    throw storeFailure("the store's folder cannot be opened", taken.code);
  const held = taken.folder;
  try {
    exclude(folder);
  } catch {
    held.release();
    throw new StoreError("the store's folder cannot be excluded from backup");
  }
  let open = true;
  return {
    path: folder,
    sync() {
      if (!open) throw new StoreError("the store is closed");
      const synced = held.sync();
      if (synced.is !== "ok")
        throw storeFailure("the store's folder cannot be written to disk", synced.code);
    },
    release() {
      open = false;
      held.release();
    },
  };
}

/** The enclave's exclusion from backup as `prepareStore` takes it: its fault is thrown. */
export const excluding = (enclave: Enclave) => (path: string) => {
  const excluded = enclave.excludeFromBackup(path);
  if (excluded.is === "fault") throw new Error(excluded.message);
};

const NOT_PRIVATE =
  "the store's folder is a link, belongs to another owner or has permissions other than 0700";

/** A read of `disk` as the stores word it: `undefined` when there is none. */
export function bytesRead(
  read: Read,
  unopened: string,
  unread: string,
  failure: (what: string, code: Code) => Error,
): Bytes | undefined {
  if (read.is === "ok") return read.bytes;
  if (read.is === "absent") return undefined;
  // A phone's locked data: of these stores' files, the copy's alone (`copy/`) have the class that does this.
  if (read.is === "protected") throw failure(unread, "protected");
  throw failure(read.step === "open" ? unopened : unread, read.code);
}

/**
 * The first `upTo` bytes of the file at `path` (all of it by default), `undefined` when there is
 * none. A symbolic link is not followed; anything else that stops the read is a `StoreError`.
 */
export const readStoreFile = (disk: Disk, path: string, upTo?: number): Bytes | undefined =>
  bytesRead(
    disk.read(path, upTo),
    "a file of the store cannot be opened",
    "a file of the store cannot be read",
    storeFailure,
  );

/**
 * The file at `path` whole (`Disk.writeAtomic`): a failure leaves the last one written and is a
 * `StoreError`; `RenamedOnly` goes up as itself, since the new file is in place.
 */
export function writeStoreFile(
  host: StoreHost,
  path: string,
  content: string | Uint8Array,
  options?: WriteOptions,
): void {
  const bytes = typeof content === "string" ? host.crypto.utf8Encode(content) : content;
  const wrote = host.disk.writeAtomic(path, bytes as Bytes, options);
  if (wrote.is === "not-flushed") throw new RenamedOnly();
  if (wrote.is === "failed")
    throw storeFailure("a file of the store cannot be written", wrote.code);
}

/** Runs `write` for a caller to which a file renamed into place is written: `RenamedOnly` says that its folder alone was not flushed. */
export function renamedCounts(write: () => void): void {
  try {
    write();
  } catch (error) {
    if (!(error instanceof RenamedOnly)) throw error;
  }
}

/** Removes the file at `path`; `false` when there is none. */
export function removeStoreFile(disk: Pick<Disk, "remove">, path: string): boolean {
  const removed = disk.remove(path);
  if (removed.is === "failed")
    throw storeFailure("a file of the store cannot be removed", removed.code);
  return removed.is === "ok";
}

/** The object a file of JSON holds, `undefined` for anything else. */
export function jsonObject(
  crypto: StoreHost["crypto"],
  data: Bytes,
): Record<string, unknown> | undefined {
  try {
    const text = crypto.utf8Decode(data);
    // A byte order mark, which the primitive keeps, is no part of the JSON.
    const value: unknown = JSON.parse(
      (text?.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as string,
    );
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Exactly `size` bytes written in lowercase hexadecimal, as bytes, or `undefined`. */
export function bytesOfHex(value: unknown, size?: number): Bytes | undefined {
  const bytes = hexBytes(value);
  return size === undefined || bytes?.length === size ? bytes : undefined;
}
