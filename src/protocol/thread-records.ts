/**
 * What a device that keeps a copy holds in place of every header (local copy design 3 and 4): a record for each thread of a
 * channel, and where the newest items of a channel and of the person's space are. Made from headers alone, each noted once,
 * in the order of the positions, in which an item that names another comes after it. The running hash is the device's own:
 * it is never signed or sent.
 */
import { bytesEqual, Writer } from "./bytes.ts";
import { type Held, threadOf } from "./deletion.ts";
import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import { fieldSlot } from "./fields.ts";
import { isInfo, isMessage, markOf, ofNoThread, rowOf, unprompted } from "./items.ts";
import type { Reference } from "./messages.ts";
import {
  endedBy,
  ends,
  holding,
  holdsUntilEnded,
  rootBot,
  rootKey,
  saysState,
  type Written,
} from "./paging.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Stub } from "./reading.ts";
import { itemRecord, type KeptItem } from "./records.ts";

/** What is left of an erased message: what a tombstone keeps of it. */
export type Erased = Held & { channel: Bytes };
/** Whether what memory holds of a message is its header, or only what is left of an erased one. */
export const isStub = (x: Stub | Erased): x is Stub => "h" in x;

export interface ThreadRecord {
  channel: Bytes;
  /** The key of the thread's first item, as `threadOf` gives it. */
  thread: string;
  /** The thread's bot, as `rootBot` has it: the `to` of its first item, or the writer of a turn no prompt opened. */
  bot?: Bytes | undefined;
  positions: number[];
  /** Those of its fields (its title, its state), which are no message of a page (design 13): none of an item read as a tombstone, which does not say. */
  fields: number[];
  /** One step for each position, over the position, the id and what a tombstone keeps. */
  hash: Bytes;
  /** The header time of the last `copy` item. */
  last: number;
  /** The header time of the last change of a step, which moves the time of the last reply and which the copy does not keep. */
  stepped: number;
  /** The latest header time of its items of any mark, deleted ones included: a search that begins after it has nothing to find in the thread. */
  latest: number;
  /** The open prompts, requests, lines and turns of no prompt, by `refKey`. */
  open: string[];
  /**
   * Each prompt that nothing has ended, with the starts of its turns: the end of one is the prompt's. A prompt with no start
   * and a tombstone of the bot that names it is over, and out of `open` until another turn of it starts.
   */
  prompts: [prompt: string, starts: string[]][];
  /** The position of the newest item that says the thread's state, `Done` or not, of those its writer may send, asked at a first reading; 0 with none, which is no message's. */
  state: number;
  /** Whether it ever held a message, an approval or a turn of no prompt: else it has a record alone. */
  talk: boolean;
  /** Whether it left the copy, `Done` and 90 days old: nothing of it is wanted until an item joins it (design 4). */
  left: boolean;
  /** Whether a bot takes part: a message of it names one in `to`, or a bot wrote one. With none, no one can set it `Done`, and it leaves the copy 90 days after its last item (design 4). */
  withBot: boolean;
}

/** The key of the record of the thread `h` is of. */
export const keyOf = (h: Erased): string => idKey(h.channel) + threadOf(h);
/** The key of the record of the thread rooted at `root` in `channel`. */
export const rootedAt = (channel: Bytes, { device, name }: Reference): string =>
  keyOf({ channel, sender: device, name });
/** The key `ThreadRecords` holds `record` under. */
export const recordKey = (record: ThreadRecord): string => idKey(record.channel) + record.thread;
const copyOf = (r: ThreadRecord): ThreadRecord => ({
  ...r,
  positions: [...r.positions],
  fields: [...r.fields],
  open: [...r.open],
  prompts: r.prompts.map(([prompt, starts]) => [prompt, [...starts]]),
});
const openName = (record: ThreadRecord, name: string): void => {
  if (!record.open.includes(name)) record.open.push(name);
};
const closeNames = (record: ThreadRecord, names: ReadonlySet<string>): void => {
  record.open = record.open.filter((name) => !names.has(name));
};
// Of each writer, also for a row whose `counts` takes one of all of them (a name, the sidebar): the last two of all are among
// the last two of each, and an item its writer may not send, noted like any, pushes out no other writer's.
const newestKey = (s: Stub): string => `${idKey(s.h.channel)} ${rowOf(s.h)} ${idKey(s.h.sender)}`;

/** Whether `key`, of a thread's record or of an entry of the newest items, is of `channel`, the space included: the id of each opens its keys. */
export const keyIn = (channel: Bytes, key: string): boolean => key.startsWith(idKey(channel));

