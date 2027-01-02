/**
 * The app's pairing between launches (P1 design 2.3): how far this
 * Mac has got in becoming a device of a person, the relay it pairs with and what the Devices screen
 * keeps. One file, `pairing.json`, written whole, one file a bot in `avatars/`, and `cards.json`, the
 * edits a bot with a card has not stored yet. It holds no
 * secret: the keys are in the Secure Enclave, the recovery secret and the enrolment secret are never
 * stored. A device or a bot is named by its id in hex.
 */
import {
  isBytes,
  isSignature,
  MLDSA_SIGNATURE,
  RECEIVING_KEY,
  SIGNING_KEY,
  toHex,
} from "../../src/protocol/bytes.ts";
import type { SignedEntry } from "../../src/protocol/device-builders.ts";
import type { EntryRecord } from "../../src/protocol/entry-knock.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { isEntryCode } from "../../src/protocol/symbols.ts";
import { isRecord } from "../../src/values.ts";
import type { PendingCard } from "../host-interface.ts";
import { defined } from "../same-value.ts";
import { isId, join } from "./path.ts";
import {
  bytesOfHex,
  jsonObject,
  prepareStore,
  readStoreFile,
  removeStoreFile,
  StoreError,
  type StoreFolder,
  type StoreHost,
  storeFailure,
  writeStoreFile,
} from "./store-disk.ts";

/** The file does not read as a pairing: a fault the app names, never a state it repairs by guessing. */
export class PairingFault extends Error {
  /** The file's version is above this app's: a newer app wrote it, and it is never erased. */
  readonly newer: boolean;
  constructor(why: string, newer = false) {
    super(`the pairing file does not read: ${why}`);
    this.newer = newer;
  }
}

/**
 * A state the host built wrong, refused before it is written: the file on disk is untouched. The
 * reason names a field, never a value.
 */
export class PairingStateRefused extends Error {}

const INTENTS = ["enrol", "join", "recover"] as const;
const STAGES = ["keys-made", "enrolling", "joining", "recovering", "recovered", "paired"] as const;
export type PairingIntent = (typeof INTENTS)[number];
export type PairingStage = (typeof STAGES)[number];

export interface PairingRelay {
  host: string;
  port: number;
  /** The id of the relay's key, 32 bytes: the hash of its public key (keys design 6). */
  key: Bytes;
}

/** A removal in progress: the devices chosen, in the order they go, and the log's length when it began. */
export interface PairingRemoval {
  devices: Bytes[];
  length: number;
  /** Devices the log refused to remove: out of `devices`, still known to the act so that none is taken in again. */
  left: Bytes[];
}

/** The inputs of the reset the link builds on every recovery connection: public ids and keys. */
export interface PairingReset {
  /** The id of the recovery key typed to start. */
  key: Bytes;
  /** Some device is kept besides this one: false after `Yes`, or a list with no row ticked. */
  keepOthers: boolean;
  /** The devices the person kept of those the log read named active (every one, in a file written before the list). */
  active: Bytes[];
  /** The new recovery key's public keys, 65 bytes each, when the person chose to make one. */
  replacement?: { signing: Bytes; receiving: Bytes };
  /** The ids of the recovery keys the log held before this reset. */
  previous: Bytes[];
}

export interface PairingLog {
  length: number;
  last: Bytes;
}

export interface PairingRecovery {
  /** The ids of the new recovery keys made in attempts that stopped, so one typed back can be named. */
  made: Bytes[];
  /** From stage `recovering` on. */
  reset?: PairingReset;
}

/** What the owner set for a bot in the app, kept on this Mac alone. */
export interface BotNote {
  name?: string;
  description?: string;
}

/** An entry under way: what its knock keeps beside the pairing's relay and person, and never the text's secret. */
export type PairingEntry = Pick<
  EntryRecord,
  "token" | "box" | "code" | "pasted" | "shown" | "asking"
>;

