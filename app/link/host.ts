/**
 * What the link asks of the machine (iPhone app design, M2): Node gives it on the Mac
 * (`desktop/link-node/`); on the phone it is Swift's part, in a JavaScriptCore context. Both follow:
 *
 * - every call into the link and out of it runs on one thread;
 * - a method never calls back before it returns; every callback is a later, outermost call;
 * - no member returns or takes a promise;
 * - an expected failure is a returned value with an `is` field; a throw is a programmer error,
 *   `crypto` aside, whose primitives throw as `Primitives` says;
 * - bytes are `Uint8Array`: the host copies what it takes before it returns, at the view's offset
 *   and length (a large array that a method only reads, it may read in place until then), and what
 *   it gives is new memory at offset 0;
 * - after a cancel, stop or close returns, the cancelled callback never runs (`closed` aside);
 * - the events of one source arrive in order, one at a time;
 * - after its context ended, a method of `disk`, `enclave` or `dial` does nothing and answers its
 *   failure (the code `ENDED`); `timer`, `onNetworkUp`, `port` and `log` do nothing.
 */
import type { Primitives } from "../../src/platform-js/primitives.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { LogWord } from "./log.ts";

/** The system's name of an error ("ENOSPC"), "ENDED" for an ended context. */
export type Code = string;
export interface Failed {
  readonly is: "failed";
  readonly code: Code;
}
export type Done = { readonly is: "ok" } | Failed;

export interface LinkHost {
  readonly crypto: Primitives;
  readonly enclave: Enclave;
  readonly disk: Disk;
  readonly port: LinkPort;
  /** Starts one connection to a relay. Events arrive later, never during this call. */
  dial(options: DialOptions, events: DialEvents): Dialed;
  /** Milliseconds from an arbitrary origin, fractional, never decreasing, counting sleep. */
  monotonic(): number;
  /** Calls `fire` once, not before about `ms` from now; returns the cancel. */
  timer(ms: number, fire: () => void): () => void;
  /** Calls `changed` when the network came up or changed; returns the stop. */
  onNetworkUp(changed: () => void, unread: () => void): () => void;
  log(word: LogWord): void;
  /** The system's words for a numeric `errno`, `undefined` when the host has none. */
  errnoText(errno: number): string | undefined;
}

/** The wire of `link-wire.ts`, as messages. What comes in is untrusted. */
export interface LinkPort {
  /** Called once. Messages posted to this context before the call are held for it. */
  listen(receive: (message: unknown) => void): void;
  post(message: unknown): void;
}

/**
 * What the phone's shell gives: the host with its port as text, since two JavaScriptCore contexts
 * exchange no value of each other's. The script's entry reads and writes it in the codec
 * (`phone-script.ts`), large arrays of bytes beside the text.
 */
export interface PhoneLinkHost extends Omit<LinkHost, "port"> {
  readonly port: TextPort;
}

/**
 * The codec of the phone's two contexts (`../codec.ts`) as the link writes a file with it: the phone's entry gives it,
 * and the Mac's link, which writes no value as text, has none.
 */
export interface Codec {
  encode(value: unknown): string;
  decode(text: string): unknown;
}

/** A `LinkPort` whose messages are each the codec's text of one, and the arrays it put beside it. */
export interface TextPort {
  listen(receive: (text: string, beside: Uint8Array[]) => void): void;
  post(text: string, beside: readonly Uint8Array[]): void;
}

export type Enclaved =
  { readonly is: "ok"; readonly bytes: Bytes } | { readonly is: "fault"; readonly message: string };

/** The Secure Enclave: a key is a blob only this machine's enclave can use. */
export interface Enclave {
  available(): boolean;
  /** The blob of a new P-256 agreement key. */
  makeAgreement(): Enclaved;
  /** The blob of a new ML-DSA-65 signing key. */
  makeMldsa(): Enclaved;
  /** The blob of a new ML-KEM-768 key. */
  makeMlkem(): Enclaved;
  /** The 65-byte public key of an agreement key. */
  publicKey(blob: Bytes): Enclaved;
  /** 1,952 bytes. */
  mldsaPublic(blob: Bytes): Enclaved;
  /** 1,184 bytes. */
  mlkemPublic(blob: Bytes): Enclaved;
  /** 3,309 bytes, with an empty context. */
  mldsaSign(blob: Bytes, message: Bytes): Enclaved;
  /** The 32-byte shared secret; a ciphertext that is not 1,088 bytes is a fault. */
  mlkemDecapsulate(blob: Bytes, ciphertext: Bytes): Enclaved;
  /** 32 bytes; `bad-peer` for a point off the curve, read before the blob. */
  agree(blob: Bytes, peer: Bytes): Enclaved | { readonly is: "bad-peer" };
  excludeFromBackup(
    path: string,
  ): { readonly is: "ok" } | { readonly is: "fault"; readonly message: string };
}

