/**
 * The bot's store (design 3.3): the minimum the bot keeps between runs, beside the pairing file. What
 * grows with the history is in three files the store only appends to (`store-ids`, `store-items`,
 * `store-decided`); `store.json` holds the rest and how many records of each file count, and its
 * replacement is what makes a write take effect. Safety never rests on it (security design 3): what the bot acted on is read from the
 * relay's sequence, so an older copy put back costs a re-read and no more. No key is stored: epoch
 * keys are read again from the sequence at every start.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError } from "../../core/port.ts";
import { RenamedOnly } from "../../platform-js/key-files.ts";
import { writeFileAtomic } from "../../platform-node/key-file.ts";
import { WriteAtFailed } from "../../platform-node/write-at.ts";
import type { AppPersist, StoredHead } from "../../protocol/app-link-types.ts";
import { isStoredHead, storedHead } from "../../protocol/app-store.ts";
import type { Decision } from "../../protocol/bot-reader.ts";
import { ascii, bytesEqual, isBytes, isCount, sized } from "../../protocol/bytes.ts";
import type { Fed } from "../../protocol/deleted.ts";
import { type DeviceKeys, idKey } from "../../protocol/device-log.ts";
import type { EpochClock } from "../../protocol/epochs.ts";
import { deviceId } from "../../protocol/ids.ts";
import type { OutboxItem } from "../../protocol/outbox.ts";
import type { Bytes, Platform } from "../../protocol/platform.ts";
import {
  ID_SIZE,
  ITEM_SIZE,
  itemRecord,
  type KeptItem,
  NAME_SIZE,
  Records,
} from "../../protocol/records.ts";
import { serial } from "../../serial.ts";
import { errorCode, isRecord } from "../../values.ts";
import { AppendedFile } from "./appended-file.ts";
import { AGAIN, toHex } from "./hex.ts";

const STORE = "store.json";

/** The store's file in `directory`. */
export const storePath = (directory: string) => join(directory, STORE);
const VERSION = 2;

/** A decision's record in `store-decided`: its state's place in `STATES`, from 1, then its `refKey`'s bytes (a device id and a name). */
const STATES: readonly Decision[] = ["started", "done", "cut", "unread", "removed"];
const KEY_SIZE = ID_SIZE + NAME_SIZE;

/** The files the store appends to, each of fixed-size records. */
const APPENDED = {
  ids: { file: "store-ids", size: ID_SIZE },
  items: { file: "store-items", size: ITEM_SIZE },
  decided: { file: "store-decided", size: 1 + KEY_SIZE },
};

/** What the store belongs to: the bot's device id and the relay's key (row N1). */
export interface Identity {
  readonly device: Bytes;
  readonly relay: Bytes;
}

/** The identity of a pairing's keys, hashed by `platform`. */
export const identityOf = (platform: Platform, device: DeviceKeys, relay: Bytes): Identity => ({
  device: deviceId(platform, device.signing, device.receiving),
  relay,
});

/** What `store.json` keeps. Channels are named by their id in hex. */
export interface Saved extends Identity {
  /** What the reading keeps beside its two lists. */
  kept: { head: StoredHead | undefined; putBack: boolean; fed: Fed[] };
  /** The incarnation the bot last read under. */
  incarnation: Bytes | undefined;
  /** Whether the reading met a fault of the relay's sequence: stored until a new pairing (the model's `d.fault`). */
  fault: boolean;
  /**
   * Built messages by channel. A file of an item keeps `{key, id, size, type, name}` here and in
   * the file; its bytes are the blob file `blobs/<id hex>` (design G 3.5), and `blob` is empty.
   */
  outboxes: Map<string, OutboxItem[]>;
  /** The channels where the bot met a relay fault: stored until a new pairing (row N2). */
  faults: Set<string>;
  clocks: Map<string, EpochClock>;
}

/** What the appended files held at the start. The reading and `BotReader` take them over and go on with them: the store keeps no copy. */
export interface Lists {
  ids: Records;
  items: Records;
  /** `BotReader`'s map: a run cut by a restart is said cut and never run again. */
  decided: Map<string, Decision>;
}

/** What an edit adds to the appended files, in the same write as the rest of it: each at most once in an edit. */
export interface Appending {
  /** What the reading keeps, with the records the store may not have (`StoreWrites`). */
  append(kept: AppPersist["kept"]): void;
  /** The decisions of `BotReader.changes`, taken out of it once the edit is accepted. */
  decide(changes: Map<string, Decision>): void;
}