export interface PairingState {
  stage: PairingStage;
  /** With stage `keys-made` alone. */
  intent?: PairingIntent;
  relay: PairingRelay;
  /** The person id: given when joining, entry 0's id from `enrolling` on. */
  person?: Bytes;
  /** Entry 0 and its signature, while enrolling. */
  genesis?: SignedEntry;
  /** The proof of possession, while recovering. */
  proof?: Bytes;
  /** While joining by a text, in place of the proof, which its box holds. */
  entry?: PairingEntry;
  /** The person's name typed at setup, or this device's own taken at an entry; it stays once paired. */
  name?: string;
  /** This app's own device id, stored when a pairing completes. */
  device?: Bytes;
  /** The device id this Mac held before a recovery began. */
  earlier?: Bytes;
  /** The person's device log as this Mac last read it: its length and its last entry's id, the floor of a later recovery. */
  log?: PairingLog;
  /** A device entry made and not yet read back: at most one. */
  pending?: SignedEntry;
  /** Device id to the name its box gave when this Mac added it. */
  labels: Record<string, string>;
  /** Device id to the time (seconds since 1970) this Mac first read its add. */
  seen: Record<string, number>;
  /** Bot device id to its note; an entry with neither name nor description is not written. */
  bots: Record<string, BotNote>;
  removal?: PairingRemoval;
  /** The relay removed this device and its copy is not erased yet: written as the removal is read, so that the next start erases what this run did not. Only where the relay's log may hold the device. */
  copyOwed?: true;
  /** The stages `keys-made` of a recovery, `recovering` and `recovered` hold it, no other does. */
  recovery?: PairingRecovery;
}

const VERSION = 1;
const FIELDS = [
  "version",
  "stage",
  "intent",
  "relay",
  "person",
  "genesis",
  "proof",
  "entry",
  "name",
  "device",
  "earlier",
  "log",
  "pending",
  "labels",
  "seen",
  "bots",
  "removal",
  "copyOwed",
  "recovery",
];
/** The most a stored avatar holds; a larger file is no avatar of ours and is not read whole. */
const AVATAR_LIMIT = 1 << 20;
const CARDS_VERSION = 1;
/** The file's text for a state, whole: `write` reads it back before it is kept. */
export function encodePairing(state: PairingState): string {
  const { bots, ...rest } = state;
  const noted = Object.entries(bots).filter(
    ([, note]) => note.name !== undefined || note.description !== undefined,
  );
  return JSON.stringify(
    {
      version: VERSION,
      ...rest,
      ...(noted.length > 0 && { bots: Object.fromEntries(noted) }),
    },
    hexBytes,
  );
}

// The value before any `toJSON` of its own (a Node `Buffer` has one): bytes are written in hex.
function hexBytes(this: Record<string, unknown>, key: string, value: unknown): unknown {
  const raw = this[key];
  return isBytes(raw) ? toHex(raw) : value;
}

/** The fields of an entry of `cards.json` that read. */
function pendingCard(o: Record<string, unknown>): PendingCard {
  const text = (v: unknown) => (typeof v === "string" || v === null ? v : undefined);
  const card = {
    name: text(o.name),
    description: text(o.description),
    picture: o.picture === null ? null : bytesOfHex(o.picture),
  };
  return defined(card) as PendingCard;
}

function refuse(why: string): never {
  throw new PairingFault(why);
}
const sized = (value: unknown, size: number, what: string): Bytes =>
  bytesOfHex(value, size) ?? refuse(`a malformed ${what}`);
const text = (value: unknown, what: string): string =>
  typeof value === "string" && value !== "" ? value : refuse(`a malformed ${what}`);

/** `value` as an object that holds every field of `required` and none outside those and `optional`. */
function object(
  value: unknown,
  what: string,
  required: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (
    !isRecord(value) ||
    !required.every((field) => Object.hasOwn(value, field)) ||
    !Object.keys(value).every((field) => required.includes(field) || optional.includes(field))
  ) {
    return refuse(`a malformed ${what}`);
  }
  return value;
}

/** A list of distinct 32-byte ids. */
function ids(value: unknown, what: string): Bytes[] {
  if (!Array.isArray(value) || new Set(value).size !== value.length) {
    return refuse(`a malformed ${what}`);
  }
  return value.map((id) => sized(id, 32, what));
}

/** An object keyed by device id, each value read by `read`. */
function byDevice<T>(value: unknown, what: string, read: (v: unknown) => T): Record<string, T> {
  if (!isRecord(value)) return refuse(`malformed ${what}`);
  return Object.fromEntries(
    Object.entries(value).map(([id, v]) => {
      if (!isId(id)) refuse(`malformed ${what}`);
      return [id, read(v)];
    }),
  );
}

function readEntry(value: unknown, what: string): SignedEntry {
  const e = object(value, what, ["signed", "sig", "id"]);
  const signed = bytesOfHex(e.signed);
  if (!signed || signed.length === 0) return refuse(`a malformed ${what}`);
  const sig = bytesOfHex(e.sig);
  if (!isSignature(sig)) return refuse(`a malformed ${what}`);
  return { signed, sig, id: sized(e.id, 32, what) };
}

