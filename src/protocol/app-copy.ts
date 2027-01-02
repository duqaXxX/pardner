/**
 * The copy a device keeps of its conversation (local copy design 3 to 6 and 9): what its reading gave, in one file for each
 * thread and in `state`, saved, scrubbed of what is deleted, left by old threads and erased. The bytes are
 * `copy-format.ts`'s, the boxes `copy-box.ts`'s and the disk a `CopyDisk`. What of a thread is kept, and what is still to
 * fetch, is the reading's to say (`copies`, `point`).
 */
import { type CopyDisk, RECEIVE } from "./app-link-types.ts";
import { bytesEqual, jsonObject, toHex } from "./bytes.ts";
import {
  COPY_KEY,
  newCopyKey,
  openCopy,
  openCopyKey,
  openState,
  STATE,
  sealCopy,
  sealState,
} from "./copy-box.ts";
import {
  type CopyEntry,
  type CopyState,
  decodeState,
  decodeThread,
  encodeState,
  encodeThread,
} from "./copy-format.ts";
import type { CopyItem, CopyLink, CopyPort } from "./copy-port.ts";
import { ofNoThread, rowOf, searchedFields } from "./items.ts";
import { decodeBody, encodeBody } from "./messages.ts";
import type { Bytes, Platform } from "./platform.ts";
import { byPosition, type Point, type PointStub, type Reading, type Stub } from "./reading.ts";
import { keyIn } from "./thread-records.ts";

/** A save at a rest is made once this many items came since the last one (design 6). */
export const SAVE_EVERY = 200;
/**
 * The same for the messages fetched, which the relay gives again: each save rewrites `state`, which holds the header of every
 * message still to fetch, so the first reading saves less often (design 6).
 */
export const FETCHED_EVERY = 2_000;
/** How long a thread that is `Done`, or that no bot takes part in, stays in the copy after its last message, in ms (design 4). */
export const KEEP = 90 * 24 * 60 * 60 * 1000;

/** A thread's file: its name, and the positions it holds. */
interface Filed {
  name: Bytes;
  positions: number[];
}

// Of a line the copy keeps what draws and searches it, and the output of the daemon's own steps (design 3); `needed` says
// what of it a reader must know.
const LINE_DRAWN = [
  ...searchedFields("line"),
  "at",
  "status",
  "of",
  "scheduledAt",
  "step",
  "needed",
];

/** What the copy keeps of `content`, the text of the message of `h`: some fields of a line, all of any other. */
export function keptContent(h: Parameters<typeof rowOf>[0], content: string): string {
  const line = rowOf(h) === "line" ? jsonObject(content) : undefined;
  if (!line) return content;
  const names = line.step === true ? [...LINE_DRAWN, "output"] : LINE_DRAWN;
  const fields = Object.entries(line).filter(([name]) => names.includes(name));
  return JSON.stringify(Object.fromEntries(fields));
}

const byPlace = (entries: readonly CopyEntry[]): Map<number, CopyEntry> =>
  new Map(entries.map((entry) => [entry.position, entry]));

// `point` with the threads `keys` to be asked whole and filed by none (`Point.unfiled`): with the first alone an honest
// relay is faulted at their fetch.
const askingWhole = (point: Point, keys: readonly string[]): Point => ({
  ...point,
  toFetchWhole: [...new Set([...point.toFetchWhole, ...keys])].sort(),
  unfiled: [...new Set([...point.unfiled, ...keys])].sort(),
});

/** What an `AppCopy` is made of, and asks of the link. */
export interface AppCopyOptions extends CopyLink {
  disk: CopyDisk;
}

/** The copy in the files of a `CopyDisk`: launched, filled by `took`, saved, scrubbed, left by old threads and erased. */
export class AppCopy implements CopyPort {
  readonly #platform: Platform;
  readonly #disk: CopyDisk;
  readonly #reading: Reading;
  readonly #device: Bytes;
  readonly #relay: Bytes;
  readonly #done: (key: string) => boolean;
  readonly #owed: (name: Bytes) => boolean;
  readonly #needs: (stub: Stub) => boolean;
  #key: Bytes | undefined;
  // The folder could not be read at the launch: nothing of it is written or removed in this run (design 5).
  #off = false;
  #saved = 0; // the saved point
  // A write or a removal failed, or a scrub found a `state` that does not open: the next rest saves, however little came,
  // so that no deleted text stays (design 9). The first fill of a device with no copy owes one the same way (`filled`).
  #due = false;
  // No copy at the launch, and no first fill answered since.
  #unfilled = true;
  // What `state` names: each thread's file by the key of its record, less those found not to read, and the newest items.
  #files = new Map<string, Filed>();
  #newest = new Map<number, CopyEntry>();
  // `Reading.erasures` when no file was found to hold an erased message: none does until it moves, since a save files none.
  #clean: number | undefined;
  // What came since, by position: of each thread, and of the newest items.
  #pending = new Map<string, Map<number, CopyEntry>>();
  #pendingNewest = new Map<number, CopyEntry>();