type Counts = Record<keyof Lists, number>;
type Files = Record<keyof Lists, AppendedFile>;

/** A store as it was read. */
interface Loaded {
  saved: Saved;
  lists: Lists;
  files: Files;
  /** Whether `store.json` counts what the files hold: not when it is absent, of version 1, or of more records than a file has. */
  counted: boolean;
  /** A line for each file with fewer records than were stored: what it has is taken. */
  short: string[];
}

const fresh = (who: Identity): Saved => ({
  ...who,
  kept: { head: undefined, putBack: false, fed: [] },
  incarnation: undefined,
  fault: false,
  outboxes: new Map(),
  faults: new Set(),
  clocks: new Map(),
});

const HEX = /^(?:[0-9a-f]{2})*$/;

// Bytes, maps and sets are tagged so that the file holds what the protocol's own types hold. The
// replacer reads the holder's raw value: a Node Buffer would otherwise reach it through `toJSON`.
function encode(saved: Saved, files: Files): string {
  check(saved);
  // The sealed bytes are a blob file, and `put` is memory alone: a store that came back says every blob again.
  const onDisk = (item: OutboxItem) => ({
    ...item,
    files: item.files.map(({ blob: _blob, put: _put, ...file }) => file),
  });
  const outboxes = new Map([...saved.outboxes].map(([key, list]) => [key, list.map(onDisk)]));
  const count = {
    ids: files.ids.length,
    items: files.items.length,
    decided: files.decided.length,
  };
  return JSON.stringify(
    { ...saved, outboxes, count, version: VERSION },
    function (this: Record<string, unknown>, key, value: unknown) {
      const raw = this[key];
      if (isBytes(raw)) return { $hex: toHex(raw) };
      if (raw instanceof Map) return { $map: [...raw] };
      if (raw instanceof Set) return { $set: [...raw] };
      return value;
    },
  );
}

const text = (v: unknown): v is string => typeof v === "string";

/** Throws unless every element of `saved` has the shape the store writes. */
function check(saved: Saved): void {
  const bad = (what: string) => {
    throw new Unparsable(`the store has a wrong ${what}`);
  };
  if (!isBytes(saved.device) || !isBytes(saved.relay)) bad("identity");
  const { head, putBack, fed } = saved.kept ?? {};
  if (typeof putBack !== "boolean") bad("reading");
  if (
    !Array.isArray(fed) ||
    !fed.every((f) => isRecord(f) && isBytes(f.channel) && isBytes(f.device) && isBytes(f.name))
  )
    bad("reading");
  if (head !== undefined && !isStoredHead(head)) bad("head");
  if (saved.incarnation !== undefined && !isBytes(saved.incarnation)) bad("incarnation");
  if (typeof saved.fault !== "boolean") bad("flag");
  for (const [channel, items] of saved.outboxes) {
    if (!text(channel) || !Array.isArray(items)) bad("outbox");
    for (const item of items) {
      const built = item.built as Record<string, unknown> | undefined;
      const optionalBytes = (v: unknown) => v === undefined || isBytes(v);
      const re = item.re as Record<string, unknown> | undefined;
      const thread = item.thread as Record<string, unknown> | undefined;
      if (
        !isRecord(item) ||
        !isBytes(item.name) ||
        !Number.isInteger(item.kind) ||
        !text(item.content) ||
        !Array.isArray(item.files) ||
        !item.files.every(
          (f) =>
            isRecord(f) &&
            isBytes(f.key) &&
            f.key.length === 32 &&
            isBytes(f.id) &&
            f.id.length === 32 &&
            isBytes(f.blob) &&
            Number.isInteger(f.size) &&
            f.size >= 0 &&
            text(f.type) &&
            text(f.name),
        ) ||
        !optionalBytes(item.to) ||
        !optionalBytes(item.incarnation) ||
        (re !== undefined && !(isRecord(re) && isBytes(re.device) && isBytes(re.name))) ||
        (thread !== undefined &&
          !(isRecord(thread) && isBytes(thread.device) && isBytes(thread.name))) ||
        (built !== undefined &&
          !(isRecord(built) && isBytes(built.signed) && isBytes(built.signature)))
      )
        bad("outbox item");
    }
  }
  for (const channel of saved.faults) if (!text(channel)) bad("fault");
  for (const [channel, clock] of saved.clocks) {
    if (
      !text(channel) ||
      !isRecord(clock) ||
      !isBytes(clock.epoch) ||
      !Number.isFinite(clock.since)
    )
      bad("clock");
  }
}

