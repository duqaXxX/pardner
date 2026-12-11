/**
 * What the link's three stores (`keys/`, `pairing/`, `link/`) share on
 * the disk: a folder only its owner can use, held by one process at a time, and excluded from backup
 * before anything is written in it (design 2.2 and 2.3). A backup
 * restored on another Mac would carry state bound to keys that are not there. The files of `link/`
 * and `pairing/` are read and written here too.
 *
 * The messages name no path: they reach a screen through the link's phase.
 */
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";
import { RenamedOnly, writeFileAtomic } from "../../src/platform-node/key-file.ts";

// `O_EXLOCK` of macOS's `open(2)`, as `src/core/lock.ts` takes it: `flock(LOCK_EX | LOCK_NB)` on the
// descriptor, which the kernel drops when the process dies. Node has no `flock`.
const O_EXLOCK = 0x20;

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

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown";

/** A failure of the disk as the stores word it: what failed and the system's code, never a path. */
export const storeFailure = (what: string, error: unknown) =>
  new StoreError(`${what} (${code(error)})`);

/**
 * Makes `folder` with mode 0700 if it is absent (its parent too) and takes it: refused as a
 * `StoreError` when it is a symbolic link, belongs to another owner (`owner`, the process's by
 * default; a test passes another) or has permissions other than 0700, `StoreBusy` when another
 * process holds it. `exclude` marks it excluded from backup before `prepareStore` returns, so
 * before any file is written in it; its throw refuses the setup (design 2.2, O7). The check is
 * made on the descriptor that holds the lock, so the folder checked is the folder locked. A program
 * of the same user that replaces the folder by a link after this returns is not stopped (security
 * design, section 8: a program of the same user can use the keys' files whatever is checked).
 */
export function prepareStore(
  folder: string,
  exclude: (path: string) => void,
  owner: number | undefined = process.getuid?.(),
): StoreFolder {
  try {
    mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
    try {
      mkdirSync(folder, { mode: 0o700 });
    } catch (error) {
      if (code(error) !== "EEXIST") throw error;
    }
  } catch (error) {
    throw new StoreError(`the store's folder cannot be created (${code(error)})`);
  }
  let fd: number;
  try {
    fd = openSync(
      folder,
      constants.O_RDONLY |
        constants.O_DIRECTORY |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK |
        O_EXLOCK,
    );
  } catch (error) {
    if (code(error) === "EAGAIN" || code(error) === "EWOULDBLOCK") throw new StoreBusy();
    if (code(error) === "ELOOP" || code(error) === "ENOTDIR") throw new StoreError(NOT_PRIVATE);
    throw new StoreError(`the store's folder cannot be opened (${code(error)})`);
  }
  try {
    const info = fstatSync(fd);
    if (info.uid !== owner || (info.mode & 0o777) !== 0o700) throw new StoreError(NOT_PRIVATE);
    try {
      exclude(folder);
    } catch {
      throw new StoreError("the store's folder cannot be excluded from backup");
    }
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  let open = true;
  return {
    path: folder,
    sync() {
      // The number of a closed descriptor may be another file's by now.
      if (!open) throw new StoreError("the store is closed");
      try {
        fsyncSync(fd);
      } catch (error) {
        throw new StoreError(`the store's folder cannot be written to disk (${code(error)})`);
      }
    },
    release() {
      // A second close would close whatever descriptor the number was handed to since.
      if (!open) return;
      open = false;
      closeSync(fd);
    },
  };
}

const NOT_PRIVATE =
  "the store's folder is a link, belongs to another owner or has permissions other than 0700";

/**
 * The first `upTo` bytes of the file at `path` (all of it by default), `undefined` when there is
 * none. A symbolic link is not followed; anything else that stops the read is a `StoreError`.
 */
export function readStoreFile(path: string, upTo = Number.POSITIVE_INFINITY): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (code(error) === "ENOENT") return undefined;
    throw storeFailure("a file of the store cannot be opened", error);
  }
  try {
    const out = Buffer.alloc(Math.min(fstatSync(fd).size, upTo));
    let done = 0;
    while (done < out.length) {
      const read = readSync(fd, out, done, out.length - done, done);
      if (read === 0) break; // shorter than its size said
      done += read;
    }
    return out.subarray(0, done);
  } catch (error) {
    throw storeFailure("a file of the store cannot be read", error);
  } finally {
    closeSync(fd);
  }
}

/**
 * The file at `path` whole (`writeFileAtomic`): a failure leaves the last one written and is a
 * `StoreError`; `RenamedOnly` goes up as itself, since the new file is in place.
 */
export function writeStoreFile(path: string, content: string | Uint8Array): void {
  try {
    writeFileAtomic(path, content);
  } catch (error) {
    if (error instanceof RenamedOnly) throw error;
    throw storeFailure("a file of the store cannot be written", error);
  }
}

/** Removes the file at `path`; `false` when there is none. */
export function removeStoreFile(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if (code(error) === "ENOENT") return false;
    throw storeFailure("a file of the store cannot be removed", error);
  }
}

/** The object a file of JSON holds, `undefined` for anything else. */
export function jsonObject(data: Uint8Array): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `value` is a JSON object: not null, not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Exactly `size` bytes written in lowercase hexadecimal, as bytes, or `undefined`. */
export function bytesOfHex(value: unknown, size?: number): Uint8Array | undefined {
  if (typeof value !== "string" || value.length % 2 !== 0 || /[^0-9a-f]/.test(value)) {
    return undefined;
  }
  if (size !== undefined && value.length !== size * 2) return undefined;
  return new Uint8Array(Buffer.from(value, "hex"));
}