function readKnock(value: unknown): PairingEntry {
  const e = object(value, "entry", ["token", "box", "code", "pasted", "shown", "asking"]);
  const flag = (field: unknown) =>
    typeof field === "boolean" ? field : refuse("a malformed entry");
  const code = bytesOfHex(e.code);
  if (!code || !isEntryCode(code)) return refuse("a malformed entry code");
  return {
    token: sized(e.token, 32, "entry token"),
    box: bytesOfHex(e.box) ?? refuse("a malformed entry box"),
    code,
    pasted: flag(e.pasted),
    shown: flag(e.shown),
    asking: flag(e.asking),
  };
}

function readRelay(value: unknown): PairingRelay {
  const r = object(value, "relay", ["host", "port", "key"]);
  const { port } = r;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    return refuse("a malformed relay");
  }
  return { host: text(r.host, "relay"), port, key: sized(r.key, 32, "relay key") };
}

function readRemoval(value: unknown): PairingRemoval {
  const m = object(value, "removal", ["devices", "length", "left"]);
  const { length } = m;
  if (!Array.isArray(m.devices) || m.devices.length === 0) return refuse("a malformed removal");
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1) {
    return refuse("a malformed removal");
  }
  const devices = m.devices.map((id) => sized(id, 32, "removal device"));
  const left = ids(m.left, "removal device that left");
  const chosen = new Set(devices.map(toHex));
  if (left.some((id) => chosen.has(toHex(id)))) refuse("a malformed removal");
  return { devices, length, left };
}

function readLog(value: unknown): PairingLog {
  const m = object(value, "device log", ["length", "last"]);
  const { length } = m;
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 1) {
    return refuse("a malformed device log");
  }
  return { length, last: sized(m.last, 32, "device log") };
}

function readRecovery(value: unknown): PairingRecovery {
  const r = object(value, "recovery", ["made"], ["reset"]);
  const made = ids(r.made, "recovery key made");
  if (r.reset === undefined) return { made };
  const m = object(r.reset, "reset", ["key", "keepOthers", "active", "previous"], ["replacement"]);
  if (typeof m.keepOthers !== "boolean") return refuse("a malformed reset");
  const reset: PairingReset = {
    key: sized(m.key, 32, "recovery key id"),
    keepOthers: m.keepOthers,
    active: ids(m.active, "active device"),
    previous: ids(m.previous, "earlier recovery key"),
  };
  if (m.replacement !== undefined) {
    const n = object(m.replacement, "reset", ["signing", "receiving"]);
    reset.replacement = {
      signing: sized(n.signing, SIGNING_KEY, "new recovery key"),
      receiving: sized(n.receiving, RECEIVING_KEY, "new recovery key"),
    };
  }
  return { made, reset };
}

/** The stages whose device the relay's log may hold, so that "removed" means something. */
export const removable = ({ stage }: PairingState): boolean =>
  ["paired", "joining", "recovering", "recovered"].includes(stage);

/** Which fields each stage holds: the ones it needs, and no other. */
function fits(s: PairingState): boolean {
  const genesis = s.genesis !== undefined;
  const proof = s.proof !== undefined;
  const name = s.name !== undefined;
  const person = s.person !== undefined;
  const made = s.recovery !== undefined;
  const reset = s.recovery?.reset !== undefined;
  const early = s.pending === undefined && s.removal === undefined; // no device act yet
  const recovering = s.stage === "recovering" || s.stage === "recovered" || s.intent === "recover";
  if (s.device !== undefined && s.stage !== "paired") return false;
  if (s.earlier !== undefined && !recovering && s.stage !== "paired") return false;
  if (s.log !== undefined && !recovering && s.stage !== "paired") return false;
  if (s.entry !== undefined && s.stage !== "joining") return false;
  if (s.copyOwed && !removable(s)) return false;
  switch (s.stage) {
    case "keys-made":
      if (s.intent === "recover") {
        return person && !genesis && !proof && !name && early && made && !reset;
      }
      // The name typed at setup may be there.
      if (s.intent === "enrol") return !made && !person && !genesis && !proof && early;
      return !made && person && !genesis && !proof && !name && early;
    case "recovering":
      return person && !genesis && proof && !name && early && reset;
    case "recovered":
      return person && !genesis && !proof && !name && early && reset;
    case "enrolling":
      return (
        !made &&
        s.genesis !== undefined &&
        s.person !== undefined &&
        toHex(s.person) === toHex(s.genesis.id) &&
        !proof &&
        early
      );
    case "joining":
      return !made && person && !genesis && !proof && s.entry !== undefined && name && early;
    case "paired":
      return !made && person && !genesis && !proof; // a name typed at a join may stay
  }
}