/** The text of `path`, `undefined` when there is no file; one that cannot be read is refused, naming it and `remedy`. */
export const readIfThere = (path: string, remedy: string): string | undefined =>
  bytesIfThere(path, remedy)?.toString("utf8");

function bytesIfThere(path: string, remedy: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw new ConfigError(`${path} does not read: ${remedy}`);
  }
}

/** Replaces `path` with `content`, whole. A file renamed whose directory could not be flushed holds it: that is written too. */
export function writeWhole(path: string, content: string): void {
  try {
    writeFileAtomic(path, content);
  } catch (error) {
    if (!(error instanceof RenamedOnly)) throw error;
  }
}

/** A store that is not JSON, or not what the store writes: it has nothing to keep (an I/O error is not this). */
class Unparsable extends ConfigError {}

const REMEDY = `remove it, or ${AGAIN}`;

/** What `store.json` said: how many records of each file are stored, or, in version 1 (a bot's before the files), the lists themselves. */
interface Content {
  saved: Saved;
  count?: Counts;
  lists?: Lists;
}

/** The reading of version 1, with its lists. */
interface FirstKept {
  ids: Bytes[];
  items?: KeptItem[];
  head?: { head: { n: number; chain: Bytes }; sig: Bytes };
  putBack: boolean;
  fed?: Fed[];
}

/** Throws for anything but what a store of one of the two versions writes. */
function decode(content: string): Content {
  const read = JSON.parse(content, (_key, value: unknown) => {
    const tagged = value as { $hex?: unknown; $map?: unknown; $set?: unknown } | null;
    if (text(tagged?.$hex)) {
      if (!HEX.test(tagged.$hex)) throw new Error("bad hex");
      return Uint8Array.from(Buffer.from(tagged.$hex, "hex"));
    }
    if (Array.isArray(tagged?.$map)) return new Map(tagged.$map as [unknown, unknown][]);
    if (Array.isArray(tagged?.$set)) return new Set(tagged.$set);
    return value;
  }) as Saved & { version?: unknown; decided?: unknown; count?: Counts };
  if (
    !isRecord(read) ||
    !(read.outboxes instanceof Map) ||
    !(read.faults instanceof Set) ||
    !(read.clocks instanceof Map)
  ) {
    throw new Error("wrong shape");
  }
  for (const items of read.outboxes.values())
    for (const item of Array.isArray(items) ? items : [])
      for (const file of Array.isArray(item?.files) ? item.files : [])
        if (isRecord(file)) file.blob = new Uint8Array(0); // the bytes are a blob file
  const { version, decided, count, ...saved } = read;
  if (version === 1 && decided instanceof Map) {
    const kept = saved.kept as unknown as FirstKept;
    const [ids, items] = [new Records(ID_SIZE), new Records(ITEM_SIZE)];
    for (const id of kept.ids) ids.push(id);
    for (const item of kept.items ?? []) {
      const isId = (v: unknown) => v === undefined || sized(v, ID_SIZE);
      if (!Number.isInteger(item.kind) || !isId(item.channel) || !isId(item.header))
        throw new Error("wrong shape");
      items.push(itemRecord(item));
    }
    decisionRecords(decided); // throws for one the store does not write
    const { head, putBack, fed = [] } = kept;
    saved.kept = {
      head: head && storedHead(head),
      putBack,
      fed,
    };
    check(saved);
    return { saved, lists: { ids, items, decided } };
  }
  if (version !== VERSION || !count || !NAMES.every((name) => isCount(count[name])))
    throw new Error("wrong shape");
  check(saved);
  return { saved, count };
}

const NAMES = Object.keys(APPENDED) as (keyof Lists)[];

const pathOf = (directory: string, name: keyof Lists) => join(directory, APPENDED[name].file);

const fileOf = (directory: string, name: keyof Lists, stored: number) =>
  new AppendedFile(pathOf(directory, name), APPENDED[name].size, stored);

