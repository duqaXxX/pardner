/**
 * What went wrong, in words a person reads (P1 design 2.5). Every
 * error a screen can show goes through here, so that no screen shows a code, a stack or a system
 * error's message, which holds paths. A screen builds its sentence around the reason: what failed,
 * this reason, and the next step.
 */
import { RenamedOnly } from "../../src/platform-js/key-files.ts";
import { KeyStoreFault } from "../../src/platform-js/key-store.ts";
import type { PlatformError } from "../../src/protocol/result.ts";
import type { RecoveryTextError } from "../recovery-text.ts";
import type { LinkHost } from "./host.ts";
import { LinkStoreMismatch } from "./link-store.ts";
import { PairingFault, PairingStateRefused } from "./pairing-store.ts";
import { StoreBusy, StoreError } from "./store-disk.ts";

/** The protocol package threw, or answered what its types do not allow: the message says what. */
export class ProtocolFault extends Error {}

/** The package built no device log entry; `reason` is its own word. */
export class EntryRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`the entry was refused: ${reason}`);
    this.reason = reason;
  }
}

/** The package made or used no recovery key; `reason` is its own word. */
export class RecoveryRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`the recovery key was refused: ${reason}`);
    this.reason = reason;
  }
}

const IO_FAILED = "the disk could not be read or written";
const MISTYPED = "the recovery key does not check out: a character is mistyped";

/** The words the package and the key text answer with, each as its sentence. */
const WORDS: Record<PlatformError | RecoveryTextError | "invalid", string> = {
  "bad-input": "the system's cryptography refused a value",
  "no-such-key": "a key this Mac needs is missing",
  "key-exists": "a key of that name already exists on this Mac",
  "open-failed": "a sealed value did not open",
  "io-failed": IO_FAILED,
  // `AppLink.submit`'s answer for an item it cannot frame.
  invalid: "a message was too large or malformed for the relay",
  "wrong-length": "the recovery key has the wrong number of characters",
  "bad-character": "the recovery key holds a character it never uses",
  "out-of-range": MISTYPED,
  "wrong-check": MISTYPED,
};

const words = (word: string): string | undefined =>
  Object.hasOwn(WORDS, word) ? WORDS[word as keyof typeof WORDS] : undefined;

/** The system's codes that a socket gives. */
const NETWORK = new Set(
  "ECONNREFUSED ECONNRESET ECONNABORTED ETIMEDOUT EHOSTUNREACH EHOSTDOWN ENETUNREACH ENETDOWN ENETRESET EADDRNOTAVAIL ENOTCONN EPIPE".split(
    " ",
  ),
);

/** `text` as a clause: trimmed, with no full stop and no capital, except an acronym and "Pardner". */
export function clause(text: string): string {
  const trimmed = text.trim().replace(/\.$/, "");
  if (/^.\p{Lu}/su.test(trimmed) || trimmed.startsWith("Pardner")) return trimmed;
  return trimmed.replace(/^./su, (first) => first.toLowerCase());
}

/** The system's words for an error come from the host, where it has them. */
type Words = Pick<LinkHost, "errnoText">;

/** The reason of an error Node made: a TLS, a name's, a socket's or a system call's; else `undefined`. */
function system(host: Words, error: unknown): string | undefined {
  const { code, errno, syscall } = (error ?? {}) as {
    code?: unknown;
    errno?: unknown;
    syscall?: unknown;
  };
  if (typeof code !== "string") return undefined;
  if (/^ERR_(TLS|SSL)_/.test(code) || code === "EPROTO") {
    return `the secure connection to the relay failed (TLS status ${code})`;
  }
  if (syscall === "getaddrinfo") return "the relay's address could not be found";
  // A peer that closes during the handshake gives a code with no `errno`.
  if (typeof errno !== "number")
    return NETWORK.has(code) ? `the connection failed (${code})` : undefined;
  const said = host.errnoText(errno);
  if (said === undefined) return `a system error (${code} ${errno})`;
  return NETWORK.has(code) ? `the connection failed (${said.toLowerCase()})` : clause(said);
}

/**
 * The reason an act failed, as a clause with no capital and no full stop, to follow "Pardner could
 * not …: ". `error` is what was thrown, or the word a call answered with. An error of no kind the
 * link knows is named by its kind alone, since its message may hold anything.
 */
export function reason(host: Words, error: unknown): string {
  if (typeof error === "string") return words(error) ?? "an unexpected error (string)";
  if (error instanceof ProtocolFault) return `Pardner's protocol code stopped (${error.message})`;
  if (error instanceof KeyStoreFault) return error.message;
  if (error instanceof EntryRefused) {
    return `the protocol code refused to sign the entry (${words(error.reason) ?? error.reason})`;
  }
  if (error instanceof RecoveryRefused) {
    return `the recovery key could not be used (${words(error.reason) ?? error.reason})`;
  }
  // The file is in place and its folder's flush failed.
  if (error instanceof RenamedOnly) return IO_FAILED;
  if (
    error instanceof StoreError ||
    error instanceof LinkStoreMismatch ||
    error instanceof PairingFault ||
    error instanceof PairingStateRefused
  ) {
    return clause(error.message);
  }
  // Node's connect to a name of several addresses: one error of them all.
  if (error instanceof AggregateError && error.errors.length > 0)
    return reason(host, error.errors[0]);
  const named = (error as { constructor?: { name?: string } } | null | undefined)?.constructor
    ?.name;
  return system(host, error) ?? `an unexpected error (${named ?? typeof error})`;
}

/** "`failed`: the reason. `next`", where an error that only one step helps gives that step in place of `next`. */
export function sentence(host: Words, failed: string, error: unknown, next: string): string {
  const step =
    error instanceof StoreBusy ? "Quit the other copy of Pardner, then open this one again." : next;
  return `${failed}: ${reason(host, error)}. ${step}`;
}