/** The state a file holds. Every field is checked, and so is the stage's shape. */
export function decodePairing(crypto: StoreHost["crypto"], data: Bytes): PairingState {
  const o = jsonObject(crypto, data) ?? refuse("not an object");
  if (o.version !== VERSION) {
    const newer = Number.isInteger(o.version) && (o.version as number) > VERSION;
    throw new PairingFault("another version", newer);
  }
  if (!Object.keys(o).every((field) => FIELDS.includes(field))) refuse("an unknown field");
  const stage = STAGES.find((known) => known === o.stage) ?? refuse("an unknown stage");
  // An intent of any type belongs to `keys-made` alone.
  const intent = INTENTS.find((known) => known === o.intent);
  if (stage === "keys-made" ? intent === undefined : o.intent !== undefined) {
    refuse("an unknown stage");
  }
  const state: PairingState = {
    stage,
    relay: readRelay(o.relay),
    labels: byDevice(o.labels, "labels", (name) => text(name, "label")),
    seen: byDevice(o.seen, "times", (time) =>
      typeof time === "number" && Number.isFinite(time) && time >= 0
        ? time
        : refuse("a malformed time"),
    ),
    bots: byDevice(o.bots === undefined ? {} : o.bots, "bots", (value) => {
      const m = object(value, "bot entry", [], ["name", "description"]);
      return Object.fromEntries(
        Object.entries(m).map(([field, v]) => [field, text(v, `bot ${field}`)]),
      ) as BotNote;
    }),
  };
  if (intent !== undefined) state.intent = intent;
  if (o.person !== undefined) state.person = sized(o.person, 32, "person");
  if (o.genesis !== undefined) state.genesis = readEntry(o.genesis, "genesis");
  if (o.proof !== undefined) state.proof = sized(o.proof, MLDSA_SIGNATURE, "proof");
  if (o.entry !== undefined) state.entry = readKnock(o.entry);
  if (o.name !== undefined) state.name = text(o.name, "name");
  if (o.device !== undefined) state.device = sized(o.device, 32, "device id");
  if (o.earlier !== undefined) state.earlier = sized(o.earlier, 32, "earlier device id");
  if (o.log !== undefined) state.log = readLog(o.log);
  if (o.pending !== undefined) state.pending = readEntry(o.pending, "pending entry");
  if (o.removal !== undefined) state.removal = readRemoval(o.removal);
  if (o.copyOwed !== undefined)
    state.copyOwed = o.copyOwed === true || refuse("a malformed mark of the copy");
  if (o.recovery !== undefined) state.recovery = readRecovery(o.recovery);
  if (!fits(state)) refuse("fields that do not belong to the stage");
  return state;
}

/** Reads and writes the pairing in one folder: one process holds it (the lock). */
export class PairingStore {
  readonly #folder: StoreFolder;
  readonly #host: StoreHost;
  readonly #exclude: (path: string) => void;
  #closed = false;

  /**
   * Takes the folder (`prepareStore`: made 0700, locked, excluded from backup by `exclude` before
   * its first file; `StoreBusy` when another process holds it).
   */
  constructor(host: StoreHost, folder: string, exclude: (path: string) => void) {
    this.#host = host;
    this.#exclude = exclude;
    this.#folder = prepareStore(host.disk, folder, exclude);
  }

  /** Gives the folder's lock back. A second call does nothing. */
  close(): void {
    this.#closed = true;
    this.#folder.release();
  }