/** Takes out of `record`, saved earlier, what `now`, the same one, holds open no more: its names, its prompts and their starts. */
export function trimTo(record: ThreadRecord, now: ThreadRecord): void {
  record.open = record.open.filter((name) => now.open.includes(name));
  const held = new Map(now.prompts);
  record.prompts = record.prompts.flatMap(([prompt, starts]): ThreadRecord["prompts"] => {
    const still = held.get(prompt);
    return still ? [[prompt, starts.filter((start) => still.includes(start))]] : [];
  });
}

/**
 * Whether `s` is a piece of a turn that no closing message has ended: nothing else the copy keeps holds its text. `held` is
 * what memory holds of its thread, in the order of the positions: of what ends the turn, the first counts.
 */
export function keptPiece(s: Stub, held: readonly Stub[], written: Written): boolean {
  const { h } = s;
  if (rowOf(h) !== "piece" || !h.re) return false;
  const turn = idKey(h.sender) + refKey(h.re);
  const end = held.find((e) => endedBy(e, written) === turn);
  return !end || !isMessage(end.h);
}

/** The running hash of a record, `hash`, with the item at `position` taken in: its id and what is kept of it. */
export const chained = (
  platform: Platform,
  hash: Bytes,
  position: number,
  id: Bytes,
  kept: KeptItem,
): Bytes =>
  platform.sha256(
    new Writer()
      .label("thread-record")
      .b32(hash)
      .u64(position)
      .b32(id)
      .raw(itemRecord(kept))
      .bytes(),
  );

export class ThreadRecords {
  /** The records, by channel and thread. */
  readonly records = new Map<string, ThreadRecord>();
  /** The positions of the last two items of each row and sender of a channel or of the space. */
  readonly newest = new Map<string, number[]>();
  readonly #platform: Platform;
  readonly #written: Written;
  readonly #active: (device: Bytes) => boolean;
  readonly #isBot: (device: Bytes) => boolean;
  readonly #stale = new Set<string>(); // the keys of the records to reopen before they are read
  readonly #changed = new Set<string>(); // those changed since `changed` last gave them
  // Of each record noted to since it was last reopened: the first position noted, and what was open before it. `note` opens
  // a name given again, having no header to decide from; this says what the headers held before it had closed.
  readonly #since = new Map<string, { from: number; open: string[] }>();

  /** `written` is the rule of who may send what; `active` whether a device of a log held is still one; `isBot` whether one is or was a bot. */
  constructor(
    platform: Platform,
    written: Written,
    active: (device: Bytes) => boolean,
    isBot: (device: Bytes) => boolean,
  ) {
    this.#platform = platform;
    this.#written = written;
    this.#active = active;
    this.#isBot = isBot;
  }

  get(channel: Bytes, thread: string): ThreadRecord | undefined {
    return this.records.get(idKey(channel) + thread);
  }

  /** The records of `channel`. */
  of(channel: Bytes): ThreadRecord[] {
    return [...this.records.values()].filter((r) => bytesEqual(r.channel, channel));
  }

  /** The position of the last item noted of `channel`, of a thread or of none. */
  lastPosition(channel: Bytes): number | undefined {
    const newest = this.#newestOf(channel).map(([, at]) => at);
    const ends = [...this.of(channel).map((r) => r.positions), ...newest];
    return ends.reduce<number | undefined>((last, at) => {
      const end = at.at(-1);
      return last === undefined || (end !== undefined && end > last) ? end : last;
    }, undefined);
  }

  /** `record` is to be reopened before it is read; `changed` when what it says or what its thread holds changed too. */
  touch(record: ThreadRecord, changed: boolean): void {
    const key = recordKey(record);
    this.#stale.add(key);
    if (changed) this.#changed.add(key);
  }

  /**
   * Takes `names`, deleted, out of what is open in `record`, whether or not memory holds them: whether it held one. A prompt
   * that loses the last start of its turns started and is over, as the tombstones say.
   */
  close(record: ThreadRecord, names: ReadonlySet<string>): boolean {
    const size = () => record.open.length + record.prompts.flat(2).length;
    const before = size();
    const over = new Set(names);
    record.prompts = record.prompts.filter(([prompt]) => !names.has(prompt));
    for (const turns of record.prompts) {
      const [prompt, starts] = turns;
      turns[1] = starts.filter((start) => !names.has(start));
      if (starts.length > 0 && turns[1].length === 0) over.add(prompt);
    }
    closeNames(record, over);
    return size() < before;
  }