export interface HeldFolder {
  /** The folder's entries to the disk. */
  sync(): Done;
  /** Gives the lock back. A second call does nothing. */
  release(): void;
}

export type Taken =
  | { readonly is: "ok"; readonly folder: HeldFolder }
  | { readonly is: "busy" }
  | { readonly is: "not-private" }
  | { readonly is: "not-made"; readonly code: Code }
  | { readonly is: "not-opened"; readonly code: Code };

export type Read =
  | { readonly is: "ok"; readonly bytes: Bytes }
  | { readonly is: "absent" }
  | { readonly is: "protected" }
  | { readonly is: "failed"; readonly step: "open" | "read"; readonly code: Code };

export interface WriteOptions {
  /** Default true: the file and its folder are flushed to the drive. */
  readonly durable?: boolean;
  /** iOS only: `NSFileProtectionComplete`. Default: the app's default class. */
  readonly protection?: "complete";
  /** iOS only: the file is marked as excluded from backup at each write. */
  readonly excludeFromBackup?: boolean;
}

export interface Disk {
  /** Makes `path` (its parent too) 0700 if absent, and takes it: locked, its owner and mode checked. */
  takeFolder(path: string): Taken;
  list(
    folder: string,
  ): { readonly is: "ok"; readonly names: string[] } | { readonly is: "absent" } | Failed;
  /** A file or folder is there, a link followed; false on any error. */
  exists(path: string): boolean;
  /** Something is there, a link not followed. */
  lstat(path: string): { readonly is: "present" } | { readonly is: "absent" } | Failed;
  /** The first `upTo` bytes, all by default. A symbolic link at `path` is a failure. */
  read(path: string, upTo?: number): Read;
  /** The whole file replaced by a new one, 0600. `not-flushed`: in place, its folder's flush failed. */
  writeAtomic(
    path: string,
    bytes: Bytes,
    options?: WriteOptions,
  ): { readonly is: "ok" } | { readonly is: "not-flushed" } | Failed;
  /** A new 0600 file at `path`, through `temporary`, flushed before it gets the name; never replaces. No folder flush. */
  createExclusive(
    path: string,
    temporary: string,
    bytes: Bytes,
  ):
    | { readonly is: "ok" }
    | { readonly is: "exists" }
    | { readonly is: "failed"; readonly step: "write" | "place"; readonly code: Code };
  /**
   * `bytes` at `offset`, flushed, then the file cut to their end, flushed. An absent file is made
   * first, 0600. `past-end`: the file is shorter than `offset` (an absent one, for any `offset`
   * above 0) and nothing is written to it.
   */
  writeAt(
    path: string,
    offset: number,
    bytes: Bytes,
  ):
    | { readonly is: "ok" }
    | { readonly is: "past-end" }
    | { readonly is: "failed"; readonly step: "open" | "write"; readonly code: Code };
  remove(path: string): { readonly is: "ok" } | { readonly is: "absent" } | Failed;
  /** A folder and what it holds; ok when there is none. */
  removeTree(path: string): Done;
}

export interface DialOptions {
  readonly host: string;
  readonly port: number;
  /** `EXPORTER_LABEL` of `src/protocol/labels.ts`. */
  readonly exporterLabel: string;
  /** `RELAY_EXPORTER_LABEL` of it, which the relay's signature is over (keys design 6). */
  readonly relayExporterLabel: string;
}

export interface DialEvents {
  /** TLS 1.3 is up: `binding` and `relayBinding` are this connection's exporters under the two labels, 32 bytes each. */
  opened(binding: Bytes, relayBinding: Bytes): void;
  received(bytes: Bytes): void;
  /** The connection's one end, whatever ended it, also after `close`. */
  closed(): void;
  /** No binding could be made. `closed` follows. */
  failed(): void;
}

export interface RelaySocket {
  /** Queued in order. `written` is called once the stack took the bytes, never on a failure. */
  send(bytes: Bytes, written?: () => void): void;
  close(): void;
}

export type Dialed =
  { readonly is: "socket"; readonly socket: RelaySocket } | { readonly is: "failed" };
