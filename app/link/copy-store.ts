/**
 * The copy's folder on disk (local copy design 5): the sealed key, `state` and one file for each thread, read and written by
 * name. What the files hold is the protocol's (`copy-box.ts`). The folder is taken as the link's is, by one process at a
 * time. On the iPhone no file is readable while the phone is locked.
 */
import type { CopyDisk } from "../../src/protocol/app-link-types.ts";
import { COPY_KEY, STATE } from "../../src/protocol/copy-box.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { Disk } from "./host.ts";
import { join } from "./path.ts";
import {
  prepareStore,
  readStoreFile,
  removeStoreFile,
  renamedCounts,
  StoreError,
  type StoreFolder,
  type StoreHost,
  storeFailure,
  writeStoreFile,
} from "./store-disk.ts";

/** The names in `folder`; none when there is no such folder. */
function namesIn(disk: Disk, folder: string): string[] {
  const listed = disk.list(folder);
  if (listed.is === "failed") throw storeFailure("the store's folder cannot be read", listed.code);
  return listed.is === "ok" ? listed.names : [];
}

/**
 * The first step of every erasure of a copy (design 9): removes the key from `held`, its temporary name too (a write that
 * stopped before its rename leaves one), and flushes the folder, so that what the disk still holds of a file cannot be
 * opened.
 */
function removeKey(disk: Pick<Disk, "remove">, held: StoreFolder): void {
  for (const name of [COPY_KEY, `${COPY_KEY}.tmp`]) removeStoreFile(disk, join(held.path, name));
  held.sync();
}

/** The second step (`removeKey` before it): every file left in `held`, and the folder flushed again. */
function removeFiles(disk: Disk, held: StoreFolder): void {
  for (const name of namesIn(disk, held.path)) removeStoreFile(disk, join(held.path, name));
  held.sync();
}

/** Takes `folder` and erases the copy's key in it (`removeKey`). `then` runs next, with the folder still held. */
export function eraseCopyKey(
  disk: Pick<Disk, "takeFolder" | "remove">,
  folder: string,
  exclude: (path: string) => void,
  then?: (held: StoreFolder) => void,
): void {
  const held = prepareStore(disk, folder, exclude);
  try {
    removeKey(disk, held);
    then?.(held);
  } finally {
    held.release();
  }
}

export class CopyStore implements CopyDisk {
  readonly #folder: StoreFolder;
  readonly #host: StoreHost;
  #closed = false;

  /** Takes the folder (`prepareStore`; `StoreBusy` when another process holds it). */
  constructor(host: StoreHost, folder: string, exclude: (path: string) => void) {
    this.#host = host;
    this.#folder = prepareStore(host.disk, folder, exclude);
  }

  /** Removes the copy's files from `folder`, the key first (`eraseCopyKey`). The folder stays; `StoreBusy` while a store holds it. */
  static erase(host: StoreHost, folder: string, exclude: (path: string) => void): void {
    eraseCopyKey(host.disk, folder, exclude, (held) => removeFiles(host.disk, held));
  }

  /** Removes the copy's files, the key first (`removeKey`): the folder stays, and the store goes on in it. */
  erase(): void {
    this.#open(); // a closed store holds the folder no more
    removeKey(this.#host.disk, this.#folder);
    removeFiles(this.#host.disk, this.#folder);
  }

  /** Gives the folder's lock back, once the last write is done. A second call does nothing. */
  close(): void {
    this.#closed = true;
    this.#folder.release();
  }

  list(): string[] {
    return namesIn(this.#host.disk, this.#open());
  }

  read(name: string): Bytes | undefined {
    return readStoreFile(this.#host.disk, join(this.#open(), name));
  }

  write(name: string, bytes: Bytes): void {
    // A thread's file is not waited for: one the drive lost does not open, and the thread is fetched again (design 5).
    const thread = name !== COPY_KEY && name !== STATE;
    // A throw for a file in place would say the file before is there.
    renamedCounts(() =>
      writeStoreFile(this.#host, join(this.#open(), name), bytes, {
        protection: "complete",
        ...(thread && { durable: false, refetchable: true }),
      }),
    );
  }

  remove(name: string): void {
    removeStoreFile(this.#host.disk, join(this.#open(), name));
  }

  /** The folder's path, while the store holds its lock. */
  #open(): string {
    if (this.#closed) throw new StoreError("the store is closed");
    return this.#folder.path;
  }
}
