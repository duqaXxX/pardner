/**
 * The made keys in the Secure Enclave (design 2.2): the Swift app's `SecureEnclaveKeyStore` with the
 * CryptoKit calls made by the addon (`desktop/native/`). A key is a blob only this Mac's enclave can
 * use, kept in one file per key in the folder of the set (`<data>/keys/`). The blob is read for each
 * operation and dropped; it is not secret off this enclave.
 * Not reached by `delete`: a copy of the blob (a backup, an APFS snapshot) stays usable by any
 * program of the same user on this Mac (security design, section 8).
 */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { type KeyStore, KeyStoreFault, type KeyUse } from "../../src/platform-node/key-store.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fail, ok, type Result } from "../../src/protocol/result.ts";
import { prepareStore, StoreError, type StoreFolder } from "./store-disk.ts";

/** What `desktop/native/bridge.mm` exports: Node-API calls over CryptoKit, blobs in and out as buffers. */
export interface Addon {
  available(): boolean;
  makeSigning(): Buffer;
  makeAgreement(): Buffer;
  publicKey(blob: Buffer, use: KeyUse): Buffer;
  /** r then s, 64 bytes. */
  sign(blob: Buffer, message: Bytes): Buffer;
  /** The x coordinate of the shared point; throws with the code `bad-peer` for a point off the curve. */
  agree(blob: Buffer, peer: Bytes): Buffer;
  excludeFromBackup(path: Buffer): void;
}

/** Where `desktop/native/build.sh` leaves the addon in a checkout. */
export const DEV_ADDON = join(import.meta.dirname, "..", "out", "native", "keystore.node");

/** Loads the addon at `file`; throws when there is none or it does not load. */
export function loadAddon(file: string = DEV_ADDON): Addon {
  return createRequire(import.meta.url)(file) as Addon;
}

/** At most 200 bytes, so that `<name>.<use>` fits a file name's 255. */
const valid = (name: string) =>
  Buffer.byteLength(name) <= 200 && /^[a-z0-9-]{1,64}(\.[a-z0-9-]{1,64})*$/.test(name);

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unknown";
const unlinkQuietly = (path: string) => {
  try {
    unlinkSync(path);
  } catch {}
};
const fault = (what: string, error: unknown) => new KeyStoreFault(`${what} (${code(error)})`);

/**
 * The addon's own words (`code` `fault`) are sentences made for this; any other error is worded by
 * its kind alone, since a message may hold anything. `bad-peer` goes up as itself.
 */
function called<T>(body: () => T): T {
  try {
    return body();
  } catch (error) {
    const own = error as { code?: string; message?: string };
    if (own.code === "bad-peer") throw error;
    throw new KeyStoreFault(
      own.code === "fault" && own.message ? own.message : "the Secure Enclave key store failed",
    );
  }
}

export class SecureEnclaveKeyStore implements KeyStore {
  readonly #folder: StoreFolder;
  readonly #addon: Addon;
  #closed = false;

  /**
   * A store over `folder` (made 0700 if absent, excluded from backup before a key is written), locked
   * until `close`. Refused with a `StoreError` for a folder that is a link, another owner's or open to
   * others, and with `StoreBusy` for one another store holds; leftover temporary files are removed.
   */
  constructor(folder: string, addon: Addon = loadAddon()) {
    this.#addon = addon;
    this.#folder = prepareStore(folder, (path) => addon.excludeFromBackup(Buffer.from(path)));
    try {
      // Only with the lock held: no other store has a write in flight.
      for (const name of readdirSync(folder)) {
        if (name.startsWith(".tmp-")) unlinkQuietly(join(folder, name));
      }
    } catch (error) {
      this.#folder.release();
      throw new StoreError(`the store's folder cannot be read (${code(error)})`);
    }
  }

  /** Releases the folder's lock: a store made again over it takes it. Every call after it is refused with a `StoreError`. */
  close(): void {
    this.#closed = true;
    this.#folder.release();
  }

  /** A store with no lock reads and writes a folder another store may hold: nothing is done after `close`. */
  #assertOpen(): void {
    if (this.#closed) throw new StoreError("the store is closed");
  }

  #file(name: string, use: KeyUse) {
    return join(this.#folder.path, `${name}.${use}`);
  }