  /** Reopens each record touched since, of `channel` alone when given one, from what `held` gives of its thread. */
  settle(held: (record: ThreadRecord) => readonly (Stub | Erased)[], channel?: Bytes): void {
    for (const key of this.#stale) {
      if (channel && !keyIn(channel, key)) continue;
      this.#stale.delete(key);
      const record = this.records.get(key);
      if (!record) continue;
      // What the record says, in whatever order.
      const said = () =>
        JSON.stringify([
          record.stepped,
          record.state,
          record.open.toSorted(),
          record.prompts
            .map(([prompt, starts]) => JSON.stringify([prompt, starts.toSorted()]))
            .sort(),
        ]);
      const before = said();
      this.reopen(record, held(record));
      if (said() !== before) this.#changed.add(key);
    }
  }

  /** The records changed since the last call. */
  changed(): ThreadRecord[] {
    const changed = [...this.#changed].flatMap((key) => this.records.get(key) ?? []);
    this.#changed.clear();
    return changed;
  }

  /** A deleted channel takes its records and its newest items (local copy design 9). */
  drop(channel: Bytes): void {
    for (const record of this.of(channel)) this.records.delete(recordKey(record));
    for (const [key] of this.#newestOf(channel)) this.newest.delete(key);
  }

  // The entries of `newest` of `channel`.
  #newestOf(channel: Bytes): [key: string, positions: number[]][] {
    return [...this.newest].filter(([key]) => keyIn(channel, key));
  }

  clear(): void {
    this.records.clear();
    this.newest.clear();
    this.#stale.clear();
    this.#changed.clear();
    this.#since.clear();
  }

  /** The records and the newest items as they are, for `restore`: nothing noted later changes them. */
  saved(): { records: ThreadRecord[]; newest: [key: string, positions: number[]][] } {
    return {
      records: [...this.records.values()].map(copyOf),
      newest: [...this.newest].map(([key, positions]) => [key, [...positions]]),
    };
  }

  /** Takes back what `saved` gave, as unchanged. */
  restore({ records, newest }: ReturnType<ThreadRecords["saved"]>): void {
    for (const record of records) this.records.set(recordKey(record), copyOf(record));
    for (const [key, positions] of newest) this.newest.set(key, [...positions]);
  }

  /**
   * A message read for the first time at `position`, whole, as a stub or as its tombstone (`item`), with its id and what is
   * kept of it: its thread's record takes it in, or the newest items. The record is given back when this item is the first
   * that makes its thread one to keep (`talk`).
   */
  note(position: number, id: Bytes, kept: KeptItem, item: Stub | Erased): ThreadRecord | undefined {
    const s = isStub(item) ? item : undefined;
    const header = isStub(item) ? item.h : item;
    if (s && ofNoThread(s.h)) {
      const key = newestKey(s);
      this.newest.set(key, [...(this.newest.get(key) ?? []), position].slice(-2));
      return;
    }
    const key = keyOf(header);
    const record: ThreadRecord = this.records.get(key) ?? {
      channel: header.channel,
      thread: threadOf(header),
      positions: [],
      fields: [],
      hash: new Uint8Array(32),
      last: 0,
      stepped: 0,
      latest: 0,
      state: 0,
      open: [],
      prompts: [],
      talk: false,
      left: false,
      withBot: false,
    };
    this.records.set(key, record);
    if (!this.#since.has(key)) this.#since.set(key, { from: position, open: [...record.open] });
    record.left = false;
    record.positions.push(position);
    record.hash = chained(this.#platform, record.hash, position, id, kept);
    record.withBot ||= s?.h.to !== undefined || this.#isBot(header.sender);
    this.touch(record, true);
    if (!s) {
      this.#take(record, item, this.#working(record));
      return;
    }
    const { h } = s;
    if (fieldSlot(h)) record.fields.push(position);
    const turn = unprompted(h);
    const talked = record.talk;
    record.talk ||= !isInfo(h) || turn;
    const first = !talked && record.talk ? record : undefined;
    if (markOf(h) === "copy") record.last = h.time;
    record.latest = Math.max(record.latest, h.time);
    const bot = this.#written(s) && rootKey(s) === record.thread ? rootBot(s) : undefined;
    if (bot) record.bot ??= bot;
    this.#take(record, s, this.#working(record));
    return first;
  }

  // The bot of `record`'s thread, unless removed: a removed bot is at work on nothing.
  #working({ bot }: ThreadRecord): Bytes | undefined {
    return bot && this.#active(bot) ? bot : undefined;
  }

  // `record` with `x` taken in, the next of its thread in the order of the positions, `bot` being the one at work: what it
  // opens and ends, and the time of the last step and the state that it moves. It is all there is to go by for an item whose
  // thread's headers are not held; where they are, `reopen` has `holding` decide.
  #take(record: ThreadRecord, x: Stub | Erased, bot: Bytes | undefined): void {
    if (!isStub(x)) {
      // What is left of an erased item of the bot that names a prompt says that it started: with no start of it, it is over.
      if (!bot || !x.re || !bytesEqual(x.sender, bot)) return;
      const named = refKey(x.re);
      if (record.prompts.some(([prompt, starts]) => prompt === named && starts.length === 0))
        closeNames(record, new Set([named]));
      return;
    }
    if (!this.#written(x)) return;
    const { h } = x;
    const row = rowOf(h);
    if (row === "line-change") record.stepped = Math.max(record.stepped, h.time);
    if (saysState(x, this.#written)) record.state = Math.max(record.state, x.position);
    if (!bot) return;
    const name = rootKey(x);
    if (row === "prompt") {
      if (!record.prompts.some(([prompt]) => prompt === name)) record.prompts.push([name, []]);
      openName(record, name);
    }
    if (!bytesEqual(h.sender, bot)) return;
    if (holdsUntilEnded(h)) openName(record, name);
    if (row === "started" && h.re) {
      const named = refKey(h.re);
      const turns = record.prompts.find(([prompt]) => prompt === named);
      if (turns) {
        turns[1].push(name);
        openName(record, named);
      }
    }
    const ended = ends(x, this.#written);
    if (ended === undefined) return;
    const gone = new Set([ended]);
    record.prompts = record.prompts.filter(([prompt, starts]) => {
      const over = prompt === ended || starts.includes(ended);
      if (over) gone.add(prompt);
      return !over;
    });
    closeNames(record, gone);
  }

  /**
   * Works out again what is open in `record` from what memory holds of its thread, `held`, in the order of the positions: its
   * stubs and what is left of erased ones. Of a name memory holds a header of, `holding` decides. A name of which it holds
   * nothing stays as it is, unless what is held ends it. A line the record had closed stays so, since the change that ended
   * it may not be held; so does a prompt, until a turn of it is held or known. The time of the last change of a step and the
   * state are worked out again only when the whole thread is held: a deletion takes one away.
   */
  reopen(record: ThreadRecord, held: readonly (Stub | Erased)[]): void {
    const key = recordKey(record);
    const since = this.#since.get(key);
    this.#since.delete(key);
    const whole = held.length === record.positions.length;
    const seen = new Set<string>();
    const gone = new Set<string>();
    const closed = new Set<string>(); // the lines and prompts that stay closed
    const stubs: Stub[] = [];
    const erased: Erased[] = [];
    for (const x of held) {
      const name = isStub(x) ? rootKey(x) : refKey({ device: x.sender, name: x.name });
      seen.add(name);
      if (!isStub(x)) {
        gone.add(name);
        erased.push(x);
        continue;
      }
      stubs.push(x);
      const row = rowOf(x.h);
      if (row !== "line" && row !== "prompt") continue;
      const before = since && x.position < since.from && !since.open.includes(name);
      if (before || !record.open.includes(name)) closed.add(name);
    }
    if (whole) Object.assign(record, { stepped: 0, state: 0 });
    const bot = this.#working(record);
    record.open = bot ? record.open.filter((name) => !seen.has(name)) : [];
    // A prompt keeps the starts that memory does not hold: what is held says the rest again.
    record.prompts =
      bot && !whole
        ? record.prompts
            .filter(([prompt]) => !gone.has(prompt))
            .map(([prompt, starts]) => [prompt, starts.filter((start) => !seen.has(start))])
        : [];
    for (const x of held) this.#take(record, x, bot);
    if (!bot) return;
    // `#take` went through the positions in their order: `holding` ends a name wherever its end is placed.
    const begun = record.prompts.map(([prompt, starts]): [string, string[]] => [
      idKey(bot) + prompt,
      starts,
    ]);
    const holds = holding(stubs, this.#written, erased, begun);
    const kept = new Set(stubs.filter((s) => holds(s, bot)).map(rootKey));
    record.prompts = record.prompts.filter(([prompt]) => !holds.over(prompt, bot));
    record.open = record.open.filter((name) =>
      seen.has(name) ? kept.has(name) : !holds.over(name, bot),
    );
    // A turn of it that started opens a prompt again.
    for (const [prompt, starts] of record.prompts) if (starts.length > 0) closed.delete(prompt);
    closeNames(record, closed);
  }

  /**
   * Whether the copy wants the message of `s`, of those memory lacks and no deletion covers: of the newest items the ones
   * kept, of a thread its `copy` items, the title of a line and a piece that `keptPiece` takes. `held` is as for `keptPiece`.
   */
  wants(s: Stub, held: readonly Stub[]): boolean {
    const mark = markOf(s.h);
    if (mark === "newest") return this.newest.get(newestKey(s))?.includes(s.position) ?? false;
    const record = this.records.get(keyOf(s.h));
    if (!record || record.left) return false;
    return (
      (mark === "copy" && record.talk) || rowOf(s.h) === "line" || keptPiece(s, held, this.#written)
    );
  }
}