  #path(name: string): string {
    // A store with no lock would read and write a folder another store may hold.
    if (this.#closed) throw new StoreError("the store is closed");
    return join(this.#folder.path, name);
  }

  /**
   * The stored pairing, or `undefined` when there is none. A file that does not read is a
   * `PairingFault`; one that cannot be read now is a `StoreError`.
   */
  load(): PairingState | undefined {
    const data = readStoreFile(this.#host.disk, this.#path("pairing.json"));
    return data === undefined ? undefined : decodePairing(this.#host.crypto, data);
  }

  /**
   * Writes the pairing whole: the file is the old one or this one, whatever stops the app. A state
   * the file would not read back is a `PairingStateRefused` and the old file stays; `RenamedOnly` is
   * a write that took effect and whose folder was not flushed.
   */
  write(state: PairingState): void {
    const path = this.#path("pairing.json");
    const content = encodePairing(state);
    try {
      const { crypto } = this.#host;
      decodePairing(crypto, crypto.utf8Encode(content) as Bytes);
    } catch (error) {
      if (!(error instanceof PairingFault)) throw error;
      throw new PairingStateRefused(`the pairing state would not read back: ${error.message}`);
    }
    writeStoreFile(this.#host, path, content);
  }

  /** Removes the file (the keys are erased first, the store last), and what a stopped write left. */
  erase(): void {
    const path = this.#path("pairing.json");
    removeStoreFile(this.#host.disk, path);
    removeStoreFile(this.#host.disk, `${path}.tmp`);
    this.#folder.sync();
  }

  /**
   * The avatars the owner set, by bot device id. A file that gives more than 1 MiB, one under
   * another name and one that cannot be read are skipped; the folder missing is no avatar.
   */
  avatars(): Record<string, Bytes> {
    const folder = this.#path("avatars");
    const listed = this.#host.disk.list(folder);
    if (listed.is !== "ok") return {};
    const found: Record<string, Bytes> = {};
    for (const name of listed.names.filter(isId)) {
      let data: Bytes | undefined;
      try {
        data = readStoreFile(this.#host.disk, join(folder, name), AVATAR_LIMIT + 1);
      } catch {
        continue;
      }
      if (data && data.length <= AVATAR_LIMIT) found[name] = data;
    }
    return found;
  }

  /**
   * Keeps `data` as the avatar of `bot`, or removes it for `undefined`. `avatars/` is made as the
   * store's own folder is, its entry flushed, so that a power loss cannot lose it. A removal takes
   * the temporary file a stopped write left too. Every call flushes, whether it changed anything or
   * not, so a call made again after a flush that failed flushes what that one left. Data over 1 MiB
   * and a name that is no device id are refused: `avatars` would skip them.
   */
  setAvatar(bot: string, data: Bytes | undefined): void {
    const folder = this.#path("avatars");
    if (!isId(bot)) throw new StoreError("a bot's device id is 32 bytes");
    if (data && data.length > AVATAR_LIMIT) throw new StoreError("an avatar is 1 MiB at most");
    const { disk } = this.#host;
    const there = disk.lstat(folder);
    if (there.is === "failed") throw storeFailure("the avatars cannot be reached", there.code);
    if (!data && there.is === "absent") {
      this.#folder.sync();
      return;
    }
    const held = prepareStore(disk, folder, this.#exclude);
    try {
      this.#folder.sync();
      if (data) writeStoreFile(this.#host, join(folder, bot), data);
      else {
        removeStoreFile(disk, join(folder, bot));
        removeStoreFile(disk, join(folder, `${bot}.tmp`));
        held.sync();
      }
    } finally {
      held.release();
    }
  }

  /**
   * The pending card edits, by bot device id (bot card design 4). An entry or a field that does not
   * read is skipped; a file that cannot be read, or of another version, holds none.
   */
  cards(): Record<string, PendingCard> {
    let data: Bytes | undefined;
    try {
      data = readStoreFile(this.#host.disk, this.#path("cards.json"));
    } catch {
      return {};
    }
    const file = data && jsonObject(this.#host.crypto, data);
    if (file?.version !== CARDS_VERSION || !isRecord(file.bots)) return {};
    return Object.fromEntries(
      Object.entries(file.bots).flatMap(([bot, entry]) => {
        const card = isId(bot) && isRecord(entry) ? pendingCard(entry) : {};
        return Object.keys(card).length > 0 ? [[bot, card]] : [];
      }),
    );
  }

  /** Keeps the pending card edits, written whole; with none the file goes. */
  setCards(bots: Record<string, PendingCard>): void {
    if (Object.keys(bots).length === 0) {
      this.eraseCards();
      return;
    }
    const content = JSON.stringify({ version: CARDS_VERSION, bots }, hexBytes);
    writeStoreFile(this.#host, this.#path("cards.json"), content);
  }

  /** Removes the pending card edits and what a stopped write left. */
  eraseCards(): void {
    const path = this.#path("cards.json");
    removeStoreFile(this.#host.disk, path);
    removeStoreFile(this.#host.disk, `${path}.tmp`);
    this.#folder.sync();
  }

  /**
   * Removes every avatar, the folder with them: none stays for a later pairing of the same bots.
   * Flushes when there is none too, as `setAvatar` does.
   */
  eraseAvatars(): void {
    const folder = this.#path("avatars");
    const removed = this.#host.disk.removeTree(folder);
    if (removed.is !== "ok") throw storeFailure("the avatars cannot be removed", removed.code);
    this.#folder.sync();
  }
}
