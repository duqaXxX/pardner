/**
 * The made keys in the Secure Enclave (design 2.2), with the CryptoKit calls made by the host
 * (`LinkHost.enclave`: the addon of `desktop/native/` on the Mac). A key is a blob only this
 * machine's enclave can use, kept in one file per key in the folder of the set (`<data>/keys/`); a
 * receiving key's file holds two, P-256's and ML-KEM's, so that the pair is made and removed as one.
 * The blob is read for each operation and dropped; it is not secret off this enclave.
 * Not reached by `delete`: a copy of the blob (a backup, an APFS snapshot) stays usable by any
 * program of the same user on this Mac (security design, section 8).
 */
import { type KeyStore, KeyStoreFault, type KeyUse } from "../../src/platform-js/key-store.ts";
import { concat, decode, toHex, utf8Length, Writer } from "../../src/protocol/bytes.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fail, ok, type Result } from "../../src/protocol/result.ts";
import type { Code, Enclave, Enclaved, LinkHost } from "./host.ts";
import { join } from "./path.ts";
import { bytesRead, excluding, prepareStore, StoreError, type StoreFolder } from "./store-disk.ts";

/** What the key store asks of the machine. */
export type KeyHost = Pick<LinkHost, "crypto" | "disk" | "enclave">;

/** At most 200 bytes, so that `<name>.<use>` fits a file name's 255. */
const valid = (name: string) =>
  utf8Length(name) <= 200 && /^[a-z0-9-]{1,64}(\.[a-z0-9-]{1,64})*$/.test(name);

const fault = (what: string, code: Code) => new KeyStoreFault(`${what} (${code})`);

/** The uses a key of the store has: a P-256 signing key is a bot's alone, in its key file. */
const USES = ["sign", "receive", "p256-receive"] as const;
type StoreUse = (typeof USES)[number];

/** The P-256 and the ML-KEM blob of a receiving key's file. */
function halves(blob: Bytes) {
  const read = decode(blob, (r) => ({ agreement: r.var(), kem: r.var() }));
  if (!read.ok) throw new KeyStoreFault("a key blob cannot be read");
  return read.value;
}

/** The bytes the enclave gave, or its failure in its own sentence. */
export function given(outcome: Enclaved): Bytes {
  if (outcome.is === "fault") throw new KeyStoreFault(outcome.message);
  return outcome.bytes;
}

/** An agreement as a key store answers it: a point off the curve opens nothing. */
export const agreement = (outcome: ReturnType<Enclave["agree"]>): Result<Bytes> =>
  outcome.is === "bad-peer" ? fail("open-failed") : ok(given(outcome));

export class SecureEnclaveKeyStore implements KeyStore {
  readonly #folder: StoreFolder;
  readonly #host: KeyHost;
  #closed = false;