/** The first `count` records of a file, every whole one when nothing says how many are stored. */
function recordsOf(directory: string, name: keyof Lists, count?: number): Records {
  const bytes = count === 0 ? undefined : bytesIfThere(pathOf(directory, name), REMEDY);
  return Records.of(APPENDED[name].size, bytes as Bytes | undefined, count);
}

/** The decisions of `store-decided` and its file: the last record of a prompt counts. */
function decidedOf(directory: string, count?: number) {
  const records = recordsOf(directory, "decided", count);
  const decided = new Map<string, Decision>();
  for (let i = 0; i < records.length; i++) {
    const record = records.at(i);
    const state = STATES[(record[0] as number) - 1];
    if (!state) throw new Unparsable(`${pathOf(directory, "decided")} does not parse: ${REMEDY}`);
    decided.set(idKey(record.subarray(1)), state);
  }
  return { decided, file: fileOf(directory, "decided", records.length) };
}

/** Decisions as records of `store-decided`. */
function decisionRecords(decisions: Iterable<[string, Decision]>): Bytes {
  const records = new Records(APPENDED.decided.size);
  for (const [key, decision] of decisions) {
    const state = STATES.indexOf(decision) + 1;
    if (!text(key) || key.length !== KEY_SIZE || state === 0)
      throw new Unparsable("the store has a wrong decision");
    records.push(Uint8Array.from([state, ...ascii(key)]));
  }
  return records.since(0);
}

/** The store of `directory`, `undefined` when there is no `store.json`; a file that does not read or parse is refused, naming it. */
function load(directory: string): Loaded | undefined {
  const path = storePath(directory);
  const content = readIfThere(path, REMEDY);
  if (content === undefined) return undefined;
  let read: Content;
  try {
    read = decode(content);
  } catch {
    throw new Unparsable(`${path} does not parse: ${REMEDY}`);
  }
  const { saved, count, lists: first } = read;
  const { decided, file } = decidedOf(directory, count?.decided);
  const ids = first?.ids ?? recordsOf(directory, "ids", count?.ids);
  const items = first?.items ?? recordsOf(directory, "items", count?.items);
  const files = {
    ids: fileOf(directory, "ids", first ? 0 : ids.length),
    items: fileOf(directory, "items", first ? 0 : items.length),
    decided: file,
  };
  if (first) {
    // They wait to be written, the decisions after those of a newer bot that ran here before.
    files.ids.add(ids.since(0));
    files.items.add(items.since(0));
    // Only what the file does not say already: a start whose write fails is tried again.
    const said = [...first.decided].filter(([key, decision]) => decided.get(key) !== decision);
    file.add(decisionRecords(said));
    for (const [key, decision] of said) decided.set(key, decision);
  }
  const short = NAMES.filter((name) => count && files[name].length < count[name]).map(
    (name) =>
      `${pathOf(directory, name)} holds ${files[name].length} records of the ${count?.[name]} stored in it: the bot goes on with those`,
  );
  const counted = !first && short.length === 0;
  return { saved, lists: { ids, items, decided }, files, counted, short };
}

/** A store of `who` that holds the decisions alone. */
const empty = (
  directory: string,
  who: Identity,
  { decided, file }: ReturnType<typeof decidedOf>,
): Loaded => ({
  saved: fresh(who),
  lists: { ids: new Records(ID_SIZE), items: new Records(ITEM_SIZE), decided },
  files: { ids: fileOf(directory, "ids", 0), items: fileOf(directory, "items", 0), decided: file },
  counted: false,
  short: [],
});

/** One write: what waits in the appended files, then `store.json` with their counts, which makes it take effect. A write that throws leaves both to the next. */
function write(directory: string, saved: Saved, files: Files): void {
  const content = encode(saved, files); // checked before a file is touched
  for (const file of Object.values(files)) file.flush();
  writeWhole(storePath(directory), content);
  for (const file of Object.values(files)) file.stored();
}

/** What `read` gives, `undefined` for a file that does not parse: it has nothing to keep. */
function ifParsed<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof Unparsable) return undefined;
    throw error;
  }
}

/**
 * Resets the store of `directory` to `who`'s, keeping only the decisions (a new pairing, row I1, or the
 * end of one cut by a crash, row N1): from `old` when the caller has read it, else from the files.
 * They outlive a `store.json` that is not there or does not parse; a file that cannot be read at all fails the reset.
 */