  constructor({ platform, disk, reading, device, relay, done, owed, needs }: AppCopyOptions) {
    this.#platform = platform;
    this.#disk = disk;
    this.#reading = reading;
    this.#device = device;
    this.#relay = relay;
    this.#done = done;
    this.#owed = owed;
    this.#needs = needs;
  }

  /**
   * Opens every file, once, before anything else. A copy that does not open is erased; one that cannot be read now is left as
   * it is, and this run has none. A thread whose file is missing or altered is one of `point.toFetchWhole` and
   * `point.unfiled`.
   */
  launch(): { point: Point; held: CopyItem[] } | undefined {
    try {
      const sealed = this.#disk.read(COPY_KEY);
      const stored = this.#disk.read(STATE);
      const opened = sealed && openCopyKey(this.#platform, sealed, this.#device, this.#relay);
      const key = opened?.ok ? opened.value : undefined;
      this.#key = key;
      // A key that does not open, or a `state` with no key: a copy is never repaired (design 5).
      if (!key && (sealed || stored)) {
        this.reset();
        return undefined;
      }
      if (!key || !stored) {
        this.#sweep();
        return undefined;
      }
      const state = this.#openState(key, stored);
      const newest = state && this.#items(state.newest);
      if (!state || !newest) {
        this.reset();
        return undefined;
      }
      const held = [...newest];
      const lost: string[] = [];
      for (const [record, name] of state.threads) {
        if (!name) continue;
        const entries = this.#readThread(key, name);
        const items = entries && this.#items(entries);
        if (!items) {
          lost.push(record);
          continue;
        }
        this.#files.set(record, { name, positions: items.map((x) => x.position) });
        held.push(...items);
      }
      this.#newest = byPlace(state.newest);
      this.#saved = state.point.position;
      this.#unfilled = false;
      this.#sweep();
      return { point: askingWhole(state.point, lost), held };
    } catch {
      this.#off = true;
      return undefined;
    }
  }

  /** `CopyPort.filled`. */
  filled(): void {
    if (this.#unfilled) this.#due = true;
    this.#unfilled = false;
  }

  /** What the copy holds of the thread of the record `key`, unsaved changes included; `undefined`: nothing, so it is fetched. */
  thread(key: string): CopyItem[] | undefined {
    const file = this.#files.get(key);
    const pending = this.#pending.get(key);
    if (this.#off || (!file && !pending)) return undefined;
    try {
      const filed = file && this.#readThread(this.#key as Bytes, file.name);
      if (file && !filed) {
        this.#lose(key);
        return undefined;
      }
      const items = this.#items(this.#merge(filed, pending));
      return items?.length ? items : undefined;
    } catch {
      return undefined;
    }
  }

  /** Takes what the reading gave of the thread of the record `key`: what the copy keeps of it, for the next save. */
  took(key: string, items: CopyItem[]): void {
    if (this.#off) return;
    for (const { position, id, h, body } of items) {
      // Not opened, or not kept: an older thread that is shown stays in memory (design 7).
      if (!body || !this.#reading.copies(position)) continue;
      const newest = ofNoThread(h);
      // A position holds one message for good: one a file or `state` holds is not written again.
      if (newest ? this.#newest.has(position) : this.#files.get(key)?.positions.includes(position))
        continue;
      let pending = newest ? this.#pendingNewest : this.#pending.get(key);
      if (!pending) {
        pending = new Map();
        this.#pending.set(key, pending);
      }
      const content = keptContent(h, body.content);
      const bytes = encodeBody(this.#platform, { ...body, content });
      pending.set(position, { position, id, h, body: bytes });
    }
  }

  /**
   * Saves what changed, at a rest of the reading once `SAVE_EVERY` items were read since the last save, or `FETCHED_EVERY`
   * messages wait for one, or a file holds a message erased since, or a save is owed (`#due`), or when
   * `force`d (the app quits or leaves the screen). Nothing is written while the reading has no point, nor, with no copy at the
   * launch, before the start set is answered (`settled`): a copy that exists has the channels' names. A
   * write that fails ends the save: the older copy stays good, and a later save writes the rest.
   */
  save(now: number, force = false, settled = true): void {
    if (this.#off || (this.#unfilled && !settled)) return;
    const reading = this.#reading;
    const small = reading.cursor - this.#saved < SAVE_EVERY && this.#unsaved() < FETCHED_EVERY;
    const owed = () => this.#due || !small || this.#holdsErased();
    if ((!force && (reading.state !== "rest" || !owed())) || !this.leave(now)) return;
    try {
      const out: [string, Bytes][] = [];
      const key = this.#key ?? this.#newKey(out);
      const files = new Map(this.#files);
      for (const thread of new Set([...this.#files.keys(), ...this.#pending.keys()])) {
        const file = this.#files.get(thread);
        const pending = this.#pending.get(thread);
        if (!pending && file && !this.#outdated(file)) continue;
        const filed = file && this.#readThread(key, file.name);
        if (file && !filed) {
          this.#lose(thread);
          files.delete(thread);
          continue;
        }
        this.#file(key, thread, this.#merge(filed, pending), files, out);
      }
      const newest = this.#merge([...this.#newest.values()], this.#pendingNewest);
      const held = new Set(newest.map((x) => x.position));
      for (const { positions } of files.values()) for (const p of positions) held.add(p);
      // Defined: `leave` judged, so the reading has one.
      const point = reading.point({ owed: this.#owed, has: (p) => held.has(p) }) as Point;
      const threads = [...files].map(([thread, { name }]): CopyState["threads"][number] => [
        thread,
        name,
      ]);
      this.#due = false; // what was owed goes with this save
      this.#commit(key, out, { point, threads, newest }, files);
      this.#pending.clear();
      this.#pendingNewest.clear();
      this.#saved = point.position;
    } catch {
      this.#due = true; // design 12, case 2
      this.#sweep(); // what this save wrote before it failed, which `state` does not name
    }
  }

  /**
   * Takes what the deletions read cover of `channel` out of the files and of `state` at once (design 9), also while no save can
   * be made. For a deletion read: one made here and not read back only hides. A write that fails leaves it to the next save.
   */
  scrub(channel: Bytes): void {
    if (this.#off) return;
    try {
      this.#scrubState(channel);
    } catch {
      this.#due = true; // the next save writes no file with what is taken
    }
    this.#sweep(); // also with nothing to take out of `state`: a save that stopped left a file it does not name
  }

  #scrubState(channel: Bytes): void {
    const key = this.#key;
    if (!key) return;
    const stored = this.#disk.read(STATE);
    const state = stored && this.#openState(key, stored);
    if (!state) {
      this.#due = true;
      return;
    }
    const before = encodeState(state);
    const { deleted } = this.#reading;
    const gone = deleted.deleted(channel);
    const taken: PointStub[] = [];
    const rest = <T extends PointStub>(list: T[]): T[] =>
      list.filter((x) => {
        const covered = bytesEqual(x.h.channel, channel) && this.#reading.drops(x);
        if (covered) taken.push(x);
        return !covered;
      });
    const files = new Map(this.#files);
    const out: [string, Bytes][] = [];
    const lost: string[] = [];
    state.threads = state.threads.flatMap((row): CopyState["threads"] => {
      const [record, name] = row;
      if (!keyIn(channel, record)) return [row];
      if (gone) {
        files.delete(record);
        return [];
      }
      const file = this.#files.get(record);
      if (file && !this.#outdated(file)) return [row]; // nothing of it is taken, so it is not opened
      const entries = file && this.#readThread(key, file.name);
      if (entries) {
        const kept = rest(entries);
        if (kept.length === entries.length) return [row];
        const made = this.#file(key, record, kept, files, out);
        return made ? [[record, made]] : [];
      }
      if (!name) return [row];
      // No file of it reads, now or since the launch: `state` names it no more, and asks the thread whole.
      if (file) {
        this.#lose(record);
        files.delete(record);
      }
      lost.push(record);
      return [];
    });
    state.newest = rest(state.newest);
    state.point = askingWhole(state.point, lost);
    this.#reading.scrubPoint(state.point, channel, taken);
    if (!bytesEqual(before, encodeState(state))) this.#commit(key, out, state, files);
  }

  /**
   * Lets the threads that are over and older than `KEEP` leave (`Reading.leave`): the next save removes their files. The headers the copy
   * does not keep go with them (`Reading.letGo`), but for what is needed still. `false` also when this run writes nothing.
   */
  leave(now: number): boolean {
    if (this.#off || !this.#reading.leave(now - KEEP, this.#done)) return false;
    this.#reading.letGo(this.#needs);
    return true;
  }

  /** `CopyPort.dropped`. In a run that writes nothing every header stays, as with no copy. */
  dropped(threads: Iterable<string>): void {
    if (!this.#off) this.#reading.letGo(this.#needs, threads);
  }

  /**
   * Erases the copy, its key first (design 9): one that does not open, a removal, no signed head to go on from. `false`
   * when not all of it could be erased: nothing more is written in this run, and it is to be erased again.
   */
  reset(): boolean {
    for (const map of [this.#files, this.#newest, this.#pending, this.#pendingNewest]) map.clear();
    this.#key = undefined;
    this.#saved = 0;
    this.#due = false;
    this.#unfilled = true;
    try {
      this.#disk.erase();
      return true;
    } catch {
      this.#off = true;
      return false;
    }
  }

  #unsaved(): number {
    return [...this.#pending.values()].reduce((n, x) => n + x.size, this.#pendingNewest.size);
  }

  // Whether a thread's file holds a message erased since, by a tombstone a fetch gave or by a deletion whose reach grew:
  // its text is owed out of it at once (design 9). The newest items, in `state`, are of no thread: only a deletion read takes
  // one, which `scrub` applies.
  #holdsErased(): boolean {
    const { erasures } = this.#reading;
    if (this.#clean === erasures) return false;
    const holds = [...this.#files.values()].some(({ positions }) =>
      positions.some((p) => this.#reading.erased(p)),
    );
    if (!holds) this.#clean = erasures;
    return holds;
  }

  // A new key, whose file is the first of `out`.
  #newKey(out: [string, Bytes][]): Bytes {
    const receiving = this.#platform.publicKey(RECEIVE);
    if (!receiving.ok) throw new Error("the device's receiving key cannot be used now");
    const made = newCopyKey(this.#platform, receiving.value, this.#device, this.#relay);
    out.push([COPY_KEY, made.file]);
    return made.key;
  }

  #openState(key: Bytes, bytes: Bytes): CopyState | undefined {
    const plain = openState(this.#platform, key, bytes);
    const state = plain.ok ? decodeState(plain.value) : undefined;
    return state?.ok ? state.value : undefined;
  }

  #readThread(key: Bytes, name: Bytes): CopyEntry[] | undefined {
    const box = this.#disk.read(toHex(name));
    const plain = box && openCopy(this.#platform, key, name, box);
    const entries = plain?.ok ? decodeThread(plain.value) : undefined;
    return entries?.ok ? entries.value : undefined;
  }

  // `entries` with their bodies read; `undefined` when one does not read.
  #items(entries: readonly CopyEntry[]): CopyItem[] | undefined {
    const items: CopyItem[] = [];
    for (const { body, ...entry } of entries) {
      const decoded = body && decodeBody(this.#platform, body);
      if (decoded && !decoded.ok) return undefined;
      items.push({ ...entry, body: decoded?.value });
    }
    return items;
  }

  // A thread's file that does not read is dropped and the thread asked whole: a file of what came since alone would be
  // taken for the whole of it (design 5).
  #lose(key: string): void {
    this.#files.delete(key);
    this.#pending.delete(key);
    this.#reading.unfile(key);
  }

  // Whether `file` holds a message the copy keeps no more: deleted, a piece a closing message holds, or of a thread that
  // left or that no file is to hold until it is given whole.
  #outdated(file: Filed): boolean {
    return !file.positions.every((p) => this.#reading.copies(p));
  }

  // Of `filed` and what came since, what the copy keeps, by position.
  #merge(filed: readonly CopyEntry[] = [], since?: Map<number, CopyEntry>): CopyEntry[] {
    return [...new Map([...byPlace(filed), ...(since ?? [])]).values()]
      .filter((x) => this.#reading.copies(x.position))
      .sort(byPosition);
  }

  // Puts `entries` in a new file of `thread`, in place of its own in `files`: a file is never written over. No entry, no file.
  #file(
    key: Bytes,
    thread: string,
    entries: readonly CopyEntry[],
    files: Map<string, Filed>,
    out: [string, Bytes][],
  ): Bytes | undefined {
    if (!entries.length) {
      files.delete(thread);
      return undefined;
    }
    const { salt, box } = sealCopy(this.#platform, key, encodeThread(entries));
    out.push([toHex(salt), box]);
    files.set(thread, { name: salt, positions: entries.map((x) => x.position) });
    return salt;
  }

  // Design 5: the new files, then `state`, which names them, and last the removal of what it names no longer.
  #commit(key: Bytes, out: [string, Bytes][], state: CopyState, files: Map<string, Filed>): void {
    out.push([STATE, sealState(this.#platform, key, encodeState(state))]);
    for (const [name, bytes] of out) this.#disk.write(name, bytes);
    this.#key = key;
    this.#files = files;
    this.#newest = byPlace(state.newest);
    this.#sweep();
  }

  // Removes every file `state` does not name, as a stop between two writes leaves one.
  #sweep(): void {
    const files = [...this.#files.values()].map((x) => toHex(x.name));
    const named = new Set([COPY_KEY, STATE, ...files]);
    try {
      for (const name of this.#disk.list()) if (!named.has(name)) this.#disk.remove(name);
    } catch {
      this.#due = true; // removed by a later save or launch
    }
  }
}