  /**
   * A store over `folder` (made 0700 if absent, excluded from backup before a key is written), locked
   * until `close`. Refused with a `StoreError` for a folder that is a link, another owner's or open to
   * others, and with `StoreBusy` for one another store holds; leftover temporary files are removed.
   */
  constructor(host: KeyHost, folder: string) {
    this.#host = host;
    this.#folder = prepareStore(host.disk, folder, excluding(host.enclave));
    // Only with the lock held: no other store has a write in flight.
    const listed = host.disk.list(folder);
    if (listed.is !== "ok") {
      this.#folder.release();
      const code = listed.is === "absent" ? "ENOENT" : listed.code;
      throw new StoreError(`the store's folder cannot be read (${code})`);
    }
    for (const name of listed.names) {
      if (name.startsWith(".tmp-")) host.disk.remove(join(folder, name));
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

  #file(name: string, use: StoreUse) {
    return join(this.#folder.path, `${name}.${use}`);
  }

  #blob(name: string, use: StoreUse): Result<Bytes> {
    if (!valid(name)) return fail("no-such-key"); // a name the store cannot hold holds no key
    const blob = bytesRead(
      this.#host.disk.read(this.#file(name, use)),
      "a key blob cannot be opened",
      "a key blob cannot be read",
      fault,
    );
    if (blob === undefined) return fail("no-such-key");
    if (blob.length === 0) throw new KeyStoreFault("a key blob is empty");
    return ok(blob);
  }

  /** A temporary file, synced, linked onto the name (which never replaces), synced folder; the file is removed on any failure. */
  #write(blob: Bytes, name: string, use: StoreUse): Result<void> {
    const { crypto, disk } = this.#host;
    const temporary = join(this.#folder.path, `.tmp-${toHex(crypto.random(16))}`);
    const target = this.#file(name, use);
    const made = disk.createExclusive(target, temporary, blob);
    if (made.is === "exists") return fail("key-exists");
    if (made.is === "failed") {
      const what = made.step === "write" ? "written" : "put in place";
      throw fault(`a key blob cannot be ${what}`, made.code);
    }
    try {
      this.#folder.sync();
    } catch {
      disk.remove(target);
      try {
        this.#folder.sync();
      } catch {}
      throw new KeyStoreFault("the keys folder cannot be written to disk");
    }
    return ok(undefined);
  }

  /** A new blob of `use` and the public key it gives: ML-KEM's key then P-256's point for a receiving key. */
  #made(use: StoreUse): { blob: Bytes; publicKey: Bytes } {
    const { enclave } = this.#host;
    if (use === "sign") {
      const blob = given(enclave.makeMldsa());
      return { blob, publicKey: this.#publicOf(use, blob) };
    }
    const agreement = given(enclave.makeAgreement());
    const blob =
      use === "receive"
        ? new Writer().var(agreement).var(given(enclave.makeMlkem())).bytes()
        : agreement;
    return { blob, publicKey: this.#publicOf(use, blob) };
  }

  #publicOf(use: StoreUse, blob: Bytes): Bytes {
    const { enclave } = this.#host;
    if (use === "sign") return given(enclave.mldsaPublic(blob));
    if (use === "p256-receive") return given(enclave.publicKey(blob));
    const { agreement, kem } = halves(blob);
    return concat([given(enclave.mlkemPublic(kem)), given(enclave.publicKey(agreement))]);
  }

  make(name: string, use: KeyUse): Result<Bytes> {
    this.#assertOpen();
    if (!valid(name) || use === "p256-sign") return fail("bad-input");
    if (this.has(name)) return fail("key-exists");
    // The public half is read before the file: a key whose public half cannot be read is never kept.
    const { blob, publicKey } = this.#made(use);
    const written = this.#write(blob, name, use);
    return written.ok ? ok(publicKey) : written;
  }

  publicKey(name: string): Result<Bytes> {
    this.#assertOpen();
    const use = USES.find((of) => this.has(name, of));
    if (!use) return fail("no-such-key");
    const blob = this.#blob(name, use);
    return blob.ok ? ok(this.#publicOf(use, blob.value)) : blob;
  }

  sign(name: string, message: Bytes): Result<Bytes> {
    this.#assertOpen();
    const blob = this.#blob(name, "sign");
    return blob.ok ? ok(given(this.#host.enclave.mldsaSign(blob.value, message))) : blob;
  }

  agree(name: string, peer: Bytes): Result<Bytes> {
    this.#assertOpen();
    const use = this.has(name, "receive") ? "receive" : "p256-receive";
    const blob = this.#blob(name, use);
    if (!blob.ok) return blob;
    const key = use === "receive" ? halves(blob.value).agreement : blob.value;
    // The bytes are new memory the caller erases (`openWith`).
    return agreement(this.#host.enclave.agree(key, peer));
  }

  decapsulate(name: string, ciphertext: Bytes): Result<Bytes> {
    this.#assertOpen();
    const blob = this.#blob(name, "receive");
    return blob.ok
      ? ok(given(this.#host.enclave.mlkemDecapsulate(halves(blob.value).kem, ciphertext)))
      : blob;
  }

  /** `unlink`, then the folder is synced. A failed `unlink` is `io-failed` and the key stays; a failed sync after it is `io-failed` too: the key is gone from the folder, but its removal is not on the disk and it may reappear after a crash. */
  delete(name: string): Result<void> {
    this.#assertOpen();
    if (!valid(name)) return fail("no-such-key");
    for (const use of USES) {
      if (!this.has(name, use)) continue;
      if (this.#host.disk.remove(this.#file(name, use)).is !== "ok") return fail("io-failed");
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
      ? USES.some((of) => this.has(name, of))
      : use !== "p256-sign" && this.#host.disk.exists(this.#file(name, use));
  }
}
