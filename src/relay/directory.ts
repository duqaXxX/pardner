/**
 * Design 3.1, 3.5 and 3.7: the relay's directory. One process holds it (a lock on the directory's
 * own descriptor), it is in one of three conditions at every start, it carries a mark once the
 * relay failed closed, and rule 11 checks it is still the one the relay read.
 */
import { createPrivateKey, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { createNodePlatform, type NodePlatform, nodeHpke } from "../platform-node/platform.ts";
import { nodePrimitives } from "../platform-node/primitives.ts";
import { KEY_FILE } from "../platform-node/relay-folder.ts";
import { bytesEqual, Writer } from "../protocol/bytes.ts";
import { relayKeyId } from "../protocol/ids.ts";
import { encodeHead, encodeRelayProof, type RelayHead } from "../protocol/proofs.ts";
import { PUSH_ENVIRONMENTS, type PushEnvironment } from "../protocol/push.ts";
import { fileHeader, type Journal } from "./journal.ts";
import type { Log } from "./log.ts";
import type { Rounds, Seam } from "./round.ts";

// `O_EXLOCK` of macOS's `open(2)`, as `src/core/lock.ts` uses it; Node does not export it.
const O_EXLOCK = 0x20;
const MARK = "failed-closed";
/** The file of the folder that holds the APNs key of `environment` (push design 7). */
export const pushKeyFile = (environment: PushEnvironment) => `apns-${environment}.json`;
const KNOWN = new Set([
  KEY_FILE,
  "enrol",
  "journal",
  "blobs",
  MARK,
  `tmp-${MARK}`,
  // The APNs keys of `push-key`, one per environment, a stopped store's half file included.
  ...PUSH_ENVIRONMENTS.flatMap((e) => [pushKeyFile(e), `${pushKeyFile(e)}.tmp`]),
]);
// A rewrite that stopped before its rename leaves its copy under one of these names (start.ts removes it).
const REWRITE = /^journal\.tmp$/;
const told = new Set<string>();

/** Another process holds the directory. */
export class HeldElsewhere extends Error {}

export type Condition =
  { state: "none" } | { state: "whole"; keys: RelayKeys } | { state: "not whole"; why: string };

/**
 * Locks `dir` for this process, on a descriptor that also serves its `fsync` and rule 11. Node
 * reports the lock held as `EAGAIN`, macOS's `EWOULDBLOCK` (design 2.3).
 */
export function lockDirectory(dir: string): number {
  // Linux has no `O_EXLOCK` and Windows ignores the flag: an unlocked descriptor would let two relays write (invariant 7).
  if (process.platform !== "darwin") throw new Error("the relay's lock exists on macOS only");
  try {
    return openSync(
      dir,
      constants.O_RDONLY | constants.O_DIRECTORY | O_EXLOCK | constants.O_NONBLOCK,
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "EAGAIN" || code === "EWOULDBLOCK") {
      throw new HeldElsewhere("another relay holds the directory", { cause: error });
    }
    throw error;
  }
}

/** The relay's two keys from its folder's 32 bytes (keys design 3): ML-DSA for each opening, and the secret of its heads' marks. */
export function relayKeys(secret: Uint8Array) {
  // A platform of its own, so that a start again in one process can import the key again.
  const platform = createNodePlatform();
  const made = platform.importKey("relay-key", "sign", nodeHpke.deriveSigningSeed(secret));
  if (!made.ok) throw new Error("the relay key cannot be used");
  const publicKey = made.value;
  const id = relayKeyId(platform, publicKey);
  const markKey = nodeHpke.partOf(secret, "relay-mark", 32);
  const mark = (head: RelayHead) => nodePrimitives.hmacSha256(markKey, encodeHead(head));
  return {
    publicKey,
    /** The relay key's id: what a device is given, and what the journal names. */
    id,
    mark,
    /** Whether `given` is this relay's mark over `head`, a head of this relay. */
    marked: (head: RelayHead, given: Uint8Array): boolean =>
      bytesEqual(head.relay, id) && given.length === 32 && timingSafeEqual(mark(head), given),
    /** What `hello` carries besides its nonce: the public key, and its signature over this connection (keys design 6). */
    proof(relayNonce: Uint8Array, relayBinding: Uint8Array) {
      const signed = platform.sign("relay-key", encodeRelayProof(relayNonce, relayBinding));
      if (!signed.ok) throw new Error("the relay key cannot sign");
      return { relayKey: publicKey, sig: signed.value };
    },
  };
}
export type RelayKeys = ReturnType<typeof relayKeys>;

function startsWith(path: string, expected: Uint8Array): boolean {
  const fd = openSync(path, "r");
  try {
    const got = Buffer.alloc(expected.length);
    return readSync(fd, got, 0, got.length, 0) === got.length && bytesEqual(got, expected);
  } finally {
    closeSync(fd);
  }
}

/** Which of the three conditions `dir` is in (design 3.1); never repairs or writes. */
export function inspect(dir: string, log: Log): Condition {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => !name.startsWith("."));
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return { state: "none" };
    return { state: "not whole", why: "the directory cannot be read" };
  }
  if (names.length === 0) return { state: "none" };
  for (const name of names) {
    const key = join(dir, name);
    if (!KNOWN.has(name) && !REWRITE.test(name) && !told.has(key)) {
      told.add(key);
      log.warning("unknown file in the directory, ignored");
    }
  }
  let keys: RelayKeys;
  try {
    keys = relayKeys(readFileSync(join(dir, KEY_FILE)));
  } catch {
    return { state: "not whole", why: "key is missing or not a key" };
  }
  let holds = false;
  try {
    holds = startsWith(join(dir, "journal"), fileHeader(keys.id));
  } catch {}
  if (!holds) return { state: "not whole", why: "journal is missing or names another key" };
  try {
    if (!statSync(join(dir, "blobs")).isDirectory()) throw new Error();
  } catch {
    return { state: "not whole", why: "blobs is missing" };
  }
  return { state: "whole", keys };
}