export function resetStore(directory: string, who: Identity, old?: Loaded): Loaded {
  const read = old ?? ifParsed(() => load(directory));
  const kept = read
    ? { decided: read.lists.decided, file: read.files.decided }
    : (ifParsed(() => decidedOf(directory)) ?? {
        decided: new Map<string, Decision>(),
        file: fileOf(directory, "decided", 0),
      });
  const reset = empty(directory, who, kept);
  writeOrRefuse(directory, reset);
  return reset;
}

function writeOrRefuse(directory: string, { saved, files }: Loaded): void {
  try {
    write(directory, saved, files);
  } catch (error) {
    const { message } = error as Error;
    throw new ConfigError(
      error instanceof WriteAtFailed
        ? message
        : `${storePath(directory)} cannot be written: ${message}`,
    );
  }
}

/** One writer: every change goes through `change`, one write at a time, and its size does not depend on how much history there is. */
export class Store {
  readonly saved: Saved;
  readonly lists: Lists;
  /** The folder of the store's files, where `blobs/` is. */
  readonly directory: string;
  #files: Files;
  #inOrder = serial(); // one write at a time
  #queued: Promise<void> | undefined;

  private constructor(directory: string, { saved, lists, files }: Loaded) {
    this.directory = directory;
    this.saved = saved;
    this.lists = lists;
    this.#files = files;
  }

  /**
   * Opens the store of `directory` for `who`. A store that does not read fails the start, naming the
   * file (row M1, C15); one of another identity is reset keeping the decisions (row N1); none has the
   * decisions alone, if they are there. `log` is told of a file with fewer records than were stored.
   */
  static open(directory: string, who: Identity, log: (line: string) => void = () => {}): Store {
    const loaded = load(directory) ?? empty(directory, who, decidedOf(directory));
    for (const line of loaded.short) log(line);
    const { device, relay } = loaded.saved;
    if (!bytesEqual(device, who.device) || !bytesEqual(relay, who.relay))
      return new Store(directory, resetStore(directory, who, loaded));
    // Before anything is appended to the files, `store.json` counts what they hold: else a first write cut half way would leave its records to count.
    if (!loaded.counted) writeOrRefuse(directory, loaded);
    return new Store(directory, loaded);
  }

  /**
   * Applies the synchronous `edit` to a copy of what `store.json` keeps, checks the copy and swaps it in,
   * and takes what the edit adds to the appended files; an edit that throws or leaves a shape the store
   * refuses changes nothing, and the call rejects with its error. Resolves when a write holding the change
   * is on disk; changes that arrive during a write share the next one. "On disk" is the file's rename: if
   * only the flush of the directory failed, the call still resolves (a start the bot loses that way is read
   * back as cut, SD 5.8).
   */
  change(edit: (saved: Saved, lists: Appending) => void): Promise<void> {
    const draft = structuredClone(this.saved);
    const { ids, items, decided } = this.#files;
    try {
      let kept: AppPersist["kept"] | undefined;
      let changes: Map<string, Decision> | undefined;
      const appending: Appending = {
        append: (k) => {
          kept = k;
          draft.kept = { head: k.head, putBack: k.putBack, fed: k.fed };
        },
        decide: (c) => {
          changes = c;
        },
      };
      if ((edit(draft, appending) as unknown) instanceof Promise)
        throw new Error("an edit is synchronous");
      check(draft);
      const newIds = kept && ids.after(kept.from, kept.ids);
      const newItems = kept && items.after(kept.itemsFrom, kept.items);
      const newDecisions = changes && decisionRecords(changes);
      // Nothing below throws: the edit is accepted whole.
      if (newIds) ids.add(newIds);
      if (newItems) items.add(newItems);
      if (newDecisions) decided.add(newDecisions);
      changes?.clear();
    } catch (error) {
      return Promise.reject(error);
    }
    Object.assign(this.saved, draft);
    return this.#save();
  }

  #save(): Promise<void> {
    if (this.#queued) return this.#queued;
    // A failed write is the caller's to see; the queue goes on, and a caller that dropped the promise ends nothing.
    const queued = this.#inOrder(async () => {
      this.#queued = undefined;
      write(this.directory, this.saved, this.#files);
    });
    this.#queued = queued;
    return queued;
  }
}