  #blob(name: string, use: KeyUse): Result<Buffer> {
    if (!valid(name)) return fail("no-such-key"); // a name the store cannot hold holds no key
    let fd: number;
    try {
      fd = openSync(this.#file(name, use), constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      if (code(error) === "ENOENT") return fail("no-such-key");
      throw fault("a key blob cannot be opened", error);
    }
    let blob: Buffer;
    try {
      blob = readFileSync(fd);
    } catch (error) {
      throw fault("a key blob cannot be read", error);
    } finally {
      closeSync(fd);
    }
    if (blob.length === 0) throw new KeyStoreFault("a key blob is empty");
    return ok(blob);
  }

  /** A temporary file, synced, linked onto the name (which never replaces), synced folder; the file is removed on any failure. */
  #write(blob: Buffer, name: string, use: KeyUse): Result<void> {
    const temporary = join(this.#folder.path, `.tmp-${randomBytes(16).toString("hex")}`);
    let fd: number;
    try {
      fd = openSync(temporary, "wx", 0o600);
    } catch (error) {
      throw fault("a key blob cannot be written", error);
    }
    try {
      for (let done = 0; done < blob.length; ) {
        const written = writeSync(fd, blob, done);
        if (written === 0) throw new Error("no progress");
        done += written;
      }
      fsyncSync(fd); // F_FULLFSYNC on macOS (libuv v1.51.0 `src/unix/fs.c`)
    } catch (error) {
      closeSync(fd);
      unlinkQuietly(temporary);
      throw fault("a key blob cannot be written", error);
    }
    closeSync(fd);
    const target = this.#file(name, use);
    try {
      linkSync(temporary, target);
    } catch (error) {
      unlinkQuietly(temporary);
      if (code(error) === "EEXIST") return fail("key-exists");
      throw fault("a key blob cannot be put in place", error);
    }
    unlinkQuietly(temporary);
    try {
      this.#folder.sync();
    } catch {
      unlinkQuietly(target);
      try {
        this.#folder.sync();
      } catch {}
      throw new KeyStoreFault("the keys folder cannot be written to disk");
    }
    return ok(undefined);
  }

  make(name: string, use: KeyUse): Result<Bytes> {
    this.#assertOpen();
    if (!valid(name)) return fail("bad-input");
    if (this.has(name)) return fail("key-exists");
    const blob = called(() =>
      use === "sign" ? this.#addon.makeSigning() : this.#addon.makeAgreement(),
    );
    // Before the file: a key whose public half cannot be read is never kept.
    const publicKey = called(() => this.#addon.publicKey(blob, use));
    const written = this.#write(blob, name, use);
    return written.ok ? ok(new Uint8Array(publicKey)) : written;
  }

  publicKey(name: string): Result<Bytes> {
    this.#assertOpen();
    const use = this.has(name, "sign") ? "sign" : "receive";
    const blob = this.#blob(name, use);
    return blob.ok
      ? ok(new Uint8Array(called(() => this.#addon.publicKey(blob.value, use))))
      : blob;
  }

  sign(name: string, message: Bytes): Result<Bytes> {
    this.#assertOpen();
    const blob = this.#blob(name, "sign");
    return blob.ok ? ok(new Uint8Array(called(() => this.#addon.sign(blob.value, message)))) : blob;
  }

  agree(name: string, peer: Bytes): Result<Bytes> {
    this.#assertOpen();
    const blob = this.#blob(name, "receive");
    if (!blob.ok) return blob;
    let agreed: Uint8Array | undefined;
    try {
      agreed = called(() => this.#addon.agree(blob.value, peer));
      return ok(new Uint8Array(agreed)); // the caller erases this copy (`openWith`)
    } catch (error) {
      if ((error as { code?: string }).code === "bad-peer") return fail("open-failed");
      throw error;
    } finally {
      agreed?.fill(0); // the addon's own buffer holds the shared secret until it is collected
    }
  }

  /** `unlink`, then the folder is synced. A failed `unlink` is `io-failed` and the key stays; a failed sync after it is `io-failed` too: the key is gone from the folder, but its removal is not on the disk and it may reappear after a crash. */
  delete(name: string): Result<void> {
    this.#assertOpen();
    if (!valid(name)) return fail("no-such-key");
    for (const use of ["sign", "receive"] as const) {
      if (!this.has(name, use)) continue;
      try {
        unlinkSync(this.#file(name, use));
      } catch {
        return fail("io-failed");
      }
      try {
        this.#folder.sync();
      } catch {
        return fail("io-failed");
      }
      return ok(undefined);
    }
    return fail("no-such-key");
  }

  has(name: string, use?: KeyUse): boolean {
    this.#assertOpen();
    if (!valid(name)) return false;
    return use === undefined
      ? this.has(name, "sign") || this.has(name, "receive")
      : existsSync(this.#file(name, use));
  }
}