/** Whether the mark of design 3.5 is there: the relay serves nothing, for good. */
export function failedClosed(dir: string): boolean {
  return existsSync(join(dir, MARK));
}

const marks = new WeakMap<Rounds, Promise<void>>();

/**
 * Writes the mark (the time in milliseconds, the first position where the record given back left
 * the sequence): whole in a `tmp-` file, synced, renamed to its name, then the directory synced
 * (design 3.5). Resolves when all of it is on disk. A failure before the rename leaves no mark
 * under its name; a failure after it (the directory's sync) leaves a whole mark, and the relay
 * then starts failed closed. Either way it stops the relay. A second call joins the first,
 * whatever its position.
 */
export function writeMark(
  rounds: Rounds,
  seam: Seam,
  dir: string,
  dirFd: number,
  firstPosition: number,
): Promise<void> {
  const first = marks.get(rounds);
  if (first !== undefined) return first;
  const done = (async () => {
    const tmp = join(dir, `tmp-${MARK}`);
    const fd = rounds.guard("mark", () => openSync(tmp, "w", 0o600));
    const bytes = new Writer().u64(seam.now()).u64(firstPosition).bytes();
    await rounds.wait(rounds.write("mark", fd, bytes));
    rounds.guard("mark", () => renameSync(tmp, join(dir, MARK)));
    rounds.close(fd);
    await rounds.wait(rounds.touch("directory", dirFd));
  })();
  marks.set(rounds, done);
  return done;
}

/**
 * Rule 11 (design 3.7): which check found the directory changed under the relay, or null. The
 * directory and the journal are the files the relay opened; the size and the last 64 bytes are
 * what it last wrote.
 */
export function changed(dir: string, lockFd: number, journal: Journal): string | null {
  const same = (path: string, fd: number) => {
    try {
      const a = statSync(path);
      const b = fstatSync(fd);
      return a.dev === b.dev && a.ino === b.ino;
    } catch {
      return false;
    }
  };
  if (!same(dir, lockFd)) return "directory";
  if (!same(join(dir, "journal"), journal.fd)) return "journal";
  const size = fstatSync(journal.fd).size;
  if (size !== journal.length) return "size";
  const tail = Buffer.alloc(journal.tail.length);
  readSync(journal.fd, tail, 0, tail.length, size - tail.length);
  return bytesEqual(tail, journal.tail) ? null : "tail";
}

/** A signer over the private P-256 key `pem`, an APNs one, held by the platform as `name`: the relay writes no signature code (design 3.3). */
export function apnsSigner(platform: NodePlatform, pem: string | Buffer, name: string) {
  const d = createPrivateKey(pem).export({ format: "jwk" }).d;
  const imported = platform.importKey(name, "p256-sign", Buffer.from(d ?? "", "base64url"));
  if (!imported.ok) throw new Error(`the key ${name} cannot be used to sign`);
  return (message: Uint8Array): Uint8Array => {
    const signed = platform.sign(name, message);
    if (!signed.ok) throw new Error(`the key ${name} cannot sign`);
    return signed.value;
  };
}
